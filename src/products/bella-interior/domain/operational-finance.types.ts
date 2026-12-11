export interface OperationalFinanceOverview {
  accounting?: import('./accounting-readback.types').InteriorAccountingReadback;
  tt99?: {
    status: 'available' | 'unavailable';
    reason?: string;
    totals: { issuedReceivable: number | null; unbilledContractValue: number | null; customerAdvances: number | null; recognizedRevenue: number | null };
    contracts: Array<{ id: string; projectId: string; number: string; value: number; basis: 'planned_payment_schedule' | 'actual_work_quantity' | null; basisEvidenceReference: string | null; canWrite: boolean; canSetBasis: boolean }>;
    invoices: Array<{ id: string; projectId: string; contractId: string; milestoneId: string; milestoneName: string; invoiceNumber: string; issueDate: string; dueDate: string | null; net: number; vatRate: number; vat: number; gross: number; received: number; receivable: number; basis: 'planned_payment_schedule' | 'actual_work_quantity'; accountingStatus: string; recognizedRevenue: number }>;
    measurements: Array<{ id: string; projectId: string; contractId: string; periodEnd: string; amount: number; evidenceReference: string; accountingStatus: string }>;
  };
  kind: 'persisted_operational_finance';
  generatedAt: string;
  period: { from: string; to: string; label: string };
  totals: { contractValue: number; scheduled: number; collectedBySchedule: number; recordedReceipts: number; remaining: number; overdue: number; periodReceipts: number };
  projects: Array<{ id: string; name: string; contractValue: number; collected: number; remaining: number }>;
  contracts: Array<{ id: string; projectId: string; number: string; value: number; scheduled: number; collected: number; recordedReceipts: number; scheduleVariance: number; receiptVariance: number }>;
  milestones: Array<{ id: string; projectId: string; contractId: string; name: string; dueDate: string | null; amount: number; collected: number; remaining: number; overdue: boolean }>;
  receipts: Array<{ id: string; projectId: string; contractId: string; milestoneId: string; reference: string; date: string; amount: number }>;
  monthlyCollections: Array<{ month: string; amount: number }>;
  unavailable: string[];
}
