export interface OperationalFinanceOverview {
  accounting?: import('./accounting-readback.types').InteriorAccountingReadback;
  kind: 'persisted_operational_finance';
  generatedAt: string;
  period: { from: string; to: string; label: string };
  totals: { contractValue: number; scheduled: number; collectedBySchedule: number; recordedReceipts: number; remaining: number; overdue: number; periodReceipts: number };
  projects: Array<{ id: string; name: string; contractValue: number; collected: number; remaining: number }>;
  contracts: Array<{ id: string; projectId: string; number: string; value: number; scheduled: number; collected: number; recordedReceipts: number; scheduleVariance: number; receiptVariance: number }>;
  milestones: Array<{ id: string; projectId: string; contractId: string; name: string; dueDate: string | null; amount: number; collected: number; remaining: number; overdue: boolean }>;
  receipts: Array<{ id: string; projectId: string; contractId: string; reference: string; date: string; amount: number }>;
  monthlyCollections: Array<{ month: string; amount: number }>;
  unavailable: string[];
}
