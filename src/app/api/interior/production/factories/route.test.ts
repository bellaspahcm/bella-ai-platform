import { GET, PATCH, POST } from './route';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { interiorRbacRpcClient } from '@/products/bella-interior/lib/rbac-api';

jest.mock('@/products/bella-interior/lib/server-context', () => ({ resolveInteriorContext: jest.fn() }));
jest.mock('@/products/bella-interior/lib/rbac-api', () => ({
  ...jest.requireActual('@/products/bella-interior/lib/rbac-api'),
  interiorRbacRpcClient: jest.fn(),
}));

const resolve = jest.mocked(resolveInteriorContext);
const rpcClient = jest.mocked(interiorRbacRpcClient);
const id = '123e4567-e89b-42d3-a456-426614174004';

function setup(rpc: jest.Mock) {
  resolve.mockResolvedValue({ ok: true, tenantId: 'tenant-a', supabase: {} } as never);
  rpcClient.mockReturnValue({ rpc } as never);
}

describe('Interior factory API', () => {
  beforeEach(() => jest.clearAllMocks());

  it('reads factories through the authorized RPC', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: { factories: [] }, error: null });
    setup(rpc);
    const response = await GET(new Request('https://bella.example/api/interior/production/factories'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { factories: [] } });
    expect(rpc).toHaveBeenCalledWith('interior_list_factories');
  });

  it('creates only validated factory fields and confirms a persisted ID', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: { id, name: 'Xưởng chính' }, error: null });
    setup(rpc);
    const response = await POST(new Request('https://bella.example/api/interior/production/factories', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Xưởng chính', code: 'FACTORY-MAIN', address: '', phone: '', contact: '' }),
    }));
    expect(response.status).toBe(201);
    expect(rpc).toHaveBeenCalledWith('interior_create_factory', {
      p_name: 'Xưởng chính', p_code: 'FACTORY-MAIN', p_address: '', p_phone: '', p_contact: '',
    });
  });

  it('rejects malformed updates and reports database permission denial', async () => {
    const rpc = jest.fn();
    setup(rpc);
    const malformed = await PATCH(new Request('https://bella.example/api/interior/production/factories', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'bad', name: 'Xưởng chính', code: 'F', address: '', phone: '', contact: '' }),
    }));
    expect(malformed.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();

    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'INTERIOR_PERMISSION_DENIED' } });
    const denied = await PATCH(new Request('https://bella.example/api/interior/production/factories', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, name: 'Xưởng chính', code: 'FACTORY-MAIN', address: '', phone: '', contact: '' }),
    }));
    expect(denied.status).toBe(403);
    expect(rpc).toHaveBeenCalledWith('interior_update_factory', {
      p_id: id, p_name: 'Xưởng chính', p_code: 'FACTORY-MAIN', p_address: '', p_phone: '', p_contact: '',
    });
  });
});
