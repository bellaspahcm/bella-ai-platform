import { readInteriorAccounting } from '../adapters/accounting-readback.adapter';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.types';
import type { OperationalFinanceOverview } from '../domain/operational-finance.types';
const overview = { receipts: [], contracts: [] } as unknown as OperationalFinanceOverview;
it('requires explicit owning evidence; an old metadata-only response is not proof of an empty ledger', async () => {
  const rpc = jest.fn().mockResolvedValue({ data: { sources: [], acceptance: [] }, error: null });
  const result = await readInteriorAccounting({ rpc } as unknown as SupabaseClient<Database>, 'tenant', overview);
  expect(result).toMatchObject({ status: 'unavailable', reason: 'ACCOUNTING_OWNER_EVIDENCE_UNAVAILABLE' });
});
it('uses the scoped owning RPC without requiring a Product service-role fallback', async () => {
  const rpc = jest.fn().mockResolvedValue({ data: { sources: [], acceptance: [], journals: [], canReconcile: true }, error: null });
  expect(await readInteriorAccounting({ rpc } as unknown as SupabaseClient<Database>, 'tenant', overview, 'project')).toMatchObject({ status: 'available', canReconcile: true, rows: [] });
  expect(rpc).toHaveBeenCalledWith('interior_read_finance_posting_sources', { p_project_id: 'project' });
});
