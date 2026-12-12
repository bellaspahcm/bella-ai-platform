import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  interiorFinishedGoodMatchesBOQItem,
  isCompleteInteriorBOMForBOQItem,
  type InteriorWorkshopBOMRevision,
  type InteriorWorkshopBOQItem,
} from '../services/interior-workshop-release-readiness.service';

const item: InteriorWorkshopBOQItem = { id: 'boq-sofa', itemName: 'Sofa da', quantity: 1 };
const expected = { boqId: 'boq-r1', designRevisionId: 'design-r1' };

describe('Interior workshop release evidence', () => {
  it('rejects a BOM linked to the BOQ sofa but pointing at a kitchen cabinet', () => {
    const revision: InteriorWorkshopBOMRevision = {
      status: 'approved',
      boqId: expected.boqId,
      boqItemId: item.id,
      designRevisionId: expected.designRevisionId,
      finishedGoodItemId: 'kitchen-cabinet',
      finishedGoodName: 'Hệ tủ bếp Acrylic An Cường phủ bóng gương',
      components: [{ materialId: 'mdf', unit: 'Tấm', quantityPerUnit: 1 }],
    };

    expect(interiorFinishedGoodMatchesBOQItem(item, revision)).toBe(false);
    expect(isCompleteInteriorBOMForBOQItem(item, revision, expected)).toBe(false);
  });

  it('accepts the registered BOQ item identity and requires complete material rows', () => {
    const revision: InteriorWorkshopBOMRevision = {
      status: 'approved',
      boqId: expected.boqId,
      boqItemId: item.id,
      designRevisionId: expected.designRevisionId,
      finishedGoodItemId: item.id,
      finishedGoodName: item.itemName,
      components: [{ materialId: 'material-1', unit: 'Tấm', quantityPerUnit: 2, scrapAllowancePercent: 5 }],
    };

    expect(isCompleteInteriorBOMForBOQItem(item, revision, expected)).toBe(true);
    expect(isCompleteInteriorBOMForBOQItem(item, { ...revision, components: [] }, expected)).toBe(false);
    expect(isCompleteInteriorBOMForBOQItem(item, {
      ...revision, components: [{ materialId: 'material-1', unit: 'Tấm', quantityPerUnit: 0 }],
    }, expected)).toBe(false);
  });

  it('accepts equivalent item names after Vietnamese accent normalization', () => {
    expect(interiorFinishedGoodMatchesBOQItem(
      { id: 'boq-table', itemName: 'Bàn trà đá' },
      { finishedGoodItemId: 'sku-table', finishedGoodName: 'Ban tra da' },
    )).toBe(true);
  });

  it('guards both BOM link creation and the final manufacturing release in SQL', () => {
    const sql = readFileSync(join(process.cwd(), 'supabase/migrations/20261212160000_interior_manufacturing_boq_finished_good_identity.sql'), 'utf8')
      .replace(/\r\n/g, '\n');

    expect(sql).toContain('trg_interior_bom_finished_good_identity');
    expect(sql).toContain('trg_manufacturing_interior_release_identity');
    expect(sql).toContain('translate(');
    expect(sql).toContain("'[^a-z0-9]+', ' ', 'g'");
    expect(sql).toContain('MANUFACTURING_FINISHED_GOOD_SOURCE_MISMATCH');
    expect(sql).toContain('MANUFACTURING_INTERIOR_DESIGN_ASSETS_REQUIRED');
    expect(sql).toContain('MANUFACTURING_INTERIOR_ADDENDUM_EVIDENCE_REQUIRED');
    expect(sql).toContain('FROM PUBLIC, anon, authenticated, service_role');
  });
});
