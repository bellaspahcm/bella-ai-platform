import {
  computeMaterialsKpiStats,
  encodeMaterialSpecDescription,
  inferMaterialSupplyType,
  parseMaterialSpecDescription,
} from '../lib/material-spec-metadata';

describe('material-spec-metadata helpers', () => {
  it('round-trips supplyType, origin, unit, and standard inside spec_description', () => {
    const encoded = encodeMaterialSpecDescription({
      specDetails: 'Gỗ công nghiệp phủ Melamine vân sồi',
      supplyType: 'domestic',
      origin: 'Việt Nam (Minh Long)',
      unit: 'Tấm 17mm',
      standard: 'E1 Green Label',
      brand: 'Minh Long',
    });

    const parsed = parseMaterialSpecDescription(encoded, 'Minh Long');
    expect(parsed.cleanSpecDetails).toBe('Gỗ công nghiệp phủ Melamine vân sồi');
    expect(parsed.supplyType).toBe('domestic');
    expect(parsed.origin).toBe('Việt Nam (Minh Long)');
    expect(parsed.unit).toBe('Tấm 17mm');
    expect(parsed.standard).toBe('E1 Green Label');
  });

  it('guarantees domesticPercent + importedPercent === 100% for 3/8 and 5/8 split', () => {
    const stats = computeMaterialsKpiStats([
      { brand: 'An Cường', origin: 'Việt Nam', supplyType: 'domestic', status: 'locked' },
      { brand: 'Vicostone', origin: 'Việt Nam', supplyType: 'domestic', status: 'locked' },
      { brand: 'Dulux', origin: 'Việt Nam', supplyType: 'domestic', status: 'locked' },
      { brand: 'Hafele', origin: 'Đức', supplyType: 'imported', status: 'in_stock' },
      { brand: 'Blum', origin: 'Áo', supplyType: 'imported', status: 'locked' },
      { brand: 'Bosch', origin: 'Tây Ban Nha', supplyType: 'imported', status: 'procuring' },
      { brand: 'Philips', origin: 'Hà Lan', supplyType: 'imported', status: 'in_stock' },
      { brand: 'Walnut FAS', origin: 'Hoa Kỳ', supplyType: 'imported', status: 'locked' },
    ]);

    expect(stats.total).toBe(8);
    expect(stats.approved).toBe(7);
    expect(stats.approvalPercent).toBe(88);
    expect(stats.domestic).toBe(3);
    expect(stats.imported).toBe(5);
    expect(stats.domesticPercent).toBe(38);
    expect(stats.importedPercent).toBe(62);
    expect(stats.domesticPercent + stats.importedPercent).toBe(100);
    expect(stats.domesticBrandsSummary).toBe('An Cường, Vicostone, Dulux');
  });

  it('returns clean empty KPIs when project has zero materials', () => {
    const stats = computeMaterialsKpiStats([]);
    expect(stats.total).toBe(0);
    expect(stats.approved).toBe(0);
    expect(stats.approvalPercent).toBe(0);
    expect(stats.domesticPercent).toBe(0);
    expect(stats.importedPercent).toBe(0);
    expect(stats.domesticBrandsSummary).toBe('Chưa có danh mục');
    expect(stats.importedBrandsSummary).toBe('Chưa có danh mục');
  });

  it('infers domestic vs imported when legacy rows have no encoded supply metadata', () => {
    expect(inferMaterialSupplyType('Minh Long', 'Việt Nam')).toBe('domestic');
    expect(inferMaterialSupplyType('Blum', 'Áo')).toBe('imported');
  });
});
