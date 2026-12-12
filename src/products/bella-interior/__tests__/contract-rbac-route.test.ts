import { GET as readContract } from '@/app/api/interior/contracts/route';
import { resolveInteriorContext } from '../lib/server-context';
import { interiorRbacRpcClient } from '../lib/rbac-api';
import { SupabaseInteriorRepository } from '../repositories/supabase.repository';

jest.mock('../lib/server-context', () => ({
  INTERIOR_PERMISSIONS: {
    boqRead: 'interior:boq:read',
    financeRead: 'interior:finance:read',
    contractCreate: 'interior:contract:create',
    contractWrite: 'interior:contract:write',
    paymentRecord: 'interior:payment:record',
    contractAmend: 'interior:contract:amend',
    productionRelease: 'interior:production_order:release',
  },
  resolveInteriorContext: jest.fn(),
}));
jest.mock('../lib/rbac-api', () => ({
  interiorRbacRpcClient: jest.fn(),
  isInteriorRbacRecord: (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value),
  validInteriorUuid: (value: unknown): value is string =>
    typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value),
}));

const resolveContextMock = jest.mocked(resolveInteriorContext);
const rpcClientFactoryMock = jest.mocked(interiorRbacRpcClient);
const authorizationAuthorizeMock = jest.fn(async ({ permissionId }: { permissionId: string }) => ({
  status: 'ALLOW',
  reason: 'AUTHORIZED',
}));
const projectId = '123e4567-e89b-42d3-a456-426614174000';
const contract = {
  id: '123e4567-e89b-42d3-a456-426614174001', tenantId: 'tenant-a', projectId,
  quotationId: '123e4567-e89b-42d3-a456-426614174002', quotationVersionNumber: 1, contractNumber: 'C-001',
  title: 'Interior fitout', status: 'signed', baselineContractValue: 100000,
  currentContractValue: 100000, signedDate: '2026-11-01T00:00:00.000Z',
  clientRepresentative: 'Client', contractorRepresentative: 'Owner',
  milestones: [{ id: 'milestone-1', tenantId: 'tenant-a', contractId: '123e4567-e89b-42d3-a456-426614174001',
    milestoneOrder: 1, name: 'Deposit', percentage: 30, amount: 30000,
    triggerCondition: 'On signature', status: 'paid', dueDate: null, paidAt: null }],
  addenda: [],
};

