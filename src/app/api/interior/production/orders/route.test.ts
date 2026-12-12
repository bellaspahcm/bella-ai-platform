import { POST } from './route';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { SupabaseInteriorRepository } from '@/products/bella-interior/repositories/supabase.repository';

jest.mock('@/products/bella-interior/lib/server-context', () => ({ resolveInteriorContext: jest.fn() }));
jest.mock('@/products/bella-interior/repositories/supabase.repository', () => ({ SupabaseInteriorRepository: jest.fn() }));

const mockRpc = jest.fn();
jest.mock('@/products/bella-interior/lib/rbac-api', () => ({
  ...jest.requireActual('@/products/bella-interior/lib/rbac-api'),
  interiorRbacRpcClient: () => ({ rpc: mockRpc }),
}));

const resolve = jest.mocked(resolveInteriorContext);
const repository = jest.mocked(SupabaseInteriorRepository);

describe('Interior production order release boundary', () => {
  beforeEach(() => jest.clearAllMocks());

  it('rejects incomplete input without creating an Interior shadow order', async () => {
    resolve.mockResolvedValue({ ok: true, tenantId: 'tenant-a', supabase: {} } as never);
    const response = await POST(new Request('https://bella.example/api/interior/production/orders', { method: 'POST' }) as never);
    expect(response.status).toBe(400);
    expect(repository).not.toHaveBeenCalled();
  });

  it('delegates only identifiers to the Manufacturing command and confirms a persisted release', async () => {
    resolve.mockResolvedValue({ ok: true, tenantId: 'tenant-a', supabase: {} } as never);
    const id = '00000000-0000-0000-0000-000000000001';
    mockRpc.mockResolvedValue({ data: { manufacturingProductionOrderId: id, status: 'released' }, error: null });
    const response = await POST(new Request('https://bella.example/api/interior/production/orders', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: id, bomRevisionId: id, contractId: id, factoryId: id, warehouseId: id, idempotencyKey: 'release-1', quantity: 999 }),
    }) as never);
    expect(response.status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('manufacturing_release_interior_item_with_payment_exception', {
      p_project_id: id, p_bom_revision_id: id, p_contract_id: id, p_factory_id: id,
      p_source_location_id: id, p_idempotency_key: 'release-1', p_payment_exception_id: null,
    });
    expect(repository).not.toHaveBeenCalled();
  });

  it('forwards only a validated, explicitly approved payment exception identifier', async () => {
    resolve.mockResolvedValue({ ok: true, tenantId: 'tenant-a', supabase: {} } as never);
    const id = '00000000-0000-0000-0000-000000000001';
    const exceptionId = '00000000-0000-0000-0000-000000000002';
    mockRpc.mockResolvedValue({ data: { manufacturingProductionOrderId: id, status: 'released' }, error: null });
    const response = await POST(new Request('https://bella.example/api/interior/production/orders', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: id, bomRevisionId: id, contractId: id, factoryId: id, warehouseId: id,
        idempotencyKey: 'release-with-exception', paymentExceptionId: exceptionId }),
    }) as never);
    expect(response.status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('manufacturing_release_interior_item_with_payment_exception', expect.objectContaining({
      p_payment_exception_id: exceptionId,
    }));
  });

  it('still enforces the Interior release authorization before returning the workflow gate', async () => {
    const response = new Response(JSON.stringify({ success: false, error: 'INTERIOR_PERMISSION_DENIED' }), { status: 403 });
    resolve.mockResolvedValue({ ok: false, response } as never);
    const result = await POST(new Request('https://bella.example/api/interior/production/orders', { method: 'POST' }) as never);
    expect(result.status).toBe(403);
    expect(repository).not.toHaveBeenCalled();
  });
});
