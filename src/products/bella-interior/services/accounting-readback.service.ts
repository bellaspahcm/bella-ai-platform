import { isInteriorRbacRecord } from '../lib/rbac-api';
import type { OperationalFinanceOverview } from '../domain/operational-finance.types';
import type { InteriorAccountingReadback } from '../domain/accounting-readback.types';

type RecordValue = Record<string, unknown>;
export function reconcileInteriorAccounting(overview: OperationalFinanceOverview, tenantId: string, metadata: unknown, journals: unknown): InteriorAccountingReadback {
  const unavailable = (reason: string): InteriorAccountingReadback => ({ status: 'unavailable', reason, rows: [] });
  if (!isInteriorRbacRecord(metadata) || !Array.isArray(metadata.sources) || !Array.isArray(metadata.acceptance)
    || !Array.isArray(journals)) return unavailable('ACCOUNTING_SOURCE_INVALID');
  // The owner public list has a bounded PostgREST response; never certify a read at its cap.
  if (journals.length >= 1000) return unavailable('ACCOUNTING_OWNER_READ_LIMIT');
  const records = (values: unknown[]) => values.filter(isInteriorRbacRecord);
  const sources = records(metadata.sources), acceptance = records(metadata.acceptance), entries = records(journals);
  if (sources.length !== metadata.sources.length || acceptance.length !== metadata.acceptance.length || entries.length !== journals.length) return unavailable('ACCOUNTING_SOURCE_INVALID');
  if (entries.some(entry => entry.tenant_id !== tenantId)) return unavailable('ACCOUNTING_TENANT_MISMATCH');
  const number = (value: unknown) => {
    if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '' || !Number.isFinite(Number(value))) throw new Error('INVALID_AMOUNT');
    return Number(value);
  };
  try {
    const rows: InteriorAccountingReadback['rows'] = overview.receipts.map(receipt => {
      const linked = sources.filter(source => source.receiptId === receipt.id && source.projectId === receipt.projectId && source.contractId === receipt.contractId);
      const decisions = acceptance.filter(item => item.contractId === receipt.contractId && item.projectId === receipt.projectId);
      const verified = decisions.length === 1 && typeof decisions[0].customerAcceptanceVerified === 'boolean';
      const eligible = verified && decisions[0].customerAcceptanceVerified === true;
      const recognition = !verified ? 'unverified' as const : eligible ? 'acceptance_ready_for_accounting_review' as const : 'advance_only' as const;
      const matched = linked.length === 1 ? entries.filter(entry => entry.reference_type === 'INTERIOR_PAYMENT' && entry.reference_id === linked[0].id && entry.status === 'POSTED') : [];
      const adjustments = linked.length === 1 ? entries.filter(entry => entry.reference_type === 'INTERIOR_RECLASSIFICATION' && entry.reference_id === linked[0].id && entry.status === 'POSTED') : [];
      const base = { receiptId: receipt.id, projectId: receipt.projectId, contractId: receipt.contractId, reference: receipt.reference,
        outboxStatus: linked.length === 1 && typeof linked[0].status === 'string' ? linked[0].status : null,
        journalId: null, postedCash: null, postedRevenue: null, postedAdvance: null, recognition, policyMismatch: false };
      if (linked.length > 1 || matched.length > 1 || adjustments.length > 1) return { ...base, status: 'invalid_journal' as const };
      if (!matched.length) return { ...base, status: 'missing_journal' as const };
      const entry = matched[0];
      if (typeof entry.id !== 'string' || !Array.isArray(entry.journal_lines) || entry.journal_lines.length < 2) return { ...base, status: 'invalid_journal' as const };
      let debit = 0, credit = 0, cash = 0, revenue = 0, advance = 0;
      for (const journal of [...matched, ...adjustments]) {
       if (!Array.isArray(journal.journal_lines) || journal.journal_lines.length < 2) throw new Error('INVALID_LINES');
       let entryDebit = 0, entryCredit = 0;
       for (const value of journal.journal_lines) {
        if (!isInteriorRbacRecord(value) || !isInteriorRbacRecord(value.accounting_accounts)) throw new Error('INVALID_LINE');
        const line: RecordValue = value, account = value.accounting_accounts;
        if (typeof account.account_code !== 'string') throw new Error('ACCOUNT_REQUIRED');
        const d = number(line.debit_amount), c = number(line.credit_amount);
        if (d < 0 || c < 0 || (d > 0 && c > 0)) throw new Error('INVALID_LINE');
        debit += d; credit += c; entryDebit += d; entryCredit += c;
        if (/^(111|112)/.test(account.account_code)) cash += d - c;
        if (account.account_code.startsWith('511')) revenue += c - d;
        if (account.account_code === '131') advance += c - d;
       }
       if (entryDebit <= 0 || Math.abs(entryDebit - entryCredit) > 0.01) return { ...base, status: 'invalid_journal' as const };
      }
      if (debit <= 0 || Math.abs(debit - credit) > 0.01 || Math.abs(cash - receipt.amount) > 0.01) return { ...base, status: 'invalid_journal' as const };
      return { ...base, status: 'matched' as const, journalId: entry.id, postedCash: cash, postedRevenue: revenue, postedAdvance: advance,
        policyMismatch: !eligible && revenue > 0.01 };
    });
    const contracts: NonNullable<InteriorAccountingReadback['contracts']> = overview.contracts.map(contract => {
      const decision = acceptance.find(item => item.contractId === contract.id && item.projectId === contract.projectId);
      const matched = entries.filter(entry => entry.reference_type === 'INTERIOR_HANDOVER' && entry.reference_id === contract.id && entry.status === 'POSTED');
      const base = { contractId: contract.id, projectId: contract.projectId, journalId: null, revenue: null, vat: null, gross: null };
      if (!matched.length) return { ...base, status: decision?.customerAcceptanceVerified === true ? 'ready_for_review' as const : 'awaiting_acceptance' as const };
      const entry = matched[0];
      if (matched.length !== 1 || typeof entry.id !== 'string' || !Array.isArray(entry.journal_lines)) return { ...base, status: 'invalid' as const };
      let debit = 0, credit = 0, revenue = 0, vat = 0, gross = 0;
      for (const value of entry.journal_lines) {
        if (!isInteriorRbacRecord(value) || !isInteriorRbacRecord(value.accounting_accounts)) throw new Error('INVALID_LINE');
        const code = value.accounting_accounts.account_code;
        const d = number(value.debit_amount), c = number(value.credit_amount);
        if (typeof code !== 'string' || d < 0 || c < 0 || (d > 0 && c > 0)) throw new Error('INVALID_LINE');
        debit += d; credit += c;
        if (code === '131') gross += d - c;
        else if (code === '5113') revenue += c - d;
        else if (code === '3331') vat += c - d;
        else throw new Error('UNEXPECTED_RECOGNITION_ACCOUNT');
      }
      if (gross <= 0 || revenue <= 0 || vat < 0 || Math.abs(debit-credit)>0.01 || Math.abs(gross-revenue-vat)>0.01 || Math.abs(gross-contract.value)>0.01)
        return { ...base, status: 'invalid' as const };
      return { ...base, journalId: entry.id, revenue, vat, gross, status: 'posted' as const };
    });
    return { status: 'available', rows, contracts, canReconcile: metadata.canReconcile === true };
  } catch { return unavailable('ACCOUNTING_LINE_EVIDENCE_INVALID'); }
}
