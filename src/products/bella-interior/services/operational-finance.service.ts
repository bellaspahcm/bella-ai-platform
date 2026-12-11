import type { OperationalFinanceOverview } from '../domain/operational-finance.types';
import { isInteriorRbacRecord } from '../lib/rbac-api';

// Narrow read-only PostgREST contract. The caller supplies the authenticated client;
// every page retains tenant/project filters and RLS, never a service-role client.
interface ReadQuery extends PromiseLike<{ data: unknown[] | null; error: unknown }> {
  select(columns: string): ReadQuery;
  eq(column: string, value: string): ReadQuery;
  order(column: string): ReadQuery;
  range(from: number, to: number): ReadQuery;
}
export interface FinanceReader { from(table: string): ReadQuery }
type Row = Record<string, unknown>;
function amount(value: unknown): number {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === ''
    || !Number.isFinite(Number(value))) throw new Error('INTERIOR_FINANCE_INVALID_SOURCE');
  return Number(value);
}
function text(row: Row, key: string): string {
  if (typeof row[key] !== 'string' || !row[key]) throw new Error('INTERIOR_FINANCE_INVALID_SOURCE');
  return row[key];
}
function date(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)
    || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    throw new Error('INTERIOR_FINANCE_INVALID_DATE');
  }
  return value;
}

