import type { SupabaseClient } from '@supabase/supabase-js';
import { SupabaseInteriorRepository } from '../repositories/supabase.repository';

const tenant = '11111111-1111-4111-8111-111111111111';
const project = '22222222-2222-4222-8222-222222222222';
const orderId = '33333333-3333-4333-8333-333333333333';

describe('unified production readback', () => {
  it('includes the canonical order written by the release RPC without fabricating legacy fields', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: { orders: [{ id: orderId, tenant_id: tenant,
      project_id: project, order_number: 'INT-TEST', status: 'order_released' }], items: [] }, error: null });
    const repo = new SupabaseInteriorRepository({ rpc } as unknown as SupabaseClient);
    jest.spyOn(repo, 'listProductionOrders').mockResolvedValue([]);
    expect(await repo.listProductionOrderSummaries(tenant, project)).toEqual([expect.objectContaining({
      id: orderId, projectId: project, sourceKind: 'manufacturing', status: 'order_released', scheduledCompletionDate: null,
    })]);
    expect(rpc).toHaveBeenCalledWith('manufacturing_list_interior_orders', { p_project_id: project, p_after_id: null });
  });

  it.each([
    { data: null, error: { code: 'PGRST202' } },
    { data: { orders: [{ id: orderId, tenant_id: 'other', project_id: project, order_number: 'BAD', status: 'order_released' }], items: [] }, error: null },
  ])('does not report a partial/foreign dataset as a complete list', async (response) => {
    const repo = new SupabaseInteriorRepository({ rpc: jest.fn().mockResolvedValue(response) } as unknown as SupabaseClient);
    jest.spyOn(repo, 'listProductionOrders').mockResolvedValue([]);
    await expect(repo.listProductionOrderSummaries(tenant, project)).rejects.toThrow();
  });
});
