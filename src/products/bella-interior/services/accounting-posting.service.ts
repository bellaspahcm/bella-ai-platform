import { isInteriorRbacRecord, type InteriorRbacRpcClient } from '../lib/rbac-api';

export interface InteriorPostingResult {
  dryRun: boolean;
  items: Array<{ kind: 'receipt' | 'reclassification' | 'recognition'; sourceId: string; contractId: string; amount: number }>;
  issues: Array<{ contractId: string; code: string }>;
}

/** Amounts and identities are always resolved from persisted sources inside the RPC. */
export async function runInteriorAccounting(client: InteriorRbacRpcClient, projectId: string | null, dryRun: boolean): Promise<InteriorPostingResult> {
  const { data, error } = await client.rpc('interior_reconcile_accounting', { p_project_id: projectId, p_dry_run: dryRun });
  if (error) throw new Error(error.code === '42501' ? 'INTERIOR_ACCOUNTING_ACCESS_DENIED' : 'INTERIOR_ACCOUNTING_UNAVAILABLE');
  if (!isInteriorRbacRecord(data) || data.dryRun !== dryRun || !Array.isArray(data.contracts)) throw new Error('INTERIOR_ACCOUNTING_RESPONSE_INVALID');
  const items: InteriorPostingResult['items'] = [], issues: InteriorPostingResult['issues'] = [];
  for (const contract of data.contracts) {
    if (!isInteriorRbacRecord(contract) || typeof contract.contractId !== 'string' || !Array.isArray(contract.plan) || !Array.isArray(contract.issues)) throw new Error('INTERIOR_ACCOUNTING_RESPONSE_INVALID');
    for (const item of contract.plan) {
      if (!isInteriorRbacRecord(item) || !['receipt', 'reclassification', 'recognition'].includes(String(item.kind))
        || typeof item.amount !== 'number' || !Number.isFinite(item.amount) || item.amount <= 0) throw new Error('INTERIOR_ACCOUNTING_RESPONSE_INVALID');
      const sourceId = item.kind === 'recognition' ? item.dossierId : item.receiptId;
      if (typeof sourceId !== 'string') throw new Error('INTERIOR_ACCOUNTING_RESPONSE_INVALID');
      items.push({ kind: item.kind as InteriorPostingResult['items'][number]['kind'], sourceId, contractId: contract.contractId, amount: item.amount });
    }
    for (const issue of contract.issues) {
      const code = isInteriorRbacRecord(issue) && typeof issue.code === 'string' && /^(INTERIOR_ACCOUNTING|ACCOUNTING)_[A-Z_]+$/.test(issue.code)
        ? issue.code : 'INTERIOR_ACCOUNTING_POSTING_FAILED';
      issues.push({ contractId: contract.contractId, code });
    }
  }
  return { dryRun, items, issues };
}
