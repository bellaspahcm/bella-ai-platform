import { NextResponse } from 'next/server';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import {
  interiorMutationRow,
  interiorRbacRpcClient,
  isInteriorRbacRecord,
  validInteriorUuid,
} from '@/products/bella-interior/lib/rbac-api';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store, max-age=0' };

const VALID_ROOM_STATUSES = new Set([
  'not_delivered',
  'pending',
  'installing',
  'in_progress',
  'punch_listed',
  'completed',
]);

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

export async function GET(request: Request): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;

  const projectId = new URL(request.url).searchParams.get('projectId');
  if (projectId !== null && !validInteriorUuid(projectId)) {
    return NextResponse.json({ success: false, error: 'projectId must be a valid UUID' }, { status: 400, headers: noStore });
  }

  const { data, error } = await interiorRbacRpcClient(ctx.supabase).rpc('interior_list_installation_plans', {
    p_project_id: projectId,
  });
  if (error) {
    const denied = error.message?.includes('AuthorizationViolation') === true;
    return NextResponse.json(
      { success: false, error: denied ? 'INTERIOR_PERMISSION_DENIED' : 'INTERIOR_INSTALLATION_PLANS_LOOKUP_FAILED' },
      { status: denied ? 403 : 503, headers: noStore },
    );
  }
  if (!Array.isArray(data)) {
    return NextResponse.json({ success: false, error: 'INTERIOR_INSTALLATION_PLANS_LOOKUP_FAILED' }, { status: 503, headers: noStore });
  }
  return NextResponse.json({ success: true, data: { plans: data, total: data.length } }, { status: 200, headers: noStore });
}

export async function POST(request: Request): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON body' }, { status: 400, headers: noStore });
  }
  if (!isInteriorRbacRecord(body)) {
    return NextResponse.json({ success: false, error: 'Request body must be an object' }, { status: 400, headers: noStore });
  }

  const projectId = body.projectId;
  const planNumber = typeof body.planNumber === 'string' ? body.planNumber.trim() : '';
  const siteSupervisorName = typeof body.siteSupervisorName === 'string' ? body.siteSupervisorName.trim() : '';
  const scheduledStartDate = body.scheduledStartDate;
  const scheduledEndDate = body.scheduledEndDate;
  const rawRooms = body.rooms;

  if (
    !validInteriorUuid(projectId) ||
    !planNumber || planNumber.length > 80 ||
    !siteSupervisorName || siteSupervisorName.length > 160 ||
    !isIsoDate(scheduledStartDate) ||
    !isIsoDate(scheduledEndDate) ||
    scheduledEndDate < scheduledStartDate ||
    !Array.isArray(rawRooms) || rawRooms.length < 1 || rawRooms.length > 100
  ) {
    return NextResponse.json({ success: false, error: 'INTERIOR_INSTALLATION_PLAN_INPUT_INVALID' }, { status: 400, headers: noStore });
  }

  const rooms: Array<Record<string, unknown>> = [];
  for (const raw of rawRooms) {
    if (!isInteriorRbacRecord(raw)) {
      return NextResponse.json({ success: false, error: 'INTERIOR_INSTALLATION_ROOM_INVALID' }, { status: 400, headers: noStore });
    }
    const roomZoneName = typeof raw.roomZoneName === 'string' ? raw.roomZoneName.trim() : '';
    const installerTeamLeader = typeof raw.installerTeamLeader === 'string' ? raw.installerTeamLeader.trim() : '';
    const targetInstallDate = raw.targetInstallDate;
    const roomZoneId = raw.roomZoneId;
    if (
      !roomZoneName || roomZoneName.length > 160 ||
      !installerTeamLeader || installerTeamLeader.length > 160 ||
      !isIsoDate(targetInstallDate) ||
      (roomZoneId !== undefined && roomZoneId !== null && roomZoneId !== '' && !validInteriorUuid(roomZoneId))
    ) {
      return NextResponse.json({ success: false, error: 'INTERIOR_INSTALLATION_ROOM_INVALID' }, { status: 400, headers: noStore });
    }
    rooms.push({
      roomZoneId: typeof roomZoneId === 'string' && roomZoneId ? roomZoneId : null,
      roomZoneName,
      installerTeamLeader,
      targetInstallDate,
    });
  }

  const { data, error } = await interiorRbacRpcClient(ctx.supabase).rpc('interior_create_installation_plan', {
    p_project_id: projectId,
    p_plan_number: planNumber,
    p_site_supervisor_name: siteSupervisorName,
    p_scheduled_start_date: scheduledStartDate,
    p_scheduled_end_date: scheduledEndDate,
    p_rooms: rooms,
  });
  if (error) {
    if (error.code === '23505') {
      return NextResponse.json({ success: false, error: 'INTERIOR_INSTALLATION_PLAN_NUMBER_DUPLICATE' }, { status: 409, headers: noStore });
    }
    if (error.message?.includes('INVALID_INSTALLATION_ROOM_ITEM') || error.message?.includes('INSTALLATION_ROOM_ZONE_NOT_FOUND')) {
      return NextResponse.json({ success: false, error: 'INTERIOR_INSTALLATION_ROOM_INVALID' }, { status: 422, headers: noStore });
    }
    return NextResponse.json({ success: false, error: 'INTERIOR_INSTALLATION_PLAN_CREATE_FAILED' }, { status: 503, headers: noStore });
  }

  const outcome = interiorMutationRow(data);
  if (!outcome || outcome.status !== 'COMMITTED' || !isInteriorRbacRecord(outcome.plan)) {
    const reason = outcome?.reason;
    const status = reason === 'PROJECT_NOT_FOUND' ? 404
      : reason === 'INVALID_INSTALLATION_PLAN_INPUT' ? 422
      : 403;
    return NextResponse.json(
      { success: false, error: 'INTERIOR_INSTALLATION_PLAN_CREATE_DENIED', reason },
      { status, headers: noStore },
    );
  }

  return NextResponse.json({ success: true, data: outcome.plan }, { status: 201, headers: noStore });
}

