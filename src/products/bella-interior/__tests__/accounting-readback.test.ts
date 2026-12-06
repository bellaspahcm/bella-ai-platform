import { reconcileInteriorAccounting } from '../services/accounting-readback.service';
import type { OperationalFinanceOverview } from '../domain/operational-finance.types';

const overview = { receipts: [{ id: 'receipt', projectId: 'project', contractId: 'contract', reference: 'R-1', amount: 100 }], contracts: [{ id: 'contract', projectId: 'project', value: 100 }] } as OperationalFinanceOverview;
const metadata = { sources: [{ id: 'outbox', receiptId: 'receipt', projectId: 'project', contractId: 'contract', status: 'COMPLETED' }],
  acceptance: [{ contractId: 'contract', projectId: 'project', customerAcceptanceVerified: false }] };
function entry(credit = '131') {
  return { id: 'journal', tenant_id: 'tenant', reference_type: 'INTERIOR_PAYMENT', reference_id: 'outbox', status: 'POSTED',
    journal_lines: [{ debit_amount: 100, credit_amount: 0, accounting_accounts: { account_code: '1121' } },
      { debit_amount: 0, credit_amount: 100, accounting_accounts: { account_code: credit } }] };
}
describe('Interior ledger readback and confirmed recognition policy', () => {
  it('links through outbox identity and classifies a matching advance without inventing revenue', () => {
    const result = reconcileInteriorAccounting(overview, 'tenant', metadata, [entry()]);
    expect(result.rows[0]).toMatchObject({ status: 'matched', postedCash: 100, postedAdvance: 100, postedRevenue: 0, recognition: 'advance_only', policyMismatch: false });
  });
  it('flags premature posted revenue and keeps it separate from verified recognition eligibility', () => {
    const result = reconcileInteriorAccounting(overview, 'tenant', metadata, [entry('5113')]);
    expect(result.rows[0]).toMatchObject({ postedRevenue: 100, recognition: 'advance_only', policyMismatch: true });
    const accepted = { ...metadata, acceptance: [{ ...metadata.acceptance[0], customerAcceptanceVerified: true }] };
    expect(reconcileInteriorAccounting(overview, 'tenant', accepted, [entry('5113')]).rows[0].recognition).toBe('acceptance_ready_for_accounting_review');
  });
  it('never considers completed outbox alone to be posted evidence', () => {
    expect(reconcileInteriorAccounting(overview, 'tenant', metadata, []).rows[0]).toMatchObject({ status: 'missing_journal', postedCash: null });
    expect(reconcileInteriorAccounting(overview, 'tenant', { ...metadata, sources: [] }, [entry()]).rows[0].status).toBe('missing_journal');
  });
  it('nets an audited reclassification with its original receipt without duplicating cash', () => {
    const adjustment = { ...entry('131'), id: 'adjustment', reference_type: 'INTERIOR_RECLASSIFICATION', journal_lines: [
      { debit_amount: 100, credit_amount: 0, accounting_accounts: { account_code: '5113' } },
      { debit_amount: 0, credit_amount: 100, accounting_accounts: { account_code: '131' } },
    ] };
    expect(reconcileInteriorAccounting(overview, 'tenant', metadata, [entry('5113'), adjustment]).rows[0]).toMatchObject({
      status: 'matched', postedCash: 100, postedRevenue: 0, postedAdvance: 100, policyMismatch: false,
    });
  });
  it('shows earned revenue by contract independently of receipts, including VAT', () => {
    const recognized = { ...entry('5113'), reference_type: 'INTERIOR_HANDOVER', reference_id: 'contract', journal_lines: [
      { debit_amount: 100, credit_amount: 0, accounting_accounts: { account_code: '131' } },
      { debit_amount: 0, credit_amount: 90, accounting_accounts: { account_code: '5113' } },
      { debit_amount: 0, credit_amount: 10, accounting_accounts: { account_code: '3331' } },
    ] };
    const result = reconcileInteriorAccounting(overview, 'tenant', metadata, [entry(), recognized]);
    expect(result.rows[0].postedRevenue).toBe(0);
    expect(result.contracts?.[0]).toMatchObject({ status: 'posted', revenue: 90, vat: 10, gross: 100 });
  });
  it('fails closed for foreign tenant, duplicate entries, broken balance and capped owner reads', () => {
    expect(reconcileInteriorAccounting(overview, 'other-tenant', metadata, [entry()]).status).toBe('unavailable');
    expect(reconcileInteriorAccounting(overview, 'tenant', metadata, [entry(), entry()]).rows[0].status).toBe('invalid_journal');
    const unbalanced = entry(); unbalanced.journal_lines[1].credit_amount = 99;
    expect(reconcileInteriorAccounting(overview, 'tenant', metadata, [unbalanced]).rows[0].status).toBe('invalid_journal');
    expect(reconcileInteriorAccounting(overview, 'tenant', metadata, Array(1000).fill(entry())).reason).toBe('ACCOUNTING_OWNER_READ_LIMIT');
  });
});
