export interface InteriorAccountingReadback {
  status: 'available' | 'unavailable';
  reason?: string;
  canReconcile?: boolean;
  contracts?: Array<{ contractId: string; projectId: string; journalId: string | null;
    status: 'posted' | 'awaiting_acceptance' | 'ready_for_review' | 'invalid';
    revenue: number | null; vat: number | null; gross: number | null }>;
  rows: Array<{
    receiptId: string; projectId: string; contractId: string; reference: string;
    outboxStatus: string | null; journalId: string | null;
    status: 'matched' | 'missing_journal' | 'invalid_journal';
    postedCash: number | null; postedRevenue: number | null; postedAdvance: number | null;
    recognition: 'advance_only' | 'acceptance_ready_for_accounting_review' | 'unverified';
    policyMismatch: boolean;
  }>;
}
