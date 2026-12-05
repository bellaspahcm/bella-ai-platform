/**
 * Bella Interior AI executive agent.
 *
 * Consumes the canonical, action-authorized intermediate analytics snapshot
 * (InteriorProjectProgressAggregatorService) rather than hard-coded baselines.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.types';
import { SupabasePlatformActionAuthorization } from '@/platform/authorization';
import { SupabaseInteriorRepository } from '@/products/bella-interior/repositories/supabase.repository';
import { InteriorProjectProgressAggregatorService } from '@/products/bella-interior/services/interior-project-progress-aggregator.service';
import type { SubAgentResponse } from '../types';

export async function runInteriorAgent(
  supabase: SupabaseClient<Database>,
  tenantId: string,
  activeDate: Date,
  requestedSubRole?: string,
): Promise<SubAgentResponse> {
  const authorization = new SupabasePlatformActionAuthorization(supabase);
  const [reportsDecision, financeDecision] = await Promise.all([
    authorization.authorize({ permissionId: 'interior:reports:read', tenantId }),
    authorization.authorize({ permissionId: 'interior:finance:read', tenantId }),
  ]);

  if (reportsDecision.status !== 'ALLOW') {
    throw new Error('INTERIOR_AI_DATA_SOURCE_UNAVAILABLE');
  }

  const includeFinancials = financeDecision.status === 'ALLOW';
  const repo = new SupabaseInteriorRepository(supabase);
  const snapshot = await InteriorProjectProgressAggregatorService.buildTenantSnapshot(
    tenantId,
    repo,
    { includeFinancials },
  );

  const anomalies: Array<{
    severity: 'critical' | 'warning';
    projectCode: string;
    projectName: string;
    message: string;
  }> = [];

  for (const project of snapshot.projects) {
    if (project.projectStatus === 'delayed') {
      anomalies.push({
        severity: 'critical',
        projectCode: project.code,
        projectName: project.name,
        message: `Dự án ${project.name} (${project.code}) đang ở trạng thái chậm tiến độ (${project.stageLabel}, ${project.progressPercent ?? 0}%).`,
      });
    }
    if (project.evidenceCounts.criticalPunchList > 0) {
      anomalies.push({
        severity: 'critical',
        projectCode: project.code,
        projectName: project.name,
        message: `${project.name} có ${project.evidenceCounts.criticalPunchList} lỗi QC mức độ Critical chưa xử lý.`,
      });
    } else if (project.evidenceCounts.openPunchList > 0) {
      anomalies.push({
        severity: 'warning',
        projectCode: project.code,
        projectName: project.name,
        message: `${project.name} còn ${project.evidenceCounts.openPunchList} hạng mục QC đang mở.`,
      });
    }
    if (project.evidenceCounts.openWarrantyTickets > 0) {
      anomalies.push({
        severity: 'warning',
        projectCode: project.code,
        projectName: project.name,
        message: `${project.name} có ${project.evidenceCounts.openWarrantyTickets} phiếu bảo hành đang chờ xử lý.`,
      });
    }
  }

  const period = `${activeDate.getFullYear()}-${String(activeDate.getMonth() + 1).padStart(2, '0')}`;
  const overallText = snapshot.overallProgressPercent !== null
    ? `${snapshot.overallProgressPercent}%`
    : 'Chưa có dữ liệu tiến độ';

  const summary = `Phân hệ Nội thất có ${snapshot.projectCount} dự án (${snapshot.trackedProjectCount} dự án có cột mốc xác thực, tiến độ bình quân ${overallText}), phát hiện ${anomalies.length} cảnh báo vận hành thực tế.`;

  const compactProjects = snapshot.projects.slice(0, 20).map((p) => ({
    code: p.code,
    name: p.name,
    stage: p.stageLabel,
    progressPercent: p.progressPercent,
    evidenceCounts: p.evidenceCounts,
    ...(includeFinancials ? { financials: p.financials } : {}),
  }));

  return {
    agent: requestedSubRole || 'interior_coo',
    period,
    summary,
    data: snapshot,
    aiSummaryData: {
      projectCount: snapshot.projectCount,
      trackedProjectCount: snapshot.trackedProjectCount,
      overallProgressPercent: snapshot.overallProgressPercent,
      businessChain: snapshot.businessChain,
      financeAccess: includeFinancials,
      projects: compactProjects,
    },
    anomalies,
    reportType: 'interior_executive_snapshot',
  };
}
