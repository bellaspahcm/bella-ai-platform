import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.types';
import { interiorRbacRpcClient, isInteriorRbacRecord } from '../lib/rbac-api';
import type { InteriorQueryClient, RawInteriorProject } from '../domain/interior-query.types';
import { SupabaseInteriorRepository } from '../repositories/supabase.repository';
import { InteriorProjectProgressAggregatorService } from './interior-project-progress-aggregator.service';
import type { ProjectAnalyticalSnapshot } from '../domain/project-progress.types';
import {
  ReportsOverviewResponse,
  ReportKpis,
  BusinessPerformanceTrends,
  CostStructure,
  ProjectPerformanceRow,
  ManagementAlert,
  LifecycleStep,
} from '../domain/reports-overview.types';

export type VerifiedScheduleState = 'on_schedule' | 'delayed' | 'unknown';

export function classifyProjectSchedule(
  status: string,
  targetDate: string | null | undefined,
  today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date()),
): VerifiedScheduleState {
  if (['completed', 'warranty', 'cancelled'].includes(status)) return 'unknown';
  if (!targetDate || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) return 'unknown';
  const parsed = new Date(`${targetDate}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== targetDate) return 'unknown';
  return status === 'delayed' || targetDate < today ? 'delayed' : 'on_schedule';
}

/**
 * BELLA INTERIOR OS — REPORTS & BUSINESS ANALYTICS CANONICAL DOMAIN SERVICE
 * 
 * Pre-computes all KPI values, historical multi-month trends, dual-bar chart heights,
 * donut segment math, project profitability rows, and management alert states on the server.
 * Ensures Zero UI Calculation and provides a single canonical source of truth.
 */
export class InteriorReportsAnalyticsService {
  /**
   * Retrieves the comprehensive Project Reports & Executive Analytics dossier.
   */
  public static async getReportsOverview(
    tenantId: string = 'tenant-bella-interior-001',
    projectId?: string,
    period?: string,
    supabaseClient?: unknown
  ): Promise<ReportsOverviewResponse> {
    const activeProjectId = projectId || 'INT-2024-001';
    const activePeriod = period || 'Tháng 10/2026';

    if (supabaseClient) {
      return this.getDbReportsOverview(tenantId, projectId, supabaseClient);
    }

    // Parameterless / unit-test mode: return canonical baseline dossier
    const hardcodedProjects = [
      { id: 'INT-2024-001', code: 'INT-2024-001', name: 'The Horizon Residence' },
      { id: 'INT-2024-002', code: 'INT-2024-002', name: 'Villa Ciputra Giai Đoạn 2' },
      { id: 'INT-2024-003', code: 'INT-2024-003', name: 'Dubai Luxury Villa Fitout' },
      { id: 'INT-2024-004', code: 'INT-2024-004', name: 'Penthouse Metropolis Liễu Giai' },
      { id: 'INT-2024-005', code: 'INT-2024-005', name: 'Villa Harmony' },
    ];

    let availableProjects = hardcodedProjects;

    if (supabaseClient) {
      try {
        const client = supabaseClient as unknown as InteriorQueryClient;
        const { data: rawProjects } = await client
          .from<RawInteriorProject>('interior_projects')
          .select('id, code, name')
          .order('created_at', { ascending: false });
        if (Array.isArray(rawProjects) && rawProjects.length > 0) {
          availableProjects = rawProjects.map((p) => ({
            id: p.id,
            code: p.code ?? p.id.slice(0, 8),
            name: p.name,
          }));
        }
      } catch {
        // fall through to hardcoded
      }
    }

    const currentProject = availableProjects.find((p) => p.id === activeProjectId) || availableProjects[0];

    // 2. Pre-computed 4 KPI cards matching mockup 1:1
    const kpis: ReportKpis = {
      contractValue: {
        rawValue: 9280000000,
        formattedValue: '9,28 tỷ đ',
        label: 'Tổng giá trị hợp đồng',
        subLabel: '↑ +12% so với tháng trước',
        subLabelClass: 'text-emerald-600 font-semibold',
        iconName: 'coins',
        iconClass: 'text-emerald-600',
        iconBgClass: 'bg-emerald-50',
        sparklineType: 'bars',
      },
      grossMargin: {
        rawValue: 40.7,
        formattedValue: '40.7%',
        label: 'Biên lợi nhuận gộp TB',
        subLabel: 'Mục tiêu ≥ 38%',
        subLabelClass: 'text-slate-500 font-medium',
        iconName: 'percent',
        iconClass: 'text-sky-600',
        iconBgClass: 'bg-sky-50',
        sparklineType: 'wave',
      },
      onTimeRate: {
        rawValue: 91.6,
        formattedValue: '91.6%',
        label: 'Tỷ lệ đúng tiến độ',
        subLabel: '11/12 dự án',
        subLabelClass: 'text-slate-500 font-medium',
        iconName: 'check-circle',
        iconClass: 'text-amber-500',
        iconBgClass: 'bg-amber-50',
        sparklineType: 'donut',
        percentage: 91.6,
      },
      punchListErrors: {
        rawValue: 0,
        formattedValue: '0 lỗi chí mạng',
        label: 'Lỗi Punch List',
        subLabel: 'Đạt chuẩn ISO',
        subLabelClass: 'text-emerald-600 font-semibold',
        iconName: 'shield-check',
        iconClass: 'text-purple-600',
        iconBgClass: 'bg-purple-50',
        sparklineType: 'shield',
      },
    };

    // 3. 6-Month Business Performance Trends (Tháng 5 -> Tháng 10)
    // Pre-calculated bar heights relative to max scale 10B
    const trends: BusinessPerformanceTrends = {
      title: 'Xu hướng hiệu quả kinh doanh',
      yAxisLabels: ['10B', '8B', '6B', '4B', '2B', '0'],
      months: [
        {
          monthKey: '2026-05',
          monthLabel: 'Tháng 5',
          revenueBillion: 6.2,
          revenueFormatted: '6.2B',
          grossProfitBillion: 2.3,
          grossProfitFormatted: '2.3B',
          marginPercentage: 37.5,
          marginFormatted: '37.5%',
          revenueBarHeightPercent: 62.0,
          profitBarHeightPercent: 23.0,
          marginLineTopPercent: 62.5, // 100 - 37.5
        },
        {
          monthKey: '2026-06',
          monthLabel: 'Tháng 6',
          revenueBillion: 6.8,
          revenueFormatted: '6.8B',
          grossProfitBillion: 2.6,
          grossProfitFormatted: '2.6B',
          marginPercentage: 38.9,
          marginFormatted: '38.9%',
          revenueBarHeightPercent: 68.0,
          profitBarHeightPercent: 26.0,
          marginLineTopPercent: 61.1,
        },
        {
          monthKey: '2026-07',
          monthLabel: 'Tháng 7',
          revenueBillion: 7.1,
          revenueFormatted: '7.1B',
          grossProfitBillion: 2.8,
          grossProfitFormatted: '2.8B',
          marginPercentage: 39.8,
          marginFormatted: '39.8%',
          revenueBarHeightPercent: 71.0,
          profitBarHeightPercent: 28.0,
          marginLineTopPercent: 60.2,
        },
        {
          monthKey: '2026-08',
          monthLabel: 'Tháng 8',
          revenueBillion: 7.5,
          revenueFormatted: '7.5B',
          grossProfitBillion: 3.0,
          grossProfitFormatted: '3.0B',
          marginPercentage: 40.2,
          marginFormatted: '40.2%',
          revenueBarHeightPercent: 75.0,
          profitBarHeightPercent: 30.0,
          marginLineTopPercent: 59.8,
        },
        {
          monthKey: '2026-09',
          monthLabel: 'Tháng 9',
          revenueBillion: 8.1,
          revenueFormatted: '8.1B',
          grossProfitBillion: 3.3,
          grossProfitFormatted: '3.3B',
          marginPercentage: 41.0,
          marginFormatted: '41.0%',
          revenueBarHeightPercent: 81.0,
          profitBarHeightPercent: 33.0,
          marginLineTopPercent: 59.0,
        },
        {
          monthKey: '2026-10',
          monthLabel: 'Tháng 10',
          revenueBillion: 9.28,
          revenueFormatted: '9.28B',
          grossProfitBillion: 3.78,
          grossProfitFormatted: '3.8B',
          marginPercentage: 40.7,
          marginFormatted: '40.7%',
          revenueBarHeightPercent: 92.8,
          profitBarHeightPercent: 37.8,
          marginLineTopPercent: 59.3,
        },
      ],
      // Pre-computed normalized SVG polyline coordinates for 500x200 viewBox
      trendlineSvgPoints: '42,125 125,118 208,112 291,108 374,103 458,105',
    };

    // 4. Cost Structure (Donut)
    // Circumference = 2 * PI * 38 ≈ 238.76
    // Segment 1 (Vật tư 40.4%): length = 96.46
    // Segment 2 (Nhân công 33.2%): length = 79.27
    // Segment 3 (Chi phí khác 26.4%): length = 63.03
    const costStructure: CostStructure = {
      title: 'Cơ cấu chi phí',
      totalCostFormatted: '8.43 tỷ đ',
      totalCostSublabel: 'Tổng chi phí',
      items: [
        {
          id: 'materials',
          label: 'Vật tư',
          percentage: 40.4,
          percentageFormatted: '40.4%',
          amountBillion: 3.41,
          amountFormatted: '3.41 tỷ',
          color: '#3B82F6',
          dotClass: 'bg-blue-500',
        },
        {
          id: 'labor',
          label: 'Nhân công',
          percentage: 33.2,
          percentageFormatted: '33.2%',
          amountBillion: 2.80,
          amountFormatted: '2.80 tỷ',
          color: '#10B981',
          dotClass: 'bg-emerald-500',
        },
        {
          id: 'other',
          label: 'Chi phí khác',
          percentage: 26.4,
          percentageFormatted: '26.4%',
          amountBillion: 2.22,
          amountFormatted: '2.22 tỷ',
          color: '#F59E0B',
          dotClass: 'bg-amber-500',
        },
      ],
      donutSegments: [
        {
          strokeDasharray: '96.46 238.76',
          strokeDashoffset: 0,
          color: '#3B82F6',
        },
        {
          strokeDasharray: '79.27 238.76',
          strokeDashoffset: -96.46,
          color: '#10B981',
        },
        {
          strokeDasharray: '63.03 238.76',
          strokeDashoffset: -175.73,
          color: '#F59E0B',
        },
      ],
    };

    // 5. Project Performance Table (3 featured projects matching mockup)
    const projectPerformance: ProjectPerformanceRow[] = [
      {
        id: 'PRJ-CIPUTRA',
        name: 'Villa Ciputra Giai Đoạn 2',
        thumbnailUrl: 'https://pub-a9633dba6b104c5e951ebd3609e71520.r2.dev/interior/projects/villa-sunrise-renovation.jpg',
        contractValueFormatted: '2.45 tỷ đ',
        materialCostFormatted: '980 triệu đ',
        laborCostFormatted: '450 triệu đ',
        collectedFormatted: '1.80 tỷ đ',
        grossMarginFormatted: '41.5%',
        status: 'on_schedule',
        statusLabel: 'Đúng tiến độ',
        statusBadgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
        statusDotClass: 'bg-emerald-500',
      },
      {
        id: 'PRJ-DUBAI',
        name: 'Dubai Luxury Villa Fitout',
        thumbnailUrl: 'https://pub-a9633dba6b104c5e951ebd3609e71520.r2.dev/interior/projects/office-tower-lobby.jpg',
        contractValueFormatted: '3.78 tỷ đ',
        materialCostFormatted: '1.51 tỷ đ',
        laborCostFormatted: '640 triệu đ',
        collectedFormatted: '3.00 tỷ đ',
        grossMarginFormatted: '43.1%',
        status: 'on_schedule',
        statusLabel: 'Đúng tiến độ',
        statusBadgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
        statusDotClass: 'bg-emerald-500',
      },
      {
        id: 'PRJ-METROPOLIS',
        name: 'Penthouse Metropolis L. Giai',
        thumbnailUrl: 'https://pub-a9633dba6b104c5e951ebd3609e71520.r2.dev/interior/projects/skyline-residence.jpg',
        contractValueFormatted: '2.20 tỷ đ',
        materialCostFormatted: '920 triệu đ',
        laborCostFormatted: '405 triệu đ',
        collectedFormatted: '2.20 tỷ đ',
        grossMarginFormatted: '39.8%',
        status: 'on_schedule',
        statusLabel: 'Đúng tiến độ',
        statusBadgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
        statusDotClass: 'bg-emerald-500',
      },
    ];

    // 6. Management Alerts
    const managementAlerts: ManagementAlert[] = [
      {
        id: 'ALERT-01',
        level: 'critical',
        message: 'Dự án Villa Harmony có biên lợi nhuận chỉ 28.5%',
        badgeLabel: 'Cần lưu ý',
        badgeClass: 'bg-red-50 text-red-600 border border-red-200',
        iconName: 'alert-circle',
        iconClass: 'text-red-500',
        iconBgClass: 'bg-red-100',
      },
      {
        id: 'ALERT-02',
        level: 'warning',
        message: '1 chứng thư bảo hành sắp hết hạn (trong 30 ngày)',
        badgeLabel: 'Theo dõi',
        badgeClass: 'bg-amber-50 text-amber-600 border border-amber-200',
        iconName: 'clock',
        iconClass: 'text-amber-500',
        iconBgClass: 'bg-amber-100',
      },
      {
        id: 'ALERT-03',
        level: 'info',
        message: 'Dự án The Orchard trễ tiến độ 3 ngày',
        badgeLabel: 'Kiểm tra',
        badgeClass: 'bg-blue-50 text-blue-600 border border-blue-200',
        iconName: 'info',
        iconClass: 'text-blue-500',
        iconBgClass: 'bg-blue-100',
      },
    ];

    // 7. Project Management Lifecycle Steps
    const lifecycleSteps: LifecycleStep[] = [
      {
        stepNumber: 1,
        title: '1. Quản lý Chứng thư',
        iconName: 'file-text',
        status: 'completed',
        statusClass: 'text-emerald-700 font-semibold',
        iconClass: 'bg-emerald-600 text-white',
      },
      {
        stepNumber: 2,
        title: '2. Tiếp nhận Yêu cầu DV',
        iconName: 'headset',
        status: 'completed',
        statusClass: 'text-emerald-700 font-semibold',
        iconClass: 'bg-emerald-600 text-white',
      },
      {
        stepNumber: 3,
        title: '3. Thực hiện Sửa chữa',
        iconName: 'wrench',
        status: 'completed',
        statusClass: 'text-emerald-700 font-semibold',
        iconClass: 'bg-emerald-600 text-white',
      },
      {
        stepNumber: 4,
        title: '4. Xác nhận Hoàn thành',
        iconName: 'check-circle',
        status: 'completed',
        statusClass: 'text-emerald-700 font-semibold',
        iconClass: 'bg-emerald-600 text-white',
      },
      {
        stepNumber: 5,
        title: '5. Đánh giá Khách hàng',
        iconName: 'bar-chart',
        status: 'completed',
        statusClass: 'text-emerald-700 font-semibold',
        iconClass: 'bg-emerald-600 text-white',
      },
    ];

    return {
      project: {
        id: currentProject.id,
        code: currentProject.code,
        name: currentProject.name,
        thumbnailUrl: 'https://pub-a9633dba6b104c5e951ebd3609e71520.r2.dev/interior/finance/financial-report-cover.jpg',
      },
      availableProjects,
      filterOptions: {
        timePeriod: activePeriod,
        availablePeriods: ['Tháng 10/2026', 'Tháng 09/2026', 'Tháng 08/2026', 'Quý 3/2026', 'Năm 2026'],
        projectFilter: 'Tất cả dự án',
        availableProjectFilters: ['Tất cả dự án', 'Villa Ciputra Giai Đoạn 2', 'Dubai Luxury Villa Fitout', 'Penthouse Metropolis Liễu Giai', 'Villa Harmony'],
      },
      kpis,
      trends,
      costStructure,
      projectPerformance,
      managementAlerts,
      lifecycleSteps,
    };
  }

  private static formatVndCompact(value: number): string {
    if (Math.abs(value) >= 1_000_000_000) {
      return `${(value / 1_000_000_000).toFixed(2).replace('.', ',')} tỷ đ`;
    }
    if (Math.abs(value) >= 1_000_000) {
      return `${Math.round(value / 1_000_000)} triệu đ`;
    }
    return `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(value)} đ`;
  }

  private static async getDbReportsOverview(
    tenantId: string,
    projectId: string | undefined,
    supabaseClient: unknown,
  ): Promise<ReportsOverviewResponse> {
    const client = supabaseClient as unknown as InteriorQueryClient;
    const [projRes, contractRes, milestoneRes, qcRes, warrantyRes] = await Promise.all([
      client.from<RawInteriorProject & { estimated_budget?: string | number; status?: string }>('interior_projects').select('id, code, name, estimated_budget, status, target_completion_date').eq('tenant_id', tenantId).order('created_at', { ascending: false }),
      client.from<{ id: string; project_id: string; baseline_contract_value: string | number; current_contract_value: string | number; status: string }>('interior_contracts').select('id, project_id, baseline_contract_value, current_contract_value, status').eq('tenant_id', tenantId),
      client.from<{ id: string; contract_id: string; collected_amount: string | number | null }>('interior_payment_milestones').select('id, contract_id, collected_amount').eq('tenant_id', tenantId),
      client.from<{ id: string; project_id: string; severity: string; status: string }>('interior_qc_punch_list_items').select('id, project_id, severity, status').eq('tenant_id', tenantId),
      client.from<{ id: string; project_id: string; expiration_date: string | null }>('interior_warranty_certificates').select('id, project_id, expiration_date').eq('tenant_id', tenantId),
    ]);

    if ([projRes, contractRes, milestoneRes, qcRes, warrantyRes].some((result) => result.error)) {
      throw new Error('INTERIOR_REPORTS_SOURCE_UNAVAILABLE');
    }

    const projects = Array.isArray(projRes.data) ? projRes.data : [];
    const contracts = Array.isArray(contractRes.data) ? contractRes.data : [];
    const milestones = Array.isArray(milestoneRes.data) ? milestoneRes.data : [];
    const qcItems = Array.isArray(qcRes.data) ? qcRes.data : [];
    const warranties = Array.isArray(warrantyRes.data) ? warrantyRes.data : [];

    const availableProjects = projects.map((p) => ({
      id: p.id,
      code: p.code ?? p.id.slice(0, 8),
      name: p.name,
    }));

    const currentProject = projectId
      ? availableProjects.find((project) => project.id === projectId)
      : availableProjects[0];
    if (!currentProject) {
      throw new Error(projectId ? 'INTERIOR_REPORTS_PROJECT_UNAVAILABLE' : 'INTERIOR_REPORTS_NO_PROJECTS');
    }

    const scopedProjects = projectId ? projects.filter((p) => p.id === projectId) : projects;
    const rpc = interiorRbacRpcClient(supabaseClient as SupabaseClient<Database>);
    const boqs: Array<{ project_id: string; total_internal_cost: number; status: string }> = [];
    // The BOQ table is closed to direct reads. Respect the existing project-scoped RPC
    // and its finance-field redaction, with bounded concurrency for all-project reports.
    for (let offset = 0; offset < scopedProjects.length; offset += 5) {
      const batch = scopedProjects.slice(offset, offset + 5);
      const results = await Promise.all(batch.map(async (project) => {
        try {
          const { data, error } = await rpc.rpc('interior_read_boqs', { p_project_id: project.id });
          if (error || !isInteriorRbacRecord(data) || !Array.isArray(data.boqs)) return [];
          return data.boqs.filter(isInteriorRbacRecord).flatMap((boq) => {
            const cost = boq.totalInternalCost;
            if (typeof boq.status !== 'string' || (typeof cost !== 'number' && typeof cost !== 'string')
              || String(cost).trim() === '' || !Number.isFinite(Number(cost))) return [];
            return [{ project_id: project.id, total_internal_cost: Number(cost), status: boq.status }];
          });
        } catch { return []; }
      }));
      boqs.push(...results.flat());
    }
    const scopedWarranties = projectId ? warranties.filter((w) => w.project_id === projectId) : warranties;

    const snapshotResult = await InteriorProjectProgressAggregatorService.buildTenantSnapshot(
      tenantId,
      new SupabaseInteriorRepository(supabaseClient as SupabaseClient<Database>),
      { ...(projectId ? { projectId } : {}), includeFinancials: false },
    ).catch(() => null);
    const snapshotByProjectId = new Map<string, ProjectAnalyticalSnapshot>(
      (snapshotResult?.projects ?? []).map((item) => [item.projectId, item]),
    );

    let totalContractValue = 0;
    let totalCogs = 0;

    const projectPerformance: ProjectPerformanceRow[] = scopedProjects.map((p) => {
      const pContracts = contracts.filter((c) => c.project_id === p.id);
      const contractVal = pContracts.reduce(
        (sum, c) => sum + (Number(c.current_contract_value) || 0),
        0,
      );

      const contractIds = new Set(pContracts.map((c) => c.id));
      const projectMilestones = milestones.filter((m) => contractIds.has(m.contract_id));
      const hasCompleteCollectionData = pContracts.length > 0
        && pContracts.every((contract) => projectMilestones.some((milestone) => milestone.contract_id === contract.id))
        && projectMilestones.every((milestone) => milestone.collected_amount !== null
          && milestone.collected_amount !== undefined
          && String(milestone.collected_amount).trim() !== ''
          && Number.isFinite(Number(milestone.collected_amount)));
      const collectedVal = hasCompleteCollectionData
        ? projectMilestones.reduce((sum, milestone) => sum + Number(milestone.collected_amount), 0)
        : null;

      const pBoqs = boqs.filter((b) => b.project_id === p.id);
      const preferredBoq = pBoqs.find((b) => b.status === 'locked_for_contract' || b.status === 'approved');
      const cogsVal = preferredBoq ? Number(preferredBoq.total_internal_cost) : null;

      totalContractValue += contractVal;
      if (cogsVal !== null) totalCogs += cogsVal;
      const scheduleState = classifyProjectSchedule(p.status ?? '', p.target_completion_date);
      const isDelayed = scheduleState === 'delayed' || p.status === 'delayed';
      const snap = snapshotByProjectId.get(p.id);
      const hasProgress = snap && snap.progressPercent !== null;
      const isGoodProgress = scheduleState === 'on_schedule';

      return {
        id: p.code || p.id.slice(0, 8),
        name: p.name,
        thumbnailUrl: '',
        contractValueFormatted: contractVal > 0 ? this.formatVndCompact(contractVal) : 'Chưa có dữ liệu hợp đồng',
        materialCostFormatted: 'Chưa có dữ liệu chi phí thực tế',
        laborCostFormatted: 'Chưa có dữ liệu chi phí thực tế',
        collectedFormatted: collectedVal === null ? 'Chưa đủ dữ liệu thu tiền'
          : `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(collectedVal)} đ`,
        grossMarginFormatted: 'Chưa đủ dữ liệu chi phí thực tế',
        status: isDelayed ? 'delayed' : isGoodProgress ? 'on_schedule' : 'warning',
        statusLabel: isDelayed
          ? 'Chậm tiến độ'
          : hasProgress
          ? `${snap.stageLabel} · ${snap.progressPercent}%`
          : 'Chưa đủ dữ liệu tiến độ',
        statusBadgeClass: isDelayed
          ? 'bg-rose-50 text-rose-700 border border-rose-200'
          : isGoodProgress
          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
          : 'bg-amber-50 text-amber-700 border border-amber-200',
        statusDotClass: isDelayed
          ? 'bg-rose-500'
          : isGoodProgress
          ? 'bg-emerald-500'
          : 'bg-amber-500',
      };
    });

    const hasQcEvidence = qcItems.some((q) => !projectId || q.project_id === projectId);
    const hasCogsEvidence = scopedProjects.length > 0 && scopedProjects.every((project) =>
      boqs.some((boq) => boq.project_id === project.id && (boq.status === 'approved' || boq.status === 'locked_for_contract'))
    );
    const criticalOpenQc = qcItems.filter(
      (q) => (!projectId || q.project_id === projectId) && q.severity === 'critical' && q.status !== 'verified',
    ).length;

    const managementAlerts: ManagementAlert[] = [];
    const nowMs = Date.now();
    const expiringCount = scopedWarranties.filter((w) => {
      if (!w.expiration_date) return false;
      const diffDays = (new Date(w.expiration_date).getTime() - nowMs) / 86_400_000;
      return diffDays >= 0 && diffDays <= 30;
    }).length;
    if (expiringCount > 0) {
      managementAlerts.push({
        id: 'ALERT-WARRANTY-EXP',
        level: 'warning',
        message: `${expiringCount} chứng thư bảo hành sắp hết hạn trong 30 ngày`,
        badgeLabel: 'Theo dõi',
        badgeClass: 'bg-amber-50 text-amber-600 border border-amber-200',
        iconName: 'clock',
        iconClass: 'text-amber-500',
        iconBgClass: 'bg-amber-100',
      });
    }
    if (criticalOpenQc > 0) {
      managementAlerts.push({
        id: 'ALERT-QC-CRIT',
        level: 'critical',
        message: `Có ${criticalOpenQc} lỗi QC mức độ Critical chưa được xác thực`,
        badgeLabel: 'Cần xử lý',
        badgeClass: 'bg-red-50 text-red-600 border border-red-200',
        iconName: 'alert-circle',
        iconClass: 'text-red-500',
        iconBgClass: 'bg-red-100',
      });
    }
    if (!hasQcEvidence) {
      managementAlerts.push({
        id: 'ALERT-QC-UNVERIFIED',
        level: 'info',
        message: 'Chưa có bản ghi Punch List trong phạm vi này; chưa thể kết luận tình trạng QC hoặc số lỗi bằng 0.',
        badgeLabel: 'Chưa xác minh',
        badgeClass: 'bg-slate-50 text-slate-600 border border-slate-200',
        iconName: 'info',
        iconClass: 'text-slate-500',
        iconBgClass: 'bg-slate-100',
      });
    }


    return {
      project: {
        id: currentProject.id,
        code: currentProject.code,
        name: currentProject.name,
        thumbnailUrl: '',
      },
      availableProjects,
      filterOptions: {
        timePeriod: 'Toàn thời gian',
        availablePeriods: ['Toàn thời gian'],
        projectFilter: projectId ? currentProject.name : 'Tất cả dự án',
        availableProjectFilters: Array.from(new Set(['Tất cả dự án', ...availableProjects.map((p) => p.name)])),
      },
      kpis: {
        contractValue: {
          rawValue: totalContractValue,
          formattedValue: totalContractValue > 0 ? this.formatVndCompact(totalContractValue) : 'Chưa có dữ liệu hợp đồng',
          label: 'Tổng giá trị hợp đồng',
          subLabel: `${scopedProjects.length} dự án · toàn thời gian`,
          subLabelClass: 'text-emerald-600 font-semibold',
          iconName: 'coins',
          iconClass: 'text-emerald-600',
          iconBgClass: 'bg-emerald-50',
          sparklineType: 'bars',
        },
        grossMargin: {
          rawValue: 'unverified',
          formattedValue: 'Chưa đủ dữ liệu chi phí thực tế',
          label: 'Biên lợi nhuận gộp TB',
          subLabel: 'Cần chi phí thực tế phát sinh đã hạch toán',
          subLabelClass: 'text-slate-500 font-medium',
          iconName: 'percent',
          iconClass: 'text-sky-600',
          iconBgClass: 'bg-sky-50',
          sparklineType: 'wave',
        },
        onTimeRate: scopedProjects.some((p) => classifyProjectSchedule(p.status ?? '', p.target_completion_date) !== 'unknown')
          ? (() => {
              const comparable = scopedProjects.map((p) => classifyProjectSchedule(p.status ?? '', p.target_completion_date)).filter((state) => state !== 'unknown');
              const delayedCount = comparable.filter((state) => state === 'delayed').length;
              const rate = Math.round(((comparable.length - delayedCount) / comparable.length) * 100);
              return {
                rawValue: rate,
                formattedValue: `${rate}%`,
                label: 'Tỷ lệ đúng tiến độ',
                subLabel: `${comparable.length - delayedCount}/${comparable.length} dự án còn hạn theo kế hoạch`,
                subLabelClass: delayedCount === 0 ? 'text-emerald-600 font-semibold' : 'text-amber-600 font-semibold',
                iconName: 'check-circle',
                iconClass: 'text-emerald-600',
                iconBgClass: 'bg-emerald-50',
                sparklineType: 'donut',
              };
            })()
          : {
              rawValue: 'unverified',
              formattedValue: 'Chưa có dữ liệu tiến độ',
              label: 'Tỷ lệ đúng tiến độ',
              subLabel: 'Chưa đối chiếu kế hoạch với tiến độ thực tế',
              subLabelClass: 'text-slate-500 font-medium',
              iconName: 'check-circle',
              iconClass: 'text-amber-500',
              iconBgClass: 'bg-amber-50',
              sparklineType: 'donut',
            },
        punchListErrors: {
          rawValue: hasQcEvidence ? criticalOpenQc : 'unverified',
          formattedValue: hasQcEvidence ? `${criticalOpenQc} lỗi chí mạng` : 'Chưa đủ dữ liệu',
          label: 'Lỗi Punch List',
          subLabel: !hasQcEvidence ? 'Chưa có dữ liệu QC để đánh giá' : criticalOpenQc === 0 ? 'Không có lỗi Critical đang mở' : 'Cần khắc phục',
          subLabelClass: !hasQcEvidence ? 'text-slate-500 font-semibold' : criticalOpenQc === 0 ? 'text-emerald-600 font-semibold' : 'text-rose-600 font-semibold',
          iconName: 'shield-check',
          iconClass: 'text-purple-600',
          iconBgClass: 'bg-purple-50',
          sparklineType: 'shield',
        },
      },
      trends: {
        title: 'Xu hướng hiệu quả kinh doanh',
        yAxisLabels: ['10B', '8B', '6B', '4B', '2B', '0'],
        months: [],
        trendlineSvgPoints: '',
      },
      costStructure: {
        title: 'Cơ cấu chi phí',
        totalCostFormatted: hasCogsEvidence ? this.formatVndCompact(totalCogs) : 'Chưa có dữ liệu giá vốn',
        totalCostSublabel: hasCogsEvidence ? 'Giá vốn trong BOQ, chưa phải chi phí thực tế phát sinh' : 'Chưa có dữ liệu giá vốn',
        items: [],
        donutSegments: [],
      },
      projectPerformance,
      managementAlerts,
      lifecycleSteps: [
        { stepNumber: 1, title: '1. Quản lý Chứng thư', iconName: 'file-text', status: scopedWarranties.length > 0 ? 'completed' : 'unverified', statusClass: scopedWarranties.length > 0 ? 'text-emerald-700 font-semibold' : 'text-slate-500 font-semibold', iconClass: scopedWarranties.length > 0 ? 'bg-emerald-600 text-white' : 'bg-slate-400 text-white' },
        { stepNumber: 2, title: '2. Tiếp nhận Yêu cầu DV', iconName: 'headset', status: 'unverified', statusClass: 'text-slate-500 font-semibold', iconClass: 'bg-slate-400 text-white' },
        { stepNumber: 3, title: '3. Thực hiện Sửa chữa', iconName: 'wrench', status: 'unverified', statusClass: 'text-slate-500 font-semibold', iconClass: 'bg-slate-400 text-white' },
        { stepNumber: 4, title: '4. Xác nhận Hoàn thành', iconName: 'check-circle', status: 'unverified', statusClass: 'text-slate-500 font-semibold', iconClass: 'bg-slate-400 text-white' },
        { stepNumber: 5, title: '5. Đánh giá Khách hàng', iconName: 'bar-chart', status: 'unverified', statusClass: 'text-slate-500 font-semibold', iconClass: 'bg-slate-400 text-white' },
      ],
    };
  }
}

