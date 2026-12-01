import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { interiorRbacRpcClient, isInteriorRbacRecord, validInteriorUuid } from '@/products/bella-interior/lib/rbac-api';
import {
  InteriorInstallationAnalyticsService,
  type ProjectAnalyticsDiaryRow,
  type ProjectAnalyticsPlanRow,
  type ProjectAnalyticsProjectRow,
  type ProjectAnalyticsRoomRow,
} from '@/products/bella-interior/services/interior-installation-analytics.service';
import type { TimelineRangeKey } from '@/products/bella-interior/domain/installation-overview.types';

export const dynamic = 'force-dynamic';

function mapRoomRow(raw: Record<string, unknown>): ProjectAnalyticsRoomRow {
  return {
    id: String(raw.id ?? ''),
    roomZoneId: raw.roomZoneId ? String(raw.roomZoneId) : null,
    roomZoneName: raw.roomZoneName ? String(raw.roomZoneName) : null,
    status: String(raw.status ?? 'pending'),
    installerTeamLeader: raw.installerTeamLeader ? String(raw.installerTeamLeader) : null,
    progressPercent: Number(raw.progressPercent ?? 0),
    targetInstallDate: raw.targetInstallDate ? String(raw.targetInstallDate) : null,
    completedDate: raw.completedDate ? String(raw.completedDate) : null,
  };
}

function mapPlanRow(raw: Record<string, unknown>): ProjectAnalyticsPlanRow {
  const rawRooms = Array.isArray(raw.rooms) ? raw.rooms.filter(isInteriorRbacRecord) : [];
  return {
    id: String(raw.id ?? ''),
    planNumber: String(raw.planNumber ?? ''),
    siteSupervisorName: raw.siteSupervisorName ? String(raw.siteSupervisorName) : null,
    scheduledStartDate: raw.scheduledStartDate ? String(raw.scheduledStartDate) : null,
    scheduledEndDate: raw.scheduledEndDate ? String(raw.scheduledEndDate) : null,
    overallProgressPercent: Number(raw.overallProgressPercent ?? 0),
    rooms: rawRooms.map(mapRoomRow),
  };
}

function mapDiaryRow(raw: Record<string, unknown>): ProjectAnalyticsDiaryRow {
  return {
    id: String(raw.id ?? ''),
    date: String(raw.date ?? ''),
    supervisorName: String(raw.supervisorName ?? 'Giám sát'),
    activitiesCompleted: Array.isArray(raw.activitiesCompleted)
      ? raw.activitiesCompleted.map((v) => String(v))
      : [],
    issuesEncountered: Array.isArray(raw.issuesEncountered)
      ? raw.issuesEncountered.map((v) => String(v))
      : [],
    photoUrls: Array.isArray(raw.photoUrls) ? raw.photoUrls.map((v) => String(v)) : undefined,
    legacyPhotoCount: typeof raw.legacyPhotoCount === 'number' ? raw.legacyPhotoCount : undefined,
    createdAt: raw.createdAt ? String(raw.createdAt) : null,
  };
}

export async function GET(request: Request): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;

  try {
    const { searchParams } = new URL(request.url);
    const rawProjectId = searchParams.get('projectId');
    const rawRange = searchParams.get('range');
    const range: TimelineRangeKey = rawRange === '14d' || rawRange === 'all' ? rawRange : '7d';
    if (rawProjectId && !validInteriorUuid(rawProjectId)) {
      return NextResponse.json({ success: false, error: 'PROJECT_ID_INVALID' }, {
        status: 400,
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    }
    const projectId = rawProjectId;

    const db = ctx.supabase as unknown as SupabaseClient;
    const { data: projectRows, error: projectError } = await db
      .from('interior_projects')
      .select('id, code, name, status, created_at, lead_architect_name')
      .eq('tenant_id', ctx.tenantId)
      .neq('status', 'cancelled')
      .order('created_at', { ascending: false });
    if (projectError) throw new Error('INTERIOR_PROJECT_LOOKUP_FAILED');

    const projects: ProjectAnalyticsProjectRow[] = Array.isArray(projectRows)
      ? projectRows.map((p) => ({
          id: String(p.id ?? ''),
          code: String(p.code ?? ''),
          name: String(p.name ?? ''),
          status: String(p.status ?? 'active'),
          createdAt: p.created_at ? String(p.created_at) : null,
          leadArchitectName: p.lead_architect_name ? String(p.lead_architect_name) : null,
        }))
      : [];

    const selectedProject = projectId
      ? projects.find((p) => p.id === projectId) ?? null
      : projects.length === 1 ? projects[0] : null;
    if (projectId && !selectedProject) {
      return NextResponse.json({ success: false, error: 'PROJECT_NOT_FOUND' }, {
        status: 404,
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    }
    const effectiveProjectId = selectedProject?.id;

    const rpc = interiorRbacRpcClient(ctx.supabase);
    const [plansRes, diariesRes] = await Promise.all([
      rpc.rpc('interior_list_installation_plans', { p_project_id: effectiveProjectId ?? null }),
      effectiveProjectId
        ? rpc.rpc('interior_list_site_diaries', { p_project_id: effectiveProjectId })
        : Promise.resolve({ data: [], error: null }),
    ]);

    const plans: ProjectAnalyticsPlanRow[] = !plansRes.error && Array.isArray(plansRes.data)
      ? plansRes.data.filter(isInteriorRbacRecord).map(mapPlanRow)
      : [];

    const diaries: ProjectAnalyticsDiaryRow[] = !diariesRes.error && Array.isArray(diariesRes.data)
      ? diariesRes.data.filter(isInteriorRbacRecord).map(mapDiaryRow)
      : [];

    const overview = InteriorInstallationAnalyticsService.buildProjectOverview({
      project: selectedProject,
      availableProjects: projects.map((p) => ({
        id: p.id,
        label: `${p.name} (${p.code})`,
        code: p.code,
      })),
      plans,
      diaries,
      range,
    });

    return NextResponse.json(
      {
        success: true,
        data: { overview },
      },
      {
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      }
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unknown installation overview error';
    return NextResponse.json(
      { success: false, error: 'INTERIOR_INSTALLATION_READ_FAILED', message: msg },
      { status: 500 }
    );
  }
}