export async function readOperationalFinance(
  reader: FinanceReader, tenantId: string, quarter?: string, period = '3_months', projectId?: string, now = new Date(),
): Promise<OperationalFinanceOverview> {
  if (!tenantId) throw new Error('INTERIOR_FINANCE_CONTEXT_REQUIRED');
  const match = quarter?.match(/^Quý ([1-4])\/(\d{4})$/);
  if (quarter && !match) throw new Error('INTERIOR_FINANCE_PERIOD_INVALID');
  const year = match ? Number(match[2]) : now.getUTCFullYear();
  if (year < 2000 || year > 2100) throw new Error('INTERIOR_FINANCE_PERIOD_INVALID');
  const endMonth = match ? Number(match[1]) * 3 : Math.floor(now.getUTCMonth() / 3) * 3 + 3;
  if (!['3_months', '6_months', '1_year'].includes(period)) throw new Error('INTERIOR_FINANCE_PERIOD_INVALID');
  const months = period === '1_year' ? 12 : period === '6_months' ? 6 : 3;
  const from = new Date(Date.UTC(year, endMonth - months, 1)).toISOString().slice(0, 10);
  const to = new Date(Date.UTC(year, endMonth, 0)).toISOString().slice(0, 10);
  const today = now.toISOString().slice(0, 10);
  async function read(table: string, columns: string, projectScoped = false): Promise<Row[]> {
    const rows: Row[] = [];
    for (let start = 0; ; start += 500) {
      let query = reader.from(table).select(columns).eq('tenant_id', tenantId).order('id');
      if (projectScoped && projectId) query = query.eq(table === 'interior_projects' ? 'id' : 'project_id', projectId);
      const result = await query.range(start, start + 499);
      if (result.error || !Array.isArray(result.data)) throw new Error('INTERIOR_FINANCE_SOURCE_UNAVAILABLE');
      for (const row of result.data) {
        if (!isInteriorRbacRecord(row) || row.tenant_id !== tenantId) throw new Error('INTERIOR_FINANCE_SOURCE_SCOPE_MISMATCH');
        rows.push(row);
      }
      if (result.data.length < 500) return rows;
    }
  }
  const [projectRows, contractRows, milestoneRows, receiptRows] = await Promise.all([
    read('interior_projects', 'id,tenant_id,name', true),
    read('interior_contracts', 'id,tenant_id,project_id,contract_number,status,current_contract_value', true),
    read('interior_payment_milestones', 'id,tenant_id,contract_id,name,amount,collected_amount,due_date'),
    read('interior_payment_transactions', 'id,tenant_id,contract_id,milestone_id,amount,reference_code,transaction_date'),
  ]);
  if (projectId && !projectRows.some(row => row.id === projectId)) throw new Error('INTERIOR_FINANCE_PROJECT_UNAVAILABLE');
  const projectIds = new Set(projectRows.map(row => text(row, 'id')));
  const eligible = contractRows.filter(row => projectIds.has(text(row, 'project_id')) && ['signed', 'active', 'completed'].includes(String(row.status)));
  const contractsById = new Map(eligible.map(row => [text(row, 'id'), row]));
  const milestones = milestoneRows.filter(row => contractsById.has(text(row, 'contract_id'))).map(row => {
    const contract = contractsById.get(text(row, 'contract_id'))!;
    const value = amount(row.amount), collected = amount(row.collected_amount);
    const dueDate = row.due_date === null ? null : date(row.due_date);
    return { id: text(row, 'id'), projectId: text(contract, 'project_id'), contractId: text(row, 'contract_id'),
      name: text(row, 'name'), dueDate, amount: value, collected, remaining: Math.max(0, value - collected),
      overdue: dueDate !== null && dueDate < today && collected < value };
  });
  const milestoneContracts = new Map(milestones.map(row => [row.id, row.contractId]));
  const receipts = receiptRows.filter(row => contractsById.has(text(row, 'contract_id'))).map(row => {
    if (milestoneContracts.get(text(row, 'milestone_id')) !== text(row, 'contract_id')) throw new Error('INTERIOR_FINANCE_RECEIPT_LINEAGE_INVALID');
    return { id: text(row, 'id'), projectId: text(contractsById.get(text(row, 'contract_id'))!, 'project_id'),
      contractId: text(row, 'contract_id'), milestoneId: text(row, 'milestone_id'), reference: text(row, 'reference_code'), date: date(row.transaction_date), amount: amount(row.amount) };
  }).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  const contracts = eligible.map(row => {
    const id = text(row, 'id'), values = milestones.filter(item => item.contractId === id);
    const scheduled = values.reduce((sum, item) => sum + item.amount, 0);
    const collected = values.reduce((sum, item) => sum + item.collected, 0);
    const recordedReceipts = receipts.filter(item => item.contractId === id).reduce((sum, item) => sum + item.amount, 0);
    const value = amount(row.current_contract_value);
    return { id, projectId: text(row, 'project_id'), number: text(row, 'contract_number'), value, scheduled, collected,
      recordedReceipts, scheduleVariance: value - scheduled, receiptVariance: collected - recordedReceipts };
  });
  const projects = projectRows.map(row => {
    const values = contracts.filter(item => item.projectId === row.id);
    return { id: text(row, 'id'), name: text(row, 'name'), contractValue: values.reduce((sum, item) => sum + item.value, 0),
      collected: values.reduce((sum, item) => sum + item.collected, 0), remaining: values.reduce((sum, item) => sum + Math.max(0, item.value - item.collected), 0) };
  });
  const monthlyCollections = Array.from({ length: months }, (_, index) => {
    const month = new Date(Date.UTC(year, endMonth - months + index, 1)).toISOString().slice(0, 7);
    return { month, amount: receipts.filter(item => item.date.startsWith(month)).reduce((sum, item) => sum + item.amount, 0) };
  });
  return { kind: 'persisted_operational_finance', generatedAt: now.toISOString(), period: { from, to, label: `${from} — ${to}` },
    totals: { contractValue: contracts.reduce((sum, item) => sum + item.value, 0), scheduled: milestones.reduce((sum, item) => sum + item.amount, 0),
      collectedBySchedule: milestones.reduce((sum, item) => sum + item.collected, 0), recordedReceipts: receipts.reduce((sum, item) => sum + item.amount, 0),
      remaining: projects.reduce((sum, item) => sum + item.remaining, 0), overdue: milestones.filter(item => item.overdue).reduce((sum, item) => sum + item.remaining, 0),
      periodReceipts: receipts.filter(item => item.date >= from && item.date <= to).reduce((sum, item) => sum + item.amount, 0) },
    projects, contracts, milestones, receipts, monthlyCollections,
    unavailable: ['Doanh thu kế toán đã ghi nhận', 'Giá vốn thực tế và lợi nhuận', 'Dòng tiền chi và dự báo'],
  };
}
