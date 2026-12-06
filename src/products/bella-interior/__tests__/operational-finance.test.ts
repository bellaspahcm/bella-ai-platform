import { readOperationalFinance, type FinanceReader } from '../services/operational-finance.service';

type Row = Record<string, unknown>;
function fixture(overrides: Record<string, Row[]> = {}, failedTable?: string) {
  const tenant_id = 'tenant-a';
  const tables: Record<string, Row[]> = {
    interior_projects: [{ id: 'project', tenant_id, name: 'Actual Project' }],
    interior_contracts: [{ id: 'contract', tenant_id, project_id: 'project', contract_number: 'C-1', status: 'signed', current_contract_value: 600 }],
    interior_payment_milestones: [{ id: 'milestone', tenant_id, contract_id: 'contract', name: 'Deposit', amount: 600, collected_amount: 275, due_date: '2026-10-01' }],
    interior_payment_transactions: [{ id: 'receipt', tenant_id, contract_id: 'contract', milestone_id: 'milestone', amount: 250, reference_code: 'R-1', transaction_date: '2026-11-01' }],
    ...overrides,
  };
  const filters: Array<[string, string, string]> = [];
  const reader = { from(table: string) {
    const query = { select: () => query, order: () => query, eq: (key: string, value: string) => { filters.push([table, key, value]); return query; },
      range: async (from: number, to: number) => ({ data: tables[table].slice(from, to + 1), error: table === failedTable ? { message: 'private error' } : null }) };
    return query;
  } } as unknown as FinanceReader;
  return { reader, tables, filters };
}
const now = new Date('2026-12-06T00:00:00Z');
describe('persisted operational Finance', () => {
  it('keeps schedule collections separate from receipt evidence and reports discrepancies', async () => {
    const { reader, filters } = fixture();
    const result = await readOperationalFinance(reader, 'tenant-a', 'Quý 4/2026', '3_months', 'project', now);
    expect(result.totals).toEqual({ contractValue: 600, scheduled: 600, collectedBySchedule: 275, recordedReceipts: 250, remaining: 325, overdue: 325, periodReceipts: 250 });
    expect(result.contracts[0].receiptVariance).toBe(25);
    expect(result.monthlyCollections).toEqual([{ month: '2026-10', amount: 0 }, { month: '2026-11', amount: 250 }, { month: '2026-12', amount: 0 }]);
    expect(result.unavailable).toContain('Giá vốn thực tế và lợi nhuận');
    expect(filters).toContainEqual(['interior_contracts', 'project_id', 'project']);
    expect(filters.filter(([, key]) => key === 'tenant_id')).toHaveLength(4);
  });
  it('paginates receipts and does not conflate lifetime totals with the selected period', async () => {
    const { reader, tables } = fixture();
    tables.interior_payment_transactions = Array.from({ length: 1001 }, (_, i) => ({ ...tables.interior_payment_transactions[0], id: `r-${i}`, amount: 1, transaction_date: i === 1000 ? '2026-08-01' : '2026-11-01' }));
    const result = await readOperationalFinance(reader, 'tenant-a', 'Quý 4/2026', '3_months', undefined, now);
    expect(result.totals.recordedReceipts).toBe(1001);
    expect(result.totals.periodReceipts).toBe(1000);
  });
  it('rejects failed or foreign-tenant sources instead of returning a zero-filled success', async () => {
    const failed = fixture({}, 'interior_payment_transactions');
    await expect(readOperationalFinance(failed.reader, 'tenant-a', undefined, undefined, undefined, now)).rejects.toThrow('SOURCE_UNAVAILABLE');
    const foreign = fixture({ interior_projects: [{ id: 'project', name: 'Foreign', tenant_id: 'tenant-b' }] });
    await expect(readOperationalFinance(foreign.reader, 'tenant-a', undefined, undefined, undefined, now)).rejects.toThrow('SCOPE_MISMATCH');
  });
  it('excludes unsigned contracts and rejects invalid amounts and periods', async () => {
    const { reader, tables } = fixture();
    tables.interior_contracts[0].status = 'draft';
    expect((await readOperationalFinance(reader, 'tenant-a', undefined, undefined, undefined, now)).totals.contractValue).toBe(0);
    tables.interior_contracts[0].status = 'signed';
    tables.interior_payment_milestones[0].amount = null;
    await expect(readOperationalFinance(reader, 'tenant-a', undefined, undefined, undefined, now)).rejects.toThrow('INVALID_SOURCE');
    await expect(readOperationalFinance(reader, 'tenant-a', 'invalid')).rejects.toThrow('PERIOD_INVALID');
  });
});
