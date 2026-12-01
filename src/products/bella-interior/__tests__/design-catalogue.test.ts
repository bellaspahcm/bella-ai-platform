import { buildDesignCatalogue, filterDesignCatalogue, formatDesignBudget } from '../lib/design-catalogue';
import type { InteriorDesignPortfolioProjectSummary } from '../repositories/interior-repository.interface';

const project = { id: 'project-a', code: 'A', name: 'Nhà A', status: 'production', customerName: 'Lê Phương', estimatedBudget: 1_200_000_000, siteAddress: 'Hà Nội', leadArchitectName: 'KTS An' };
function summary(revisions: InteriorDesignPortfolioProjectSummary['revisions'] = []): InteriorDesignPortfolioProjectSummary {
  return { projectId: 'project-a', canReadDesign: true, revisions };
}
const approved = { id: 'rev-a', projectId: 'project-a', versionNumber: 1, status: 'approved', isActiveRevision: true,
  assets: [{ type: '3d_render', fileUrl: 'https://assets.example/actual.webp' }, { type: '2d_cad', fileUrl: 'https://assets.example/floor.pdf' }, { type: 'document', fileUrl: 'https://assets.example/notes.pdf' }] };

describe('Design catalogue persisted facts', () => {
  it('maps the authorized camelCase project contract without sample values', () => {
    const [row] = buildDesignCatalogue([project], [summary()]);
    expect(row).toMatchObject({ customer_name: 'Lê Phương', estimated_budget: 1_200_000_000, site_address: 'Hà Nội', lead_architect_name: 'KTS An', design: { status: null, visualCount: 0, drawingCount: 0, coverUrl: null } });
  });
  it('keeps latest draft status separate from active approved assets', () => {
    const draft = { ...approved, id: 'rev-b', versionNumber: 2, status: 'draft', isActiveRevision: false, assets: [{ type: '3d_render', fileUrl: 'https://assets.example/draft.png' }] };
    const [row] = buildDesignCatalogue([project], [summary([draft, approved])]);
    expect(row.design).toEqual({ access: 'available', status: 'draft', versionNumber: 2, assetVersionNumber: 1, visualCount: 1, drawingCount: 1, coverUrl: 'https://assets.example/actual.webp' });
    expect(filterDesignCatalogue([row], '', 'approved')).toHaveLength(0);
    expect(filterDesignCatalogue([row], '', 'in_progress')).toHaveLength(1);
    expect(filterDesignCatalogue([row], '', 'production')).toHaveLength(1);
  });
  it('never exposes nested assets for a restricted project, or invents a redacted budget', () => {
    const [row] = buildDesignCatalogue([{ ...project, customerName: null, estimatedBudget: null }], [{ ...summary([approved]), canReadDesign: false }]);
    expect(row.customer_name).toBeNull();
    expect(row.estimated_budget).toBeNull();
    expect(row.design).toMatchObject({ access: 'restricted', status: null, visualCount: null, drawingCount: null, coverUrl: null });
    expect(formatDesignBudget(row.estimated_budget)).toBe('Chưa có dữ liệu');
  });
  it('keeps the same real cover while searching by customer or changing order', () => {
    const rows = buildDesignCatalogue([project, { ...project, id: 'project-b' }], [summary([approved]), { ...summary(), projectId: 'project-b' }]);
    expect(filterDesignCatalogue(rows, '  LÊ PHƯƠNG ', 'all')[0].design.coverUrl).toBe(rows[0].design.coverUrl);
    expect(buildDesignCatalogue([{ ...project, id: 'project-b' }, project], [summary([approved])])[1].design.coverUrl).toBe(rows[0].design.coverUrl);
  });
  it('counts persisted file types instead of assuming every file is DWG', () => {
    const [row] = buildDesignCatalogue([project], [summary([{ ...approved, assets: [{ type: '2d_cad', fileUrl: 'https://assets.example/one.pdf' }, { type: 'cad', fileUrl: '/drawings/two.dxf' }, { type: '3d_render', fileUrl: '' }, { type: '3d_render', fileUrl: 'javascript:bad' }, { type: 'document', fileUrl: '/docs/notes.pdf' }] }])]);
    expect(row.design).toMatchObject({ visualCount: 0, drawingCount: 2, coverUrl: null });
  });
  it.each([null, undefined, '', 'invalid', -5])('does not replace missing/invalid %s with a financial sample', value => {
    expect(formatDesignBudget(value)).toBe('Chưa có dữ liệu');
  });
  it('retains a stored zero budget and formats actual positive values', () => {
    expect(formatDesignBudget(0)).toBe('0 đ');
    expect(formatDesignBudget(1_200_000_000)).toBe('1.2 tỷ');
  });
});
