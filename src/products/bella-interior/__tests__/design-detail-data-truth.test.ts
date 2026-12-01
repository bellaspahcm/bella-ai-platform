import { NextRequest } from 'next/server';
import { GET } from '@/app/api/interior/design/route';
import { resolveInteriorContext } from '../lib/server-context';
import { resolveTenantProject } from '../lib/project-resolver';

jest.mock('../lib/server-context', () => ({ resolveInteriorContext: jest.fn() }));
jest.mock('../lib/project-resolver', () => ({ resolveTenantProject: jest.fn() }));
jest.mock('../services/interior-design-analytics.service', () => ({ InteriorDesignAnalyticsService: {} }));
const tenantId = '10000000-0000-4000-8000-000000000001';
const projectId = '20000000-0000-4000-8000-000000000001';
const materialId = '30000000-0000-4000-8000-000000000001';
const revisionId = '40000000-0000-4000-8000-000000000001';
const imageId = '50000000-0000-4000-8000-000000000001';
const rpc = jest.fn();
let revisions: Array<Record<string, unknown>>;
const from = jest.fn(() => { throw new Error('DIRECT_TABLE_ACCESS_FORBIDDEN'); });
const request = () => new NextRequest(`https://bella.example/api/interior/design?projectId=${projectId}`);
const revision = (extra: Record<string, unknown> = {}) => ({ id: revisionId, projectId, tenantId, versionNumber: 1, status: 'approved', isActiveRevision: true, assets: [], materialSpecs: [], ...extra });

describe('Design detail real revision snapshot', () => {
  beforeEach(() => {
    jest.clearAllMocks(); revisions = [revision()];
    jest.mocked(resolveInteriorContext).mockResolvedValue({ ok: true, tenantId, supabase: { rpc, from } } as unknown as Awaited<ReturnType<typeof resolveInteriorContext>>);
    jest.mocked(resolveTenantProject).mockResolvedValue({ ok: true, projectId });
    rpc.mockImplementation(async (name: string) => ({ error: null, data: name === 'interior_list_design_revisions' ? revisions : name === 'interior_list_projects' ? [{ id: projectId, name: 'Actual project', code: 'A', status: 'production', customerName: null, estimatedBudget: null }] : [] }));
  });
  it('returns actual empty arrays, real versions, and no invented compliance or zero budget', async () => {
    const response = await GET(request()); const { data: { overview } } = await response.json();
    expect(response.status).toBe(200);
    expect(overview).toMatchObject({ materials: [], visuals: [], technicalDrawings: [], relatedDocuments: [], project: { contractValueFormatted: 'Chưa có dữ liệu' }, materialAudit: { allCompliant: false, totalCount: 0 }, availableVersions: [{ versionNumber: 'R1.0', status: 'approved', isCurrent: true }] });
  });
  it('keeps operating materials and assets together when a newer draft exists', async () => {
    revisions = [revision({ materialSpecs: [{ id: materialId, name: 'Actual timber', approvedForUse: true, imageObjectKey: `interior/material-images/${tenantId}/${projectId}/${materialId}/${imageId}.webp` }], assets: [{ id: 'drawing', type: '2d_cad', fileUrl: 'https://assets.example/floor.pdf' }] }), revision({ id: 'draft', versionNumber: 2, status: 'draft', isActiveRevision: false, materialSpecs: [{ id: 'draft-material', name: 'Draft only' }] })];
    const { data: { overview } } = await (await GET(request())).json();
    expect(overview.versionLock.status).toBe('draft'); expect(overview.assetRevisionNumber).toBe(1);
    expect(overview.materials).toHaveLength(1); expect(overview.materials[0].id).toBe(materialId);
    expect(overview.materials[0].thumbnailImage).toBe(`/api/interior/materials/${materialId}/image?projectId=${projectId}`);
    expect(rpc).toHaveBeenCalledWith('interior_list_design_revisions', { p_project_id: projectId });
    expect(from).not.toHaveBeenCalled();
    expect(overview.technicalDrawings).toHaveLength(1); expect(overview.materialAudit.allCompliant).toBe(false);
  });
  it('never links a private key belonging to a different project', async () => {
    revisions = [revision({ materialSpecs: [{ id: materialId, name: 'Actual timber', imageObjectKey: `interior/material-images/${tenantId}/${imageId}/${materialId}/${imageId}.webp` }] })];
    const { data: { overview } } = await (await GET(request())).json();
    expect(overview.materials[0].thumbnailImage).toBe('');
  });
  it('keeps the real dossier readable when the RPC has no image metadata and tables are closed', async () => {
    revisions = [revision({ materialSpecs: [{ id: materialId, name: 'Actual timber' }] })];
    const response = await GET(request());
    expect(response.status).toBe(200);
    const { data: { overview } } = await response.json();
    expect(overview.materials[0]).toMatchObject({ name: 'Actual timber', thumbnailImage: '', imageAvailability: 'unavailable' });
    expect(from).not.toHaveBeenCalled();
  });
  it('selects the requested authorized draft including its assets and material revision', async () => {
    revisions = [revision(), revision({ id: imageId, versionNumber: 2, status: 'draft', isActiveRevision: false, assets: [{ id: 'draft-file', type: '2d_cad', fileUrl: '/drawings/draft.pdf' }] })];
    const response = await GET(new NextRequest(`https://bella.example/api/interior/design?projectId=${projectId}&revisionId=${imageId}`));
    expect(response.status).toBe(200);
    expect((await response.json()).data.overview).toMatchObject({ revisionView: 'revision', assetRevisionId: imageId, assetRevisionStatus: 'draft', versionLock: { versionId: imageId }, technicalDrawings: [{ id: 'draft-file' }] });
  });
  it('rejects foreign and malformed revision selection instead of falling back', async () => {
    expect((await GET(new NextRequest(`https://bella.example/api/interior/design?projectId=${projectId}&revisionId=${imageId}`))).status).toBe(404);
    expect((await GET(new NextRequest(`https://bella.example/api/interior/design?projectId=${projectId}&revisionId=invalid`))).status).toBe(422);
  });

});
