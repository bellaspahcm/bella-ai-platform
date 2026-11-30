/**
 * Bella Interior OS — Material Spec Metadata & Supply Classification Helpers
 *
 * Single source of truth for:
 * - Supply classification (domestic vs imported)
 * - Structured encoding/decoding of supplyType, origin, unit, and standard inside
 *   interior_design_material_specs.spec_description without requiring a schema migration
 * - Consistent KPI aggregation (ensuring domesticPercent + importedPercent === 100%)
 */

export type MaterialSupplyType = 'domestic' | 'imported';

export interface MaterialSpecMetadata {
  cleanSpecDetails: string;
  supplyType: MaterialSupplyType;
  origin: string;
  unit: string;
  standard: string;
}

export interface MaterialKpiInputItem {
  brand: string;
  origin: string;
  supplyType?: MaterialSupplyType;
  status: string;
  sampleStatus?: string;
}

export interface MaterialsKpiStats {
  total: number;
  approved: number;
  approvalPercent: number;
  domestic: number;
  imported: number;
  domesticPercent: number;
  importedPercent: number;
  domesticBrandsSummary: string;
  importedBrandsSummary: string;
}

const DOMESTIC_KEYWORDS = [
  'an cường',
  'đồng tâm',
  'vicostone',
  'dulux',
  'inchem',
  'việt nam',
  'vietnam',
  'viet nam',
  'minh long',
  'ba thanh',
  'viglacera',
  'eurotile',
  'hòa phát',
  'hoa phat',
  'nội địa',
  'noi dia',
];

export function inferMaterialSupplyType(brand: string, origin: string): MaterialSupplyType {
  const haystack = `${brand || ''} ${origin || ''}`.toLowerCase();
  return DOMESTIC_KEYWORDS.some((kw) => haystack.includes(kw)) ? 'domestic' : 'imported';
}

export function supplyTypeLabel(supplyType: MaterialSupplyType): string {
  return supplyType === 'domestic' ? 'Nội địa' : 'Nhập khẩu';
}

export function encodeMaterialSpecDescription(input: {
  specDetails: string;
  supplyType?: MaterialSupplyType;
  origin?: string;
  unit?: string;
  standard?: string;
  brand?: string;
}): string {
  const baseDetails = input.specDetails.trim() || 'Theo tiêu chuẩn hồ sơ thiết kế thi công';
  const origin = (input.origin ?? '').trim();
  const supplyType = input.supplyType ?? inferMaterialSupplyType(input.brand ?? '', origin);
  const resolvedOrigin = origin || (supplyType === 'domestic' ? 'Việt Nam' : 'Nhập khẩu');
  const unit = (input.unit ?? '').trim() || 'Tấm / Cái';
  const standard = (input.standard ?? '').trim() || 'TCVN / Tiêu chuẩn nhà sản xuất';

  // Strip any previously encoded metadata segments before re-encoding
  const cleanBase = baseDetails
    .split('|')
    .map((s) => s.trim())
    .filter((s) => s && !/^(Nguồn|Xuất xứ|ĐVT|Chuẩn):/i.test(s))
    .join(' | ');

  return `${cleanBase} | Nguồn: ${supplyTypeLabel(supplyType)} | Xuất xứ: ${resolvedOrigin} | ĐVT: ${unit} | Chuẩn: ${standard}`;
}

export function parseMaterialSpecDescription(
  rawSpecDescription: string | null | undefined,
  brand: string,
): MaterialSpecMetadata {
  const raw = (rawSpecDescription ?? '').trim();
  const parts = raw.split('|').map((p) => p.trim()).filter(Boolean);

  let parsedSupply: MaterialSupplyType | null = null;
  let parsedOrigin = '';
  let parsedUnit = '';
  let parsedStandard = '';
  const cleanParts: string[] = [];

  for (const part of parts) {
    const supplyMatch = /^Nguồn:\s*(.+)$/i.exec(part);
    if (supplyMatch) {
      const val = supplyMatch[1].trim().toLowerCase();
      parsedSupply = val.includes('nội địa') || val === 'domestic' ? 'domestic' : 'imported';
      continue;
    }
    const originMatch = /^Xuất xứ:\s*(.+)$/i.exec(part);
    if (originMatch) {
      parsedOrigin = originMatch[1].trim();
      continue;
    }
    const unitMatch = /^ĐVT:\s*(.+)$/i.exec(part);
    if (unitMatch) {
      parsedUnit = unitMatch[1].trim();
      continue;
    }
    const stdMatch = /^Chuẩn:\s*(.+)$/i.exec(part);
    if (stdMatch) {
      parsedStandard = stdMatch[1].trim();
      continue;
    }
    cleanParts.push(part);
  }

  const supplyType = parsedSupply ?? inferMaterialSupplyType(brand, parsedOrigin);
  const origin = parsedOrigin || (supplyType === 'domestic' ? 'Việt Nam' : 'Nhập khẩu');

  return {
    cleanSpecDetails: cleanParts.join(' | ') || raw,
    supplyType,
    origin,
    unit: parsedUnit || 'Tấm / Cái',
    standard: parsedStandard || 'TCVN / Tiêu chuẩn nhà sản xuất',
  };
}

export function computeMaterialsKpiStats(items: MaterialKpiInputItem[]): MaterialsKpiStats {
  const total = items.length;
  const approved = items.filter(
    (m) =>
      m.status === 'locked' ||
      m.status === 'in_stock' ||
      m.status === 'approved' ||
      Boolean(m.sampleStatus && (m.sampleStatus.includes('ký') || m.sampleStatus.includes('đạt') || m.sampleStatus.includes('duyệt'))),
  ).length;

  const domesticItems = items.filter(
    (m) => (m.supplyType ?? inferMaterialSupplyType(m.brand, m.origin)) === 'domestic',
  );
  const importedItems = items.filter(
    (m) => (m.supplyType ?? inferMaterialSupplyType(m.brand, m.origin)) === 'imported',
  );

  const domestic = domesticItems.length;
  const imported = importedItems.length;
  const domesticPercent = total > 0 ? Math.round((domestic / total) * 100) : 0;
  const importedPercent = total > 0 ? 100 - domesticPercent : 0;
  const approvalPercent = total > 0 ? Math.round((approved / total) * 100) : 0;

  const summarizeBrands = (list: MaterialKpiInputItem[]): string => {
    const unique = Array.from(new Set(list.map((i) => i.brand.trim()).filter(Boolean)));
    if (unique.length === 0) return 'Chưa có danh mục';
    const top = unique.slice(0, 3).join(', ');
    return unique.length > 3 ? `${top}, +${unique.length - 3}` : top;
  };

  return {
    total,
    approved,
    approvalPercent,
    domestic,
    imported,
    domesticPercent,
    importedPercent,
    domesticBrandsSummary: summarizeBrands(domesticItems),
    importedBrandsSummary: summarizeBrands(importedItems),
  };
}
