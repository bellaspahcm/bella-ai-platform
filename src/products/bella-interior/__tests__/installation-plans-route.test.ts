import {
  GET as listInstallationPlans,
  POST as createInstallationPlan,
  PATCH as updateRoomInstallation,
} from '@/app/api/interior/installation/plans/route';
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
const projectId = '123e4567-e89b-42d3-a456-426614174000';
const roomId = '123e4567-e89b-42d3-a456-426614174011';

describe('Interior installation plans RBAC route', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resolveContextMock.mockResolvedValue({
      ok: true,
      tenantId: 'tenant-a',
      actor: { id: 'auth-user-a', full_name: 'Site Manager' },
      supabase: {},
    } as unknown as Awaited<ReturnType<typeof resolveInteriorContext>>);
  });

  it('lists installation plans through the scoped RPC', async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: [{ id: 'plan-1', projectId, planNumber: 'INST-001', rooms: [] }],
      error: null,
    });
    rpcClientFactoryMock.mockReturnValue({ rpc } as unknown as ReturnType<typeof interiorRbacRpcClient>);

    const response = await listInstallationPlans(new Request(`https://bella.example/api/interior/installation/plans?projectId=${projectId}`));
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('interior_list_installation_plans', { p_project_id: projectId });
  });

  it('creates an installation plan through the scoped RPC and rejects inverted dates', async () => {
    const badDateRes = await createInstallationPlan(new Request('https://bella.example/api/interior/installation/plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId,
        planNumber: 'INST-001',
        siteSupervisorName: 'Nguyen Van A',
        scheduledStartDate: '2026-12-10',
        scheduledEndDate: '2026-12-05',
        rooms: [{ roomZoneName: 'Living Room', installerTeamLeader: 'Team 1', targetInstallDate: '2026-12-08' }],
      }),
    }));
    expect(badDateRes.status).toBe(400);

    const rpc = jest.fn().mockResolvedValue({
      data: [{
        status: 'COMMITTED',
        reason: 'INSTALLATION_PLAN_CREATED',
        plan: { id: 'plan-1', projectId, planNumber: 'INST-001', rooms: [{ id: roomId }] },
      }],
      error: null,
    });
    rpcClientFactoryMock.mockReturnValue({ rpc } as unknown as ReturnType<typeof interiorRbacRpcClient>);

    const okRes = await createInstallationPlan(new Request('https://bella.example/api/interior/installation/plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId,
        planNumber: 'INST-001',
        siteSupervisorName: 'Nguyen Van A',
        scheduledStartDate: '2026-12-05',
        scheduledEndDate: '2026-12-15',
        rooms: [{ roomZoneName: 'Living Room', installerTeamLeader: 'Team 1', targetInstallDate: '2026-12-12' }],
      }),
    }));
    expect(okRes.status).toBe(201);
    expect(rpc).toHaveBeenCalledWith('interior_create_installation_plan', {
      p_project_id: projectId,
      p_plan_number: 'INST-001',
      p_site_supervisor_name: 'Nguyen Van A',
      p_scheduled_start_date: '2026-12-05',
      p_scheduled_end_date: '2026-12-15',
      p_rooms: [{
        roomZoneId: null,
        roomZoneName: 'Living Room',
        installerTeamLeader: 'Team 1',
        targetInstallDate: '2026-12-12',
      }],
    });
  });

  it('updates room installation progress and rejects invalid progress bounds', async () => {
    const badRes = await updateRoomInstallation(new Request('https://bella.example/api/interior/installation/plans', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId,
        roomId,
        status: 'installing',
        progressPercent: 150,
      }),
    }));
    expect(badRes.status).toBe(400);

    const rpc = jest.fn().mockResolvedValue({
      data: [{
        status: 'COMMITTED',
        reason: 'ROOM_INSTALLATION_UPDATED',
        room: { id: roomId, projectId, status: 'completed', progressPercent: 100, overallProgressPercent: 100 },
      }],
      error: null,
    });
    rpcClientFactoryMock.mockReturnValue({ rpc } as unknown as ReturnType<typeof interiorRbacRpcClient>);

    const okRes = await updateRoomInstallation(new Request('https://bella.example/api/interior/installation/plans', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId,
        roomId,
        status: 'completed',
        progressPercent: 100,
        installerTeamLeader: 'Team 1',
      }),
    }));
    expect(okRes.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('interior_update_room_installation', {
      p_room_id: roomId,
      p_status: 'completed',
      p_progress_percent: 100,
      p_installer_team_leader: 'Team 1',
      p_target_install_date: null,
    });
  });
});