describe('Interior contract read RBAC route', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
    authorizationAuthorizeMock.mockImplementation(async () => ({ status: 'ALLOW', reason: 'AUTHORIZED' }));
    resolveContextMock.mockResolvedValue({
      ok: true, tenantId: 'tenant-a', actor: { id: 'auth-user-a' }, supabase: {},
      authorization: { authorize: authorizationAuthorizeMock },
    } as unknown as Awaited<ReturnType<typeof resolveInteriorContext>>);
  });

  it('returns financial overview only when the scoped RPC confirms finance access and reflects production release grant', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: {
      hasContract: true, financeAccess: true,
      project: { id: projectId, code: 'INT-001', name: 'Project 1' },
      contract,
    }, error: null });
    rpcClientFactoryMock.mockReturnValue({ rpc } as unknown as ReturnType<typeof interiorRbacRpcClient>);

    const response = await readContract(new Request(`https://bella.example/api/interior/contracts?projectId=${projectId}`));
    const body = await response.json() as { data: { overview: Record<string, unknown> } };

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('interior_read_contract_project', { p_project_id: projectId });
    expect(body.data.overview).toEqual(expect.objectContaining({ hasContract: true, financeAccess: true }));
    expect((body.data.overview['workflowCommands'] as Record<string, unknown>).releaseProductionAvailable).toBe(true);
    expect(((body.data.overview['workshopReleaseGating'] as Record<string, unknown>).isEligible)).toBe(false);
  });

  it('derives release readiness from the contract revision, locked BOQ, approved BOM, and persisted design assets', async () => {
    const boqId = '123e4567-e89b-42d3-a456-426614174010';
    const boqItemId = '123e4567-e89b-42d3-a456-426614174011';
    const designRevisionId = '123e4567-e89b-42d3-a456-426614174012';
    const boq = {
      id: boqId,
      projectId,
      versionNumber: 1,
      designRevisionId,
      status: 'locked_for_contract',
      snapshotSealedAt: '2026-11-01T00:00:00.000Z',
      totalInternalCost: 100,
      items: [{ id: boqItemId, itemName: 'Sofa da', quantity: 1 }],
    };
    const listDesign = jest.spyOn(SupabaseInteriorRepository.prototype, 'listDesignRevisionPortfolioSummaries')
      .mockResolvedValue([{
        projectId,
        canReadDesign: true,
        revisions: [{
          id: designRevisionId,
          projectId,
          versionNumber: 1,
          status: 'approved',
          isActiveRevision: true,
          assets: [
            { type: 'concept_3d', fileUrl: 'r2://design/render.png' },
            { type: 'technical_2d', fileUrl: 'r2://design/drawing.pdf' },
          ],
        }],
      }]);
    const getBoq = jest.spyOn(SupabaseInteriorRepository.prototype, 'getBOQ')
      .mockResolvedValue(boq as unknown as Awaited<ReturnType<SupabaseInteriorRepository['getBOQ']>>);
    const rpc = jest.fn(async (name: string) => {
      if (name === 'interior_list_manufacturing_bom_data') {
        return { data: { revisions: [{
          status: 'approved',
          boqId,
          boqItemId,
          designRevisionId,
          finishedGoodItemId: boqItemId,
          finishedGoodName: 'Sofa da',
          components: [{ materialId: 'material-1', unit: 'Bộ', quantityPerUnit: 1 }],
        }] }, error: null };
      }
      return { data: {
        hasContract: true,
        financeAccess: true,
        project: { id: projectId, code: 'INT-001', name: 'Project 1' },
        contract: {
          ...contract,
          boqId,
          boqVersionNumber: 1,
          designRevisionId,
          designVersionNumber: 1,
          milestones: [{ ...contract.milestones[0], status: 'pending', collectedAmount: 15_000 }],
        },
      }, error: null };
    });
    rpcClientFactoryMock.mockReturnValue({ rpc } as unknown as ReturnType<typeof interiorRbacRpcClient>);

    const response = await readContract(new Request(`https://bella.example/api/interior/contracts?projectId=${projectId}`));
    const body = await response.json() as { data: { overview: {
      workshopReleaseGating: { isEligible: boolean; criteria: Array<{ id: string; satisfied: boolean; evidence: string }> };
      kpis: { collectedAmount: { rawValue: number } };
      milestones: Array<{ collectedAmount: number; remainingAmount: number; status: string }>;
    } } };

    expect(response.status).toBe(200);
    expect(listDesign).toHaveBeenCalledWith('tenant-a', [projectId]);
    expect(getBoq).toHaveBeenCalledWith('tenant-a', boqId);
    expect(rpc).toHaveBeenCalledWith('interior_list_manufacturing_bom_data', { p_project_id: projectId });
    const criteria = body.data.overview.workshopReleaseGating.criteria;
    expect(body.data.overview.workshopReleaseGating.isEligible).toBe(false);
    expect(criteria.find((criterion) => criterion.id === 'crit-design-lock')?.satisfied).toBe(true);
    expect(criteria.find((criterion) => criterion.id === 'crit-bom-ready')?.satisfied).toBe(true);
    expect(criteria.find((criterion) => criterion.id === 'crit-no-open-dispute')?.satisfied).toBe(true);
    expect(criteria.find((criterion) => criterion.id === 'crit-deposit')?.satisfied).toBe(false);
    expect(body.data.overview.kpis.collectedAmount.rawValue).toBe(15_000);
    expect(body.data.overview.milestones[0]).toEqual(expect.objectContaining({
      collectedAmount: 15_000,
      remainingAmount: 15_000,
      status: 'partial',
    }));
  });

  it('returns only non-financial contract summary when the RPC masks finance fields', async () => {
    authorizationAuthorizeMock.mockImplementation(async ({ permissionId }) => ({
      status: permissionId === 'interior:finance:read' ? 'DENY' : 'ALLOW',
      reason: permissionId === 'interior:finance:read' ? 'NO_GRANT' : 'AUTHORIZED',
    }));
    const rpc = jest.fn().mockResolvedValue({ data: {
      hasContract: true, financeAccess: false,
      project: { id: projectId, code: 'INT-001', name: 'Project 1' },
      contract: { ...contract, baselineContractValue: undefined, currentContractValue: undefined, milestones: [], clientRepresentative: null },
    }, error: null });
    rpcClientFactoryMock.mockReturnValue({ rpc } as unknown as ReturnType<typeof interiorRbacRpcClient>);

    const response = await readContract(new Request(`https://bella.example/api/interior/contracts?projectId=${projectId}`));
    const body = await response.json() as { data: { overview: Record<string, unknown> } };

    expect(response.status).toBe(200);
    expect(body.data.overview).toEqual(expect.objectContaining({
      hasContract: true,
      financeAccess: false,
      contractSummary: expect.objectContaining({ contractNumber: 'C-001', clientRepresentative: null }),
    }));
    expect(body.data.overview).not.toHaveProperty('kpis');
    expect((body.data.overview['workflowCommands'] as Record<string, unknown>).createQuotationAvailable).toBe(false);
  });

  it('supports unsigned contracts with no finance fields and keeps the UI release gate closed', async () => {
    authorizationAuthorizeMock.mockImplementation(async ({ permissionId }: { permissionId: string }) => ({
      status: permissionId === 'interior:production_order:release' ? 'DENY' : 'ALLOW',
      reason: permissionId === 'interior:production_order:release' ? 'NO_GRANT' : 'AUTHORIZED',
    }));
    const rpc = jest.fn().mockResolvedValue({ data: {
      hasContract: true, financeAccess: true,
      project: { id: projectId, code: 'INT-001', name: 'Project 1' },
      contract: {
        ...contract, status: 'draft', signedDate: null,
        baselineContractValue: '0', currentContractValue: '0', milestones: [],
      },
    }, error: null });
    rpcClientFactoryMock.mockReturnValue({ rpc } as unknown as ReturnType<typeof interiorRbacRpcClient>);

    const response = await readContract(new Request(`https://bella.example/api/interior/contracts?projectId=${projectId}`));
    const body = await response.json() as { data: { overview: Record<string, unknown> } };

    expect(response.status).toBe(200);
    expect(body.data.overview).toEqual(expect.objectContaining({ hasContract: true, financeAccess: true }));
    expect((body.data.overview['workflowCommands'] as Record<string, unknown>).releaseProductionAvailable).toBe(false);
    expect((body.data.overview['detailedTabs'] as { info: { signedDateFormatted: string } }).info.signedDateFormatted).toBe('Chưa ký');
  });

  it('rejects missing financial values instead of coercing null to zero', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: {
      hasContract: true, financeAccess: true,
      project: { id: projectId, code: 'INT-001', name: 'Project 1' },
      contract: { ...contract, baselineContractValue: null },
    }, error: null });
    rpcClientFactoryMock.mockReturnValue({ rpc } as unknown as ReturnType<typeof interiorRbacRpcClient>);

    const response = await readContract(new Request(`https://bella.example/api/interior/contracts?projectId=${projectId}`));

    expect(response.status).toBe(503);
  });

  it('handles legacy contracts where quotationVersionNumber is NULL by falling back to version 1', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: {
      hasContract: true, financeAccess: true,
      project: { id: projectId, code: 'INT-001', name: 'Project 1' },
      contract: { ...contract, quotationVersionNumber: null },
    }, error: null });
    rpcClientFactoryMock.mockReturnValue({ rpc } as unknown as ReturnType<typeof interiorRbacRpcClient>);

    const response = await readContract(new Request(`https://bella.example/api/interior/contracts?projectId=${projectId}`));
    const body = await response.json() as { data: { overview: Record<string, unknown> } };

    expect(response.status).toBe(200);
    const commercialWorkflow = body.data.overview['commercialWorkflow'] as { quotationVersionNumber: number };
    expect(commercialWorkflow.quotationVersionNumber).toBe(1);
  });

  it('preserves explicit quotationVersionNumber when already present (> 1)', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: {
      hasContract: true, financeAccess: true,
      project: { id: projectId, code: 'INT-001', name: 'Project 1' },
      contract: { ...contract, quotationVersionNumber: 3 },
    }, error: null });
    rpcClientFactoryMock.mockReturnValue({ rpc } as unknown as ReturnType<typeof interiorRbacRpcClient>);

    const response = await readContract(new Request(`https://bella.example/api/interior/contracts?projectId=${projectId}`));
    const body = await response.json() as { data: { overview: Record<string, unknown> } };

    expect(response.status).toBe(200);
    const commercialWorkflow = body.data.overview['commercialWorkflow'] as { quotationVersionNumber: number };
    expect(commercialWorkflow.quotationVersionNumber).toBe(3);
  });
});
