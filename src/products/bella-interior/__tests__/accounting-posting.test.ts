import { runInteriorAccounting } from '../services/accounting-posting.service';
import type { InteriorRbacRpcClient } from '../lib/rbac-api';

describe('Interior persisted-source accounting worker boundary', () => {
  it('passes only scope and dry-run; never accepts a caller amount or tenant', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: { dryRun: true, contracts: [{ contractId: 'c', plan: [{ kind: 'receipt', receiptId: 'r', amount: 100 }], issues: [] }] }, error: null });
    const result = await runInteriorAccounting({ rpc } as InteriorRbacRpcClient, 'p', true);
    expect(rpc).toHaveBeenCalledWith('interior_reconcile_accounting', { p_project_id: 'p', p_dry_run: true });
    expect(result.items).toEqual([{ kind: 'receipt', contractId: 'c', sourceId: 'r', amount: 100 }]);
  });
  it('fails closed on denial, mismatched dry-run and malformed persisted amounts', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: null, error: { code: '42501' } });
    await expect(runInteriorAccounting({ rpc }, null, false)).rejects.toThrow('INTERIOR_ACCOUNTING_ACCESS_DENIED');
    rpc.mockResolvedValue({ data: { dryRun: true, contracts: [] }, error: null });
    await expect(runInteriorAccounting({ rpc }, null, false)).rejects.toThrow('INTERIOR_ACCOUNTING_RESPONSE_INVALID');
    rpc.mockResolvedValue({ data: { dryRun: false, contracts: [{ contractId: 'c', plan: [{ kind: 'receipt', receiptId: 'r', amount: '100' }], issues: [] }] }, error: null });
    await expect(runInteriorAccounting({ rpc }, null, false)).rejects.toThrow('INTERIOR_ACCOUNTING_RESPONSE_INVALID');
  });
  it('keeps approved source issues actionable without leaking database internals', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: { dryRun: false, contracts: [{ contractId: 'c', plan: [], issues: [
      { code: 'INTERIOR_ACCOUNTING_APPROVED_TAX_BASIS_REQUIRED' }, { code: 'private SQL detail' },
    ] }] }, error: null });
    expect((await runInteriorAccounting({ rpc }, null, false)).issues.map(item => item.code)).toEqual([
      'INTERIOR_ACCOUNTING_APPROVED_TAX_BASIS_REQUIRED', 'INTERIOR_ACCOUNTING_POSTING_FAILED',
    ]);
  });
});
