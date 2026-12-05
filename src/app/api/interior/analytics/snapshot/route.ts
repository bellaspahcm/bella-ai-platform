import { NextRequest, NextResponse } from 'next/server';
import { INTERIOR_PERMISSIONS, resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { resolveTenantProject } from '@/products/bella-interior/lib/project-resolver';
import { SupabaseInteriorRepository } from '@/products/bella-interior/repositories/supabase.repository';
import { InteriorProjectProgressAggregatorService } from '@/products/bella-interior/services/interior-project-progress-aggregator.service';

export const dynamic = 'force-dynamic';
const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization' };

/**
 * Intermediate Analytical & Progress Snapshot API
 * GET /api/interior/analytics/snapshot?projectId=<optional>
 *
 * Shared canonical endpoint consumed by dashboard modules and AI Copilot
 * to read verified project progress, stage milestones, risk indicators, and
 * scoped financials without duplicating business logic or falling back to fake data.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;

  const projectParam = request.nextUrl.searchParams.get('projectId') || request.nextUrl.searchParams.get('project_id');
  let scopedProjectId: string | undefined;

  if (projectParam) {
    const resolved = await resolveTenantProject(ctx.supabase, ctx.tenantId, projectParam);
    if (!resolved.ok) {
      return NextResponse.json(
        { success: false, error: resolved.error, message: resolved.message },
        { status: resolved.error === 'AMBIGUOUS_PROJECT_SELECTION' ? 400 : 404, headers: PRIVATE_HEADERS },
      );
    }
    scopedProjectId = resolved.projectId;
  }

  const financeDecision = await ctx.authorization.authorize({
    permissionId: INTERIOR_PERMISSIONS.financeRead,
    tenantId: ctx.tenantId,
    ...(scopedProjectId ? { projectId: scopedProjectId } : {}),
  });
  const includeFinancials = financeDecision.status === 'ALLOW';

  try {
    const repo = new SupabaseInteriorRepository(ctx.supabase);
    const snapshot = await InteriorProjectProgressAggregatorService.buildTenantSnapshot(
      ctx.tenantId,
      repo,
      {
        ...(scopedProjectId ? { projectId: scopedProjectId } : {}),
        includeFinancials,
      },
    );

    return NextResponse.json(
      {
        success: true,
        data: {
          snapshot,
          financeAccess: includeFinancials,
        },
      },
      { headers: PRIVATE_HEADERS },
    );
  } catch {
    return NextResponse.json(
      { success: false, error: 'INTERIOR_ANALYTICS_SNAPSHOT_FAILED' },
      { status: 503, headers: PRIVATE_HEADERS },
    );
  }
}
