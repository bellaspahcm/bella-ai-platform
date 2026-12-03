import { GET, POST } from './route';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { resolveTenantProject } from '@/products/bella-interior/lib/project-resolver';
import { interiorRbacRpcClient } from '@/products/bella-interior/lib/rbac-api';

jest.mock('@/products/bella-interior/lib/server-context', () => ({
  resolveInteriorContext: jest.fn(),
}));
jest.mock('@/products/bella-interior/lib/project-resolver', () => ({
  resolveTenantProject: jest.fn(),
}));
jest.mock('@/products/bella-interior/lib/rbac-api', () => ({
  interiorJsonBody: async (request: Request) => {
    try {
      const body: unknown = await request.json();
      return typeof body === 'object' && body !== null && !Array.isArray(body) ? body : null;
    } catch {
      return null;
    }
  },
  interiorRbacRpcClient: jest.fn(),
  isInteriorRbacRecord: (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value),
  validInteriorUuid: (value: unknown) => typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value),
}));

const resolve = jest.mocked(resolveInteriorContext);
const project = jest.mocked(resolveTenantProject);
const rpcClient = jest.mocked(interiorRbacRpcClient);

const ids = {
  project: '123e4567-e89b-42d3-a456-426614174000',
  boq: '123e4567-e89b-42d3-a456-426614174001',
  boqItem: '123e4567-e89b-42d3-a456-426614174002',
  finishedGood: '123e4567-e89b-42d3-a456-426614174003',
  factory: '123e4567-e89b-42d3-a456-426614174004',
  material: '123e4567-e89b-42d3-a456-426614174005',
  revision: '123e4567-e89b-42d3-a456-426614174006',
};

function setup(rpc: jest.Mock) {
  const supabase = {};
  resolve.mockResolvedValue({ ok: true, tenantId: 'tenant-a', supabase } as never);
  project.mockResolvedValue({ ok: true, projectId: ids.project });
  rpcClient.mockReturnValue({ rpc } as never);
}

describe('Interior BOM API', () => {
  beforeEach(() => jest.clearAllMocks());

  it('reads project-scoped BOM data through the authorized RPC', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: { boqs: [], revisions: [] }, error: null });
    setup(rpc);
    const response = await GET(new Request(`https://bella.example/api/interior/bom?projectId=${ids.project}`));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: { boqs: [], revisions: [] } });
    expect(rpc).toHaveBeenCalledWith('interior_list_manufacturing_bom_data', { p_project_id: ids.project });
  });

  it('validates every source ID and component before calling create RPC', async () => {
    const rpc = jest.fn();
    setup(rpc);
    const response = await POST(new Request('https://bella.example/api/interior/bom', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create', projectId: ids.project, boqId: ids.boq, boqItemId: ids.boqItem,
        finishedGoodItemId: ids.finishedGood, factoryId: ids.factory, idempotencyKey: 'key-1',
        components: [{ materialId: ids.material, unit: 'EA', quantityPerUnit: Number.NaN }],
      }),
    }));
    expect(response.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('persists valid BOM input through the atomic project and material scoped RPC', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: { status: 'COMMITTED', bomRevisionId: ids.revision }, error: null });
    setup(rpc);
    const request = new Request('https://bella.example/api/interior/bom', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create', projectId: ids.project, boqId: ids.boq, boqItemId: ids.boqItem,
        finishedGoodItemId: ids.finishedGood, factoryId: ids.factory, idempotencyKey: 'key-1',
        components: [{ materialId: ids.material, unit: 'EA', quantityPerUnit: 1.25, scrapAllowancePercent: 2 }],
      }),
    });
    resolve.mockImplementation(async (contextRequest) => {
      expect(contextRequest.bodyUsed).toBe(false);
      return { ok: true, tenantId: 'tenant-a', supabase: {} } as never;
    });
    const response = await POST(request);
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('manufacturing_create_interior_bom_revision', {
      p_project_id: ids.project,
      p_boq_id: ids.boq,
      p_boq_item_id: ids.boqItem,
      p_finished_good_item_id: ids.finishedGood,
      p_factory_org_unit_id: ids.factory,
      p_components: [{ materialId: ids.material, unit: 'EA', quantityPerUnit: 1.25, scrapAllowancePercent: 2 }],
      p_idempotency_key: 'key-1',
    });
  });

  it('routes approval through a separate approved-revision command', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: { status: 'COMMITTED', bomRevisionId: ids.revision }, error: null });
    setup(rpc);
    const response = await POST(new Request('https://bella.example/api/interior/bom', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'approve', projectId: ids.project, bomRevisionId: ids.revision, idempotencyKey: 'approve-1' }),
    }));
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('manufacturing_approve_interior_bom_revision', {
      p_project_id: ids.project,
      p_bom_revision_id: ids.revision,
      p_idempotency_key: 'approve-1',
    });
  });

  it('does not report success when persistence is denied by the database', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: null, error: { code: '42501', message: 'INTERIOR_BOM_CREATE_DENIED' } });
    setup(rpc);
    const response = await POST(new Request('https://bella.example/api/interior/bom', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create', projectId: ids.project, boqId: ids.boq, boqItemId: ids.boqItem,
        finishedGoodItemId: ids.finishedGood, factoryId: ids.factory, idempotencyKey: 'key-1',
        components: [{ materialId: ids.material, unit: 'EA', quantityPerUnit: 1 }],
      }),
    }));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ success: false, error: 'INTERIOR_BOM_PERMISSION_DENIED' });
  });
});
