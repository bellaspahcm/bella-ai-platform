import { GET, POST } from './route';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { interiorRbacRpcClient } from '@/products/bella-interior/lib/rbac-api';
import { changeLinkedLegacyStock } from '@/platform/logistics/warehouse/legacy-stock.adapter';

jest.mock('@/products/bella-interior/lib/server-context', () => ({ resolveInteriorContext: jest.fn() }));
jest.mock('@/products/bella-interior/lib/rbac-api', () => ({
  ...jest.requireActual('@/products/bella-interior/lib/rbac-api'),
  interiorRbacRpcClient: jest.fn(),
}));
jest.mock('@/platform/logistics/warehouse/legacy-stock.adapter', () => ({ changeLinkedLegacyStock: jest.fn() }));

const resolve = jest.mocked(resolveInteriorContext);
const rpcClient = jest.mocked(interiorRbacRpcClient);
const change = jest.mocked(changeLinkedLegacyStock);
const itemId = '123e4567-e89b-42d3-a456-426614174005';
const warehouseId = '123e4567-e89b-42d3-a456-426614174006';
const orderId = '123e4567-e89b-42d3-a456-426614174007';

function setup(rpc: jest.Mock) {
  resolve.mockResolvedValue({ ok: true, tenantId: 'tenant-a', supabase: {} } as never);
  rpcClient.mockReturnValue({ rpc } as never);
}

describe('Interior stock adapter API', () => {
  beforeEach(() => jest.clearAllMocks());

  it('reads current source stock through the guarded Logistics RPC', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: { items: [] }, error: null });
    setup(rpc);
    const response = await GET(new Request('https://bella.example/api/interior/production/stock'));
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('logistics_list_interior_legacy_stock');
  });

  it('creates the selected warehouse and links the exact item identity', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: { id: warehouseId }, error: null });
    setup(rpc);
    const created = await POST(new Request('https://bella.example/api/interior/production/stock', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'create_warehouse', name: 'Kho vật tư', code: 'WAREHOUSE-MATERIALS', address: '' }),
    }));
    expect(created.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('logistics_create_interior_warehouse', {
      p_name: 'Kho vật tư', p_code: 'WAREHOUSE-MATERIALS', p_address: '',
    });

    rpc.mockClear().mockResolvedValue({ data: { itemId, warehouseId }, error: null });
    const linked = await POST(new Request('https://bella.example/api/interior/production/stock', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'link', itemId, warehouseId }),
    }));
    expect(linked.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('logistics_link_interior_inventory_item', { p_item_id: itemId, p_location_id: warehouseId });
  });

  it('issues only a positive quantity against the selected released order with a stable retry key', async () => {
    const rpc = jest.fn();
    setup(rpc);
    change.mockResolvedValue({ handled: true, newStock: 4 } as never);
    const response = await POST(new Request('https://bella.example/api/interior/production/stock', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'move', itemId, orderId, quantity: 2, idempotencyKey: 'issue-1' }),
    }));
    expect(response.status).toBe(200);
    expect(change).toHaveBeenCalledWith({}, {
      itemId, change: -2, orderId, commandKey: 'issue-1', notes: '',
    });
    expect(rpc).not.toHaveBeenCalled();

    const invalid = await POST(new Request('https://bella.example/api/interior/production/stock', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'move', itemId, orderId, quantity: 0, idempotencyKey: 'issue-2' }),
    }));
    expect(invalid.status).toBe(400);
    expect(change).toHaveBeenCalledTimes(1);
  });
});