export async function PATCH(request: Request): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON body' }, { status: 400, headers: noStore });
  }
  if (!isInteriorRbacRecord(body)) {
    return NextResponse.json({ success: false, error: 'Request body must be an object' }, { status: 400, headers: noStore });
  }

  const roomId = body.roomId;
  const projectId = body.projectId;
  const status = body.status;
  const progressPercent = body.progressPercent;
  const installerTeamLeader = body.installerTeamLeader;
  const targetInstallDate = body.targetInstallDate;

  if (
    !validInteriorUuid(roomId) ||
    !validInteriorUuid(projectId) ||
    typeof status !== 'string' || !VALID_ROOM_STATUSES.has(status) ||
    typeof progressPercent !== 'number' || !Number.isInteger(progressPercent) || progressPercent < 0 || progressPercent > 100 ||
    (installerTeamLeader !== undefined && installerTeamLeader !== null
      && (typeof installerTeamLeader !== 'string' || installerTeamLeader.trim().length === 0 || installerTeamLeader.trim().length > 160)) ||
    (targetInstallDate !== undefined && targetInstallDate !== null && !isIsoDate(targetInstallDate))
  ) {
    return NextResponse.json({ success: false, error: 'INTERIOR_ROOM_INSTALLATION_INPUT_INVALID' }, { status: 400, headers: noStore });
  }

  const { data, error } = await interiorRbacRpcClient(ctx.supabase).rpc('interior_update_room_installation', {
    p_room_id: roomId,
    p_status: status,
    p_progress_percent: progressPercent,
    p_installer_team_leader: typeof installerTeamLeader === 'string' ? installerTeamLeader.trim() : null,
    p_target_install_date: targetInstallDate ?? null,
  });
  if (error) {
    return NextResponse.json({ success: false, error: 'INTERIOR_ROOM_INSTALLATION_UPDATE_FAILED' }, { status: 503, headers: noStore });
  }

  const outcome = interiorMutationRow(data);
  if (!outcome || outcome.status !== 'COMMITTED' || !isInteriorRbacRecord(outcome.room)) {
    const reason = outcome?.reason;
    const code = reason === 'ROOM_INSTALLATION_NOT_FOUND' ? 404
      : reason === 'INVALID_ROOM_INSTALLATION_INPUT' ? 422
      : 403;
    return NextResponse.json(
      { success: false, error: 'INTERIOR_ROOM_INSTALLATION_UPDATE_DENIED', reason },
      { status: code, headers: noStore },
    );
  }

  return NextResponse.json({ success: true, data: outcome.room }, { status: 200, headers: noStore });
}
