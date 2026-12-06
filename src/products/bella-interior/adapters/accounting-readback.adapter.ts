import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.types';
import { interiorRbacRpcClient, isInteriorRbacRecord } from '../lib/rbac-api';
import { reconcileInteriorAccounting } from '../services/accounting-readback.service';
import type { OperationalFinanceOverview } from '../domain/operational-finance.types';
import type { InteriorAccountingReadback } from '../domain/accounting-readback.types';

/** The scoped Product RPC calls the accounting owner's document-read contract.
 * Never interpret an RLS-filtered legacy empty list as missing journal evidence. */
export async function readInteriorAccounting(client: SupabaseClient<Database>, tenantId: string, overview: OperationalFinanceOverview, projectId?: string): Promise<InteriorAccountingReadback> {
  try {
    const source = await interiorRbacRpcClient(client).rpc('interior_read_finance_posting_sources', { p_project_id: projectId ?? null });
    if (source.error) return { status: 'unavailable', reason: 'ACCOUNTING_SOURCE_ACCESS_UNAVAILABLE', rows: [] };
    if (!isInteriorRbacRecord(source.data) || !Array.isArray(source.data.journals)) return { status: 'unavailable', reason: 'ACCOUNTING_OWNER_EVIDENCE_UNAVAILABLE', rows: [] };
    return reconcileInteriorAccounting(overview, tenantId, source.data, source.data.journals);
  } catch { return { status: 'unavailable', reason: 'ACCOUNTING_OWNER_READ_UNAVAILABLE', rows: [] }; }
}
