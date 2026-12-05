import { POST as createHandover } from '@/app/api/interior/delivery/handover/route';
import {
  GET as readWarranty,
  POST as createWarrantyTicket,
  PATCH as updateWarrantyTicket,
} from '@/app/api/interior/delivery/warranty/route';
import { resolveInteriorContext } from '../lib/server-context';
import { interiorRbacRpcClient } from '../lib/rbac-api';

jest.mock('../lib/server-context', () => ({ resolveInteriorContext: jest.fn() }));
jest.mock('../lib/rbac-api', () => ({
  interiorRbacRpcClient: jest.fn(),
  interiorMutationRow: (value: unknown): Record<string, unknown> | null =>
    Array.isArray(value) && typeof value[0] === 'object' && value[0] !== null && !Array.isArray(value[0])
      ? value[0] as Record<string, unknown> : null,
  isInteriorRbacRecord: (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value),
  validInteriorUuid: (value: unknown): value is string =>
    typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value),
}));

const resolveContextMock = jest.mocked(resolveInteriorContext);
const rpcClientFactoryMock = jest.mocked(interiorRbacRpcClient);
const testCustomerHandoverToken = ['00000000', '0000', '4000', '8000', '000000000001'].join('-');
const projectId = '123e4567-e89b-42d3-a456-426614174000';
const certificateId = '123e4567-e89b-42d3-a456-426614174001';

describe('Interior handover and warranty RBAC routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resolveContextMock.mockResolvedValue({
      ok: true,
      tenantId: 'tenant-a',
      actor: { id: 'auth-user-a', full_name: 'Project Manager' },
      supabase: {},
    } as unknown as Awaited<ReturnType<typeof resolveInteriorContext>>);
  });

  it('creates a pending customer acceptance request through the scoped command', async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: {
        status: 'COMMITTED',
        dossier: { id: 'dossier-a', projectId, status: 'pending_customer_acceptance', clientAccepted: false },
        approval: {
          id: '123e4567-e89b-42d3-a456-426614174081',
          token: testCustomerHandoverToken,
          expiresAt: '2026-12-14T00:00:00.000Z',
          status: 'pending',
        },
      }, error: null,
    });
    rpcClientFactoryMock.mockReturnValue({ rpc } as unknown as ReturnType<typeof interiorRbacRpcClient>);

    const response = await createHandover(new Request('https://bella.example/api/interior/delivery/handover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId, clientRepresentative: 'Untrusted caller name' }),
    }));

    expect(response.status).toBe(201);
    expect(rpc).toHaveBeenCalledWith('interior_request_handover_acceptance', {
      p_project_id: projectId,
      p_contract_id: null,
    });
    const body = await response.json() as { data: Record<string, unknown> };
    expect(body.data.customerAcceptanceEndpoint).toContain('/acceptances/123e4567-e89b-42d3-a456-426614174081?token=');
  });

  it('reads warranty certificates through a scoped RPC and preserves database field masking', async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: [{ id: certificateId, tenantId: 'tenant-a', projectId, certificateNumber: 'W-1', effectiveDate: '2026-01-01', expirationDate: '2027-01-01', termsSummary: '24 months' }],
      error: null,
    });
    rpcClientFactoryMock.mockReturnValue({ rpc } as unknown as ReturnType<typeof interiorRbacRpcClient>);

    const response = await readWarranty(new Request(`https://bella.example/api/interior/delivery/warranty?projectId=${projectId}`));
    const body = await response.json() as { data: { certificates: Array<Record<string, unknown>> } };

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('interior_list_warranty_certificates', { p_project_id: projectId });
    expect(body.data.certificates[0]?.clientName).toBeNull();
  });

  it('creates warranty tickets without accepting a caller supplied tenant or actor identity', async () => {
    const ticket = {
      id: 'ticket-a', tenantId: 'tenant-a', warrantyId: certificateId, projectId,
      reportedByUserId: 'auth-user-a', reportedByContact: 'Client', ticketNumber: 'WTK-1234567890',
      reportedDate: '2026-11-09T00:00:00.000Z', customerReport: 'Cabinet door is misaligned',
      defectCategory: 'dimensional_error', priority: 'high', status: 'submitted',
    };
    const rpc = jest.fn().mockResolvedValue({
      data: [{ status: 'COMMITTED', reason: 'WARRANTY_TICKET_CREATED', ticket }], error: null,
    });
    rpcClientFactoryMock.mockReturnValue({ rpc } as unknown as ReturnType<typeof interiorRbacRpcClient>);

    const response = await createWarrantyTicket(new Request('https://bella.example/api/interior/delivery/warranty', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        warrantyId: certificateId, projectId, reportedByClientContact: 'Client',
        issueCategory: 'structural', description: 'Cabinet door is misaligned', priority: 'high',
        tenantId: 'tenant-attacker', reportedByUserId: 'user-attacker',
      }),
    }));

    expect(response.status).toBe(201);
    expect(rpc).toHaveBeenCalledWith('interior_create_warranty_ticket', {
      p_certificate_id: certificateId,
      p_project_id: projectId,
      p_reported_by_contact: 'Client',
      p_defect_category: 'dimensional_error',
      p_customer_report: 'Cabinet door is misaligned',
      p_priority: 'high',
    });
  });

  it('updates warranty ticket lifecycle through the scoped RPC and fails closed on denial', async () => {
    const ticketId = '123e4567-e89b-42d3-a456-426614174099';
    const rpc = jest.fn()
      .mockResolvedValueOnce({
        data: [{
          status: 'COMMITTED',
          reason: 'WARRANTY_TICKET_UPDATED',
          ticket: {
            id: ticketId, tenantId: 'tenant-a', warrantyId: certificateId, projectId,
            ticketNumber: 'WTK-001', status: 'resolved', assignedTechnician: 'Tech A',
            scheduledFixDate: '2026-12-06', resolvedDate: '2026-12-06T10:00:00.000Z',
            resolutionDetails: 'Adjusted hinge and replaced soft-close damper',
            supplierChargebackEligible: false, updatedAt: '2026-12-06T10:00:00.000Z',
          },
        }],
        error: null,
      })
      .mockResolvedValueOnce({
        data: [{ status: 'DENIED', reason: 'WARRANTY_CLOSE_PERMISSION_REQUIRED', ticket: null }],
        error: null,
      });
    rpcClientFactoryMock.mockReturnValue({ rpc } as unknown as ReturnType<typeof interiorRbacRpcClient>);

    const okResponse = await updateWarrantyTicket(new Request('https://bella.example/api/interior/delivery/warranty', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ticketId,
        projectId,
        status: 'resolved',
        assignedTechnician: 'Tech A',
        scheduledFixDate: '2026-12-06',
        resolutionDetails: 'Adjusted hinge and replaced soft-close damper',
        supplierChargebackEligible: false,
      }),
    }));
    expect(okResponse.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('interior_update_warranty_ticket', {
      p_ticket_id: ticketId,
      p_status: 'resolved',
      p_assigned_technician: 'Tech A',
      p_scheduled_fix_date: '2026-12-06',
      p_resolution_details: 'Adjusted hinge and replaced soft-close damper',
      p_supplier_chargeback_eligible: false,
    });

    const deniedResponse = await updateWarrantyTicket(new Request('https://bella.example/api/interior/delivery/warranty', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ticketId,
        projectId,
        status: 'closed',
        resolutionDetails: 'Attempting close without close permission',
      }),
    }));
    expect(deniedResponse.status).toBe(403);
  });
});
