import { GET } from './route';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { interiorRbacRpcClient } from '@/products/bella-interior/lib/rbac-api';

jest.mock('@/products/bella-interior/lib/server-context', () => ({ resolveInteriorContext: jest.fn() }));
jest.mock('@/products/bella-interior/lib/rbac-api', () => ({
  ...jest.requireActual('@/products/bella-interior/lib/rbac-api'),
  interiorRbacRpcClient: jest.fn(),
}));

const resolve = jest.mocked(resolveInteriorContext);
const rpcClient = jest.mocked(interiorRbacRpcClient);
const projectId = '123e4567-e89b-42d3-a456-426614174000';
const orderId = '123e4567-e89b-42d3-a456-426614174007';

describe('Interior order materials API', () => {
  beforeEach(() => jest.clearAllMocks());

  it('requires both valid project and order IDs before reading', async () => {
    resolve.mockResolvedValue({ ok: true, tenantId: 'tenant-a', supabase: {} } as never);
    const rpc = jest.fn();
    rpcClient.mockReturnValue({ rpc } as never);
    const response = await GET(new Request(`https://bella.example/api/interior/production/materials?projectId=${projectId}`));
    expect(response.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('reads readback through the tenant/project-scoped Manufacturing RPC', async () => {
    resolve.mockResolvedValue({ ok: true, tenantId: 'tenant-a', supabase: {} } as never);
    const rpc = jest.fn().mockResolvedValue({ data: { materials: [] }, error: null });
    rpcClient.mockReturnValue({ rpc } as never);
    const response = await GET(new Request(`https://bella.example/api/interior/production/materials?projectId=${projectId}&orderId=${orderId}`));
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('manufacturing_list_interior_order_materials', { p_project_id: projectId, p_order_id: orderId });
  });

  it('does not bypass a denied Interior context', async () => {
    resolve.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) } as never);
    const response = await GET(new Request(`https://bella.example/api/interior/production/materials?projectId=${projectId}&orderId=${orderId}`));
    expect(response.status).toBe(403);
    expect(rpcClient).not.toHaveBeenCalled();
  });
});
