export interface InteriorWorkshopBOQItem {
  readonly id: string;
  readonly itemName: string;
  readonly quantity: number;
}

export interface InteriorWorkshopBOMRevision {
  readonly status: string;
  readonly boqId?: string;
  readonly boqItemId?: string;
  readonly designRevisionId?: string;
  readonly finishedGoodItemId?: string;
  readonly finishedGoodName?: string;
  readonly components?: readonly unknown[];
}

function normalizedProductName(value: string): string {
  return value.replace(/[đĐ]/g, 'd').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('vi-VN')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

export function interiorFinishedGoodMatchesBOQItem(
  boqItem: Pick<InteriorWorkshopBOQItem, 'id' | 'itemName'>,
  revision: Pick<InteriorWorkshopBOMRevision, 'finishedGoodItemId' | 'finishedGoodName'>,
): boolean {
  if (revision.finishedGoodItemId && revision.finishedGoodItemId === boqItem.id) return true;
  if (!revision.finishedGoodName?.trim() || !boqItem.itemName.trim()) return false;
  return normalizedProductName(revision.finishedGoodName) === normalizedProductName(boqItem.itemName);
}

function isPositiveNumber(value: unknown): boolean {
  const parsed = typeof value === 'number' ? value
    : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0;
}

export function isCompleteInteriorBOMForBOQItem(
  boqItem: InteriorWorkshopBOQItem,
  revision: InteriorWorkshopBOMRevision,
  expected: { readonly boqId: string; readonly designRevisionId: string },
): boolean {
  if (revision.status !== 'approved' || revision.boqId !== expected.boqId
    || revision.boqItemId !== boqItem.id || revision.designRevisionId !== expected.designRevisionId
    || !interiorFinishedGoodMatchesBOQItem(boqItem, revision)
    || !Array.isArray(revision.components) || revision.components.length === 0) return false;

  return revision.components.every((component) => {
    if (typeof component !== 'object' || component === null || Array.isArray(component)) return false;
    const record = component as Record<string, unknown>;
    return typeof record.materialId === 'string' && record.materialId.trim().length > 0
      && typeof record.unit === 'string' && record.unit.trim().length > 0
      && isPositiveNumber(record.quantityPerUnit)
      && (record.scrapAllowancePercent === null || record.scrapAllowancePercent === undefined
        || (typeof record.scrapAllowancePercent === 'number'
          && Number.isFinite(record.scrapAllowancePercent) && record.scrapAllowancePercent >= 0));
  });
}
