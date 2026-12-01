import { NextResponse } from 'next/server';
import { INTERIOR_PERMISSIONS, resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { resolveTenantProject } from '@/products/bella-interior/lib/project-resolver';
import { SupabaseInteriorRepository } from '@/products/bella-interior/repositories/supabase.repository';
import { InteriorAcceptanceService } from '@/products/bella-interior/services/interior-acceptance.service';
import { InteriorQCHandoverAnalyticsService } from '@/products/bella-interior/services/interior-qc-handover-analytics.service';
import type { CleanInspectionStatus } from '@/products/bella-interior/domain/qc-handover-overview.types';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;

  const url = new URL(request.url);
  const requestedProjectId = url.searchParams.get('projectId') || undefined;
  let effectiveProjectId: string | undefined;
  if (requestedProjectId) {
    const projectResult = await resolveTenantProject(ctx.supabase, ctx.tenantId, requestedProjectId);
    if (!projectResult.ok) {
      return NextResponse.json({ success: false, error: projectResult.error }, {
        status: projectResult.error === 'PROJECT_NOT_FOUND' ? 404 : 400,
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    }
    effectiveProjectId = projectResult.projectId;
  }

  try {
    let cleanInspectionStatus: CleanInspectionStatus = 'NO_FINAL_INSPECTION';
    if (effectiveProjectId) {
      const sessionRead = await ctx.authorization.authorize({
        permissionId: INTERIOR_PERMISSIONS.acceptanceSessionRead,
        tenantId: ctx.tenantId,
        projectId: effectiveProjectId,
      });
      const evidenceRead = await ctx.authorization.authorize({
        permissionId: INTERIOR_PERMISSIONS.acceptanceEvidenceRead,
        tenantId: ctx.tenantId,
        projectId: effectiveProjectId,
      });

      if (sessionRead.status === 'UNAVAILABLE' || evidenceRead.status === 'UNAVAILABLE') {
        cleanInspectionStatus = 'UNAVAILABLE';
      } else if (sessionRead.status !== 'ALLOW' || evidenceRead.status !== 'ALLOW') {
        cleanInspectionStatus = 'PERMISSION_REQUIRED';
      } else {
        try {
          const acceptanceService = new InteriorAcceptanceService(new SupabaseInteriorRepository(ctx.supabase));
          const sessions = await acceptanceService.listSessionsByProject(ctx.tenantId, effectiveProjectId);
          const latestFinalInspection = sessions
            .filter((session) => session.sessionType === 'FINAL_HANDOVER')
            .sort((left, right) => right.inspectionDate.localeCompare(left.inspectionDate)
              || right.createdAt.localeCompare(left.createdAt)
              || right.id.localeCompare(left.id))[0];

          if (!latestFinalInspection) {
            cleanInspectionStatus = 'NO_FINAL_INSPECTION';
          } else if (latestFinalInspection.inspectionResult !== 'ACCEPTED_WITHOUT_ISSUES') {
            cleanInspectionStatus = 'INSPECTION_NOT_CLEAN';
          } else if (latestFinalInspection.approvalStatus !== 'APPROVED') {
            cleanInspectionStatus = 'APPROVAL_REQUIRED';
          } else {
            const evidence = await acceptanceService.listEvidence(ctx.tenantId, latestFinalInspection.id);
            cleanInspectionStatus = evidence.some((item) => item.noteId == null
              && (item.evidenceCategory === 'OVERALL'
                || item.evidenceCategory === 'DETAIL'
                || item.evidenceCategory === 'COMPLETED_PRODUCT'))
              ? 'VERIFIED'
              : 'EVIDENCE_REQUIRED';
          }
        } catch {
          cleanInspectionStatus = 'UNAVAILABLE';
        }
      }
    }

    const overview = await InteriorQCHandoverAnalyticsService.getQCHandoverOverview(
      ctx.tenantId,
      effectiveProjectId,
      ctx.supabase,
      cleanInspectionStatus,
    );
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
    const msg = error instanceof Error ? error.message : 'Unknown QC/Handover overview error';
    return NextResponse.json(
      { success: false, error: 'INTERIOR_QC_HANDOVER_READ_FAILED', message: msg },
      { status: 500 }
    );
  }
}
