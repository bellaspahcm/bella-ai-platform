import { GET, POST } from './route';
import { NextRequest } from 'next/server';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';

jest.mock('@/products/bella-interior/lib/server-context', () => ({ resolveInteriorContext: jest.fn() }));
const mockRpc = jest.fn();
jest.mock('@/products/bella-interior/lib/rbac-api', () => ({
  ...jest.requireActual('@/products/bella-interior/lib/rbac-api'),
  interiorRbacRpcClient: () => ({ rpc: mockRpc }),
}));

const resolve = jest.mocked(resolveInteriorContext);
const PROJECT_ID = '00000000-0000-0000-0000-000000000001';
const CONTRACT_ID = '00000000-0000-0000-0000-000000000002';
const BOM_ID = '00000000-0000-0000-0000-000000000003';
const FACTORY_ID = '00000000-0000-0000-0000-000000000004';
const WAREHOUSE_ID = '00000000-0000-0000-0000-000000000005';

describe('Interior workshop payment gate API', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resolve.mockResolvedValue({ ok: true, tenantId: 'tenant-a', supabase: {} } as never);
  });

  it('reads only a fully scoped payment gate snapshot', async () => {
    mockRpc.mockResolvedValue({ data: { gateMet: false, qualifyingPaidAmount: 0 }, error: null });
    const request = new NextRequest(`https://bella.example/api/interior/production/payment-gate?projectId=${PROJECT_ID}&contractId=${CONTRACT_ID}&bomRevisionId=${BOM_ID}&factoryId=${FACTORY_ID}&warehouseId=${WAREHOUSE_ID}`);
    const response = await GET(request);
    expect(response.status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('interior_read_workshop_payment_gate', {
      p_project_id: PROJECT_ID, p_contract_id: CONTRACT_ID, p_bom_revision_id: BOM_ID,
      p_factory_id: FACTORY_ID, p_source_location_id: WAREHOUSE_ID,
    });
  });

  it('rejects a short exception reason before calling the database', async () => {
    const response = await POST(new Request('https://bella.example/api/interior/production/payment-gate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'request_exception', projectId: PROJECT_ID, contractId: CONTRACT_ID,
        bomRevisionId: BOM_ID, factoryId: FACTORY_ID, warehouseId: WAREHOUSE_ID, reason: 'need it' }),
    }) as never);
    expect(response.status).toBe(400);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('submits a reasoned exception through the scoped approval RPC', async () => {
    mockRpc.mockResolvedValue({ data: { id: CONTRACT_ID, status: 'pending' }, error: null });
    const response = await POST(new Request('https://bella.example/api/interior/production/payment-gate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'request_exception', projectId: PROJECT_ID, contractId: CONTRACT_ID,
        bomRevisionId: BOM_ID, factoryId: FACTORY_ID, warehouseId: WAREHOUSE_ID,
        reason: 'Khách hàng đã xác nhận lịch thanh toán bằng văn bản.' }),
    }) as never);
    expect(response.status).toBe(201);
    expect(mockRpc).toHaveBeenCalledWith('interior_request_workshop_payment_exception', {
      p_project_id: PROJECT_ID, p_contract_id: CONTRACT_ID, p_bom_revision_id: BOM_ID,
      p_factory_id: FACTORY_ID, p_source_location_id: WAREHOUSE_ID,
      p_reason: 'Khách hàng đã xác nhận lịch thanh toán bằng văn bản.',
    });
  });
});
