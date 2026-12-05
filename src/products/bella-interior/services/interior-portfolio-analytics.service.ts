/**
 * Bella Interior OS — Portfolio Analytics & Executive Calculation Service
 *
 * Canonical domain calculation layer for Project Portfolio and Management Suite.
 * Enforces:
 *   1. Zero UI calculation invariant: all metrics, P&L values, and variances are computed here.
 *   2. Tenant Isolation (Gate 0 / P0).
 *   3. Consistent canonical truth between Database/Repository and API payloads.
 *
 * @module src/products/bella-interior/services/interior-portfolio-analytics.service
 */

import { TenantIsolationViolationError } from '../domain/errors';
import type {
  IInteriorRepository,
  InteriorDesignPortfolioProjectSummary,
  InteriorDesignRevisionPortfolioSummary,
} from '../repositories/interior-repository.interface';
import type { HandoverDossier } from '../domain/delivery-aftercare/types';
import { InteriorProjectProgressAggregatorService } from './interior-project-progress-aggregator.service';
import type { ProjectAnalyticalSnapshot } from '../domain/project-progress.types';
import type {
  PortfolioOverviewResponse,
  PortfolioProjectItem,
  PortfolioKPIs,
  ProgressOverviewSummary,
  FinancialOverviewSummary,
  ActionAlertItem,
  BusinessChainProgressOverview,
  BusinessChainPeriodKey,
  CommercialAnalyticsSummary,
  DeliveryQualityAnalyticsSummary,
  WarrantyAnalyticsSummary,
  ProjectStage,
  ScheduleHealth,
} from '../domain/portfolio-overview.types';

const TECHNICAL_DRAWING_ASSET_TYPES = new Set<string>([
  'technical_2d',
  'cad_dwg',
  'pdf_drawing',
  'technical_drawing',
  '2d_cad',
  'technical',
  'cad',
  'dwg',
  'dxf',
]);

export class InteriorPortfolioAnalyticsService {
  constructor(private readonly repository?: IInteriorRepository) {}

  /**
   * Helper to format VND currency to string
   */
  private formatVND(amount: number): string {
    return new Intl.NumberFormat('vi-VN', {
      style: 'currency',
      currency: 'VND',
      maximumFractionDigits: 0,
    }).format(amount);
  }

  /**
   * Evaluates canonical project items with pre-calculated UI attributes.
   */
  public getCanonicalBaselineProjects(): PortfolioProjectItem[] {
    return [
      {
        id: 'proj-001',
        name: 'Villa Sunrise Renovation',
        code: 'INT-2024-001',
        customerName: 'Ahmad Santoso',
        customerSegment: 'Biệt thự cao cấp',
        leadArchitect: 'KTS. Hoàng Long',
        leadArchitectAvatar: 'https://pub-a9633dba6b104c5e951ebd3609e71520.r2.dev/interior/team/staff-female-1.jpg',
        stage: 'design',
        stageLabel: 'Thiết kế',
        stageBadgeClass: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800',
        progressPercent: 65,
        scheduleStatus: 'on_track',
        scheduleStatusLabel: 'Đúng tiến độ',
        scheduleStatusClass: 'text-blue-600 dark:text-blue-400',
        deadlineDate: '30/11/2026',
        daysRemaining: 27,
        daysRemainingLabel: 'Còn 27 ngày',
        isDeadlineUrgent: true,
        daysRemainingClass: 'text-rose-600 dark:text-rose-400 font-semibold',
        contractValue: 450_000_000,
        contractValueFormatted: this.formatVND(450_000_000),
        grossMarginPercent: 41.5,
        grossMarginFormatted: '41.5%',
        nextAction: 'Hoàn thiện bản vẽ 3D',
        imageUrl: 'https://pub-a9633dba6b104c5e951ebd3609e71520.r2.dev/interior/projects/villa-sunrise-renovation.jpg',
      },
      {
        id: 'proj-002',
        name: 'Office Tower Lobby',
        code: 'INT-2024-002',
        customerName: 'PT Maju Bersama',
        customerSegment: 'Dinh thự Palm Jumeirah',
        leadArchitect: 'KTS. Lê Hoàng Sơn',
        leadArchitectAvatar: 'https://pub-a9633dba6b104c5e951ebd3609e71520.r2.dev/interior/team/staff-male-architect-1.jpg',
        stage: 'production',
        stageLabel: 'Sản xuất',
        stageBadgeClass: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800',
        progressPercent: 82,
        scheduleStatus: 'ahead',
        scheduleStatusLabel: 'Vượt tiến độ +2%',
        scheduleStatusClass: 'text-emerald-600 dark:text-emerald-400',
        deadlineDate: '15/12/2026',
        daysRemaining: 41,
        daysRemainingLabel: 'Còn 41 ngày',
        isDeadlineUrgent: false,
        daysRemainingClass: 'text-slate-500 dark:text-slate-400',
        contractValue: 1_200_000_000,
        contractValueFormatted: this.formatVND(1_200_000_000),
        grossMarginPercent: 43.1,
        grossMarginFormatted: '43.1%',
        nextAction: 'Thi công phòng khách',
        imageUrl: 'https://pub-a9633dba6b104c5e951ebd3609e71520.r2.dev/interior/projects/office-tower-lobby.jpg',
      },
      {
        id: 'proj-003',
        name: 'Skyline Residence',
        code: 'INT-2024-003',
        customerName: 'VinaReal Group',
        customerSegment: 'Chung cư cao cấp',
        leadArchitect: 'KTS. Trần Minh Đức',
        leadArchitectAvatar: 'https://pub-a9633dba6b104c5e951ebd3609e71520.r2.dev/interior/team/staff-male-2.jpg',
        stage: 'installation',
        stageLabel: 'Lắp đặt',
        stageBadgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800',
        progressPercent: 45,
        scheduleStatus: 'delayed',
        scheduleStatusLabel: 'Chậm tiến độ -5%',
        scheduleStatusClass: 'text-rose-600 dark:text-rose-400 font-semibold',
        deadlineDate: '20/12/2026',
        daysRemaining: 46,
        daysRemainingLabel: 'Còn 46 ngày',
        isDeadlineUrgent: false,
        daysRemainingClass: 'text-slate-500 dark:text-slate-400',
        contractValue: 780_000_000,
        contractValueFormatted: this.formatVND(780_000_000),
        grossMarginPercent: 38.7,
        grossMarginFormatted: '38.7%',
        nextAction: 'Lắp đặt nội thất tầng 5',
        imageUrl: 'https://pub-a9633dba6b104c5e951ebd3609e71520.r2.dev/interior/projects/skyline-residence.jpg',
      },
      {
        id: 'proj-004',
        name: 'The Garden Villa',
        code: 'INT-2024-004',
        customerName: 'Green Life Co.',
        customerSegment: 'Biệt thự sân vườn',
        leadArchitect: 'KTS. Nguyễn Thu Hà',
        leadArchitectAvatar: 'https://pub-a9633dba6b104c5e951ebd3609e71520.r2.dev/interior/customers/client-testimonial-female.jpg',
        stage: 'handover',
        stageLabel: 'Bàn giao',
        stageBadgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800',
        progressPercent: 95,
        scheduleStatus: 'on_track',
        scheduleStatusLabel: 'Đúng tiến độ',
        scheduleStatusClass: 'text-blue-600 dark:text-blue-400',
        deadlineDate: '05/12/2026',
        daysRemaining: 31,
        daysRemainingLabel: 'Còn 31 ngày',
        isDeadlineUrgent: false,
        daysRemainingClass: 'text-slate-500 dark:text-slate-400',
        contractValue: 620_000_000,
        contractValueFormatted: this.formatVND(620_000_000),
        grossMarginPercent: 45.2,
        grossMarginFormatted: '45.2%',
        nextAction: 'Nghiệm thu & Bàn giao',
        imageUrl: 'https://pub-a9633dba6b104c5e951ebd3609e71520.r2.dev/interior/installation/site-progress-main.jpg',
      },
    ];
  }

  /**
   * Computes full executive portfolio analytics for a tenant.
   */
  public async computePortfolioOverview(tenantId: string): Promise<PortfolioOverviewResponse> {
    if (!tenantId || !tenantId.trim()) {
      throw new TenantIsolationViolationError();
    }

    if (this.repository) {
      return this.computeRealPortfolioOverview(tenantId.trim(), this.repository);
    }

    const projects = this.getCanonicalBaselineProjects();

    const kpis: PortfolioKPIs = {
      totalProjects: {
        value: 24,
        trend: '12%',
        isPositiveTrend: true,
        label: 'Tổng dự án',
      },
      inProgress: {
        value: 18,
        trend: '8%',
        isPositiveTrend: true,
        label: 'Đang triển khai',
      },
      delayedRisk: {
        value: 3,
        trend: '1%',
        isPositiveTrend: false,
        label: 'Có nguy cơ trễ hạn',
      },
      averageGrossMargin: {
        value: '42%',
        trend: '2%',
        isPositiveTrend: true,
        label: 'Biên lợi nhuận TB',
      },
    };

    const progressOverview: ProgressOverviewSummary = {
      overallProgressPercent: 85,
      onTrackPercent: 72,
      delayedPercent: 18,
      completedPercent: 10,
      specialAttentionCount: 3,
      specialAttentionNote: 'Có 3 dự án cần theo dõi đặc biệt',
    };

    const financialSummary: FinancialOverviewSummary = {
      period: 'Tháng này',
      totalContractValue: 12_800_000_000,
      totalContractFormatted: '12.8 tỷ đ',
      contractGrowthPercent: 8,
      collectedAmount: 8_600_000_000,
      collectedFormatted: '8.6 tỷ đ',
      collectedGrowthPercent: 12,
      receivableAmount: 4_200_000_000,
      receivableFormatted: '4.2 tỷ đ',
      actualProfit: 4_800_000_000,
      actualProfitFormatted: '4.8 tỷ đ',
      profitGrowthPercent: 15,
      averageMarginPercent: 42.3,
      averageMarginFormatted: '42.3%',
      averageMarginNote: 'Biên lợi nhuận bình quân: 42.3%',
    };

    const actionAlerts: ActionAlertItem[] = [
      {
        id: 'alert-1',
        type: 'critical',
        title: 'Dự án Skyline Residence đang chậm tiến độ 5%',
        timeAgo: '2 giờ trước',
        relatedProjectId: 'proj-003',
        actionUrl: '/dashboard/interior/projects/proj-003',
      },
      {
        id: 'alert-2',
        type: 'warning',
        title: 'Dự án Villa Sunrise cần duyệt bản vẽ',
        timeAgo: '1 ngày trước',
        relatedProjectId: 'proj-001',
        actionUrl: '/dashboard/interior/design',
      },
      {
        id: 'alert-3',
        type: 'info',
        title: 'Công nợ khách hàng Green Life Co. còn 1.2 tỷ đ',
        timeAgo: '1 ngày trước',
        relatedProjectId: 'proj-004',
        actionUrl: '/dashboard/interior/finance',
      },
      {
        id: 'alert-4',
        type: 'success',
        title: 'Dự án The Garden Villa đã hoàn tất lắp đặt',
        timeAgo: '2 ngày trước',
        relatedProjectId: 'proj-004',
        actionUrl: '/dashboard/interior/handover',
      },
    ];

    const businessChainProgress = this.computeBusinessChainProgress(projects);

    return {
      kpis,
      projects,
      progressOverview,
      financialSummary,
      actionAlerts,
      businessChainProgress,
    };
  }

  /**
   * Computes dynamic, real executive portfolio analytics from repository records.
   * Enforces zero mock data and zero fabricated margin when real cost is not recorded.
   */
  private async computeRealPortfolioOverview(
    tenantId: string,
    repo: IInteriorRepository
  ): Promise<PortfolioOverviewResponse> {
    const rawProjects = await repo.listProjects(tenantId);

    if (rawProjects.length === 0) {
      return {
        kpis: {
          totalProjects: { value: 0, trend: '—', isPositiveTrend: false, label: 'Tổng dự án' },
          inProgress: { value: 0, trend: '—', isPositiveTrend: false, label: 'Đang triển khai' },
          delayedRisk: { value: 0, trend: '—', isPositiveTrend: false, label: 'Quá hạn' },
          averageGrossMargin: { value: 'Chưa có dữ liệu', trend: '—', isPositiveTrend: false, label: 'Biên lợi nhuận TB' },
        },
        projects: [],
        progressOverview: {
          overallProgressPercent: null, onTrackPercent: null, delayedPercent: null,
          completedPercent: null, specialAttentionCount: 0,
          specialAttentionNote: 'Chưa có dự án nào',
        },
        financialSummary: {
          period: 'Tổng hợp hiện có', totalContractValue: null,
          totalContractFormatted: 'Chưa có dữ liệu hợp đồng', contractGrowthPercent: null,
          collectedAmount: null, collectedFormatted: 'Chưa có dữ liệu thu tiền', collectedGrowthPercent: null,
          receivableAmount: null, receivableFormatted: 'Chưa đối chiếu lịch thanh toán',
          actualProfit: null, actualProfitFormatted: 'Chưa có dữ liệu hạch toán', profitGrowthPercent: null,
          averageMarginPercent: null, averageMarginFormatted: 'Chưa đủ dữ liệu',
          averageMarginNote: 'Chưa đủ dữ liệu chi phí thực tế để tính lợi nhuận', costDataReliable: false,
        },
        actionAlerts: [],
        businessChainProgress: this.computeBusinessChainProgress([]),
        commercialAnalytics: {
          quotationCount: 0, acceptedQuotationCount: 0, quotationConversionRate: 0,
          totalQuotationValue: 0, totalContractValue: 0, collectedAmount: 0,
          receivableAmount: null, collectionRate: null,
        },
        deliveryQualityAnalytics: {
          totalPunchListItems: 0, openPunchListItems: 0, criticalErrorsCount: 0,
          siteDiaryEntriesCount: 0, handoverDossiersCount: 0, clientAcceptedHandoversCount: 0,
          qualityPassRate: null,
        },
        warrantyAnalytics: {
          activeCertificatesCount: null, totalTicketsCount: 0, openTicketsCount: 0,
          resolvedTicketsCount: 0, resolutionRate: null,
        },
      };
    }

    const portfolioProjects: PortfolioProjectItem[] = [];
    const actionAlerts: ActionAlertItem[] = [];

    let totalContractValue = 0;
    let totalCollectedAmount = 0;
    let totalQuotationCount = 0;
    let acceptedQuotationCount = 0;
    let totalQuotationValue = 0;

    let totalPunchListCount = 0;
    let openPunchListCount = 0;
    let criticalErrorsCount = 0;
    let siteDiaryCount = 0;
    let handoverDossiersCount = 0;
    let clientAcceptedHandoversCount = 0;

    let totalWarrantyTicketsCount = 0;
    let openWarrantyTicketsCount = 0;
    let resolvedWarrantyTicketsCount = 0;

    let delayedRiskCount = 0;
    let completedCount = 0;
    let inProgressCount = 0;

    const perProjectSnapshots: ProjectAnalyticalSnapshot[] = [];

    const [portfolioDesignSummaryRows, perProjectFetched] = await Promise.all([
      repo.listDesignRevisionPortfolioSummaries
        ? repo.listDesignRevisionPortfolioSummaries(tenantId, rawProjects.map((project) => project.id)).catch(() => null)
        : Promise.resolve(null),
      Promise.all(rawProjects.map(async (project) => {
        const [contractsWithPayments, quotations, productionOrders, punchList, diaries, handovers, warranty] = await Promise.all([
          repo.listContractsByProject(tenantId, project.id).then(async (contracts) => {
            const paymentsByContract = await Promise.all(
              contracts.map((c) => repo.listPaymentTransactions(tenantId, c.id))
            );
            return { contracts, paymentsByContract };
          }),
          repo.listQuotationsByProject(tenantId, project.id).catch(() => []),
          repo.listProductionOrderSummaries
            ? repo.listProductionOrderSummaries(tenantId, project.id)
            : repo.listProductionOrders(tenantId, project.id),
          repo.listPunchListItems(tenantId, project.id),
          repo.listSiteDiaries(tenantId, project.id),
          (async (): Promise<HandoverDossier[]> => {
            try {
              if (typeof repo.listHandoverDossiers === 'function') {
                return await repo.listHandoverDossiers(tenantId, project.id);
              }
              const single = await repo.getHandoverDossier(tenantId, project.id);
              return single ? [single] : [];
            } catch {
              return [];
            }
          })(),
          (async () => {
            try {
              const certsPromise =
                typeof repo.listWarrantyCertificates === 'function'
                  ? repo.listWarrantyCertificates(tenantId, project.id)
                  : Promise.resolve([]);
              const ticketsPromise = repo.listWarrantyTickets(tenantId, project.id);
              const [certs, tickets] = await Promise.all([certsPromise, ticketsPromise]);
              return { certsCount: certs.length, tickets };
            } catch {
              return { certsCount: 0, tickets: [] };
            }
          })(),
        ]);

        return {
          project,
          contracts: contractsWithPayments.contracts,
          paymentsByContract: contractsWithPayments.paymentsByContract,
          quotations,
          productionOrders,
          punchList,
          diaries,
          handovers,
          certsCount: warranty.certsCount,
          tickets: warranty.tickets,
        };
      })),
    ]);
    const portfolioDesignSummariesByProject = new Map<string, InteriorDesignPortfolioProjectSummary>(
      (portfolioDesignSummaryRows ?? []).map((summary) => [summary.projectId, summary]),
    );

    for (const fetched of perProjectFetched) {
      const { project, contracts, paymentsByContract, quotations, productionOrders, punchList, diaries, handovers, certsCount, tickets } = fetched;
      const designProjectSummary = portfolioDesignSummariesByProject.get(project.id);
      const designRevisionSummaries = designProjectSummary?.canReadDesign ? designProjectSummary.revisions : null;
      const approvedRevisions = designRevisionSummaries?.filter((revision) => revision.status === 'approved') ?? null;
      const latestApprovedRevision = approvedRevisions?.reduce<InteriorDesignRevisionPortfolioSummary | null>(
        (latest, revision) => !latest || revision.versionNumber > latest.versionNumber ? revision : latest,
        null,
      ) ?? null;
      const activeApprovedRevision = approvedRevisions?.find((revision) => revision.isActiveRevision) ?? null;
      const displayedApprovedRevision = activeApprovedRevision ?? latestApprovedRevision;
      const designRevisionDataStatus = designRevisionSummaries === null
        ? 'unavailable' as const
        : displayedApprovedRevision === null
        ? 'none' as const
        : 'available' as const;
      const technicalDrawingAssetCount = displayedApprovedRevision === null
        ? null
        : displayedApprovedRevision.assets.filter((asset) =>
            (TECHNICAL_DRAWING_ASSET_TYPES.has(asset.type) || ['dwg', 'dxf'].includes(
              asset.fileUrl.split(/[?#]/, 1)[0].split('/').pop()?.match(/\.([a-z0-9]{1,10})$/i)?.[1]?.toLowerCase() ?? ''
            )) &&
            asset.fileUrl.trim().length > 0
          ).length;
      // 1. Contracts & Payments
      let pContractVal = 0;
      let pCollectedVal = 0;

      contracts.forEach((c, idx) => {
        if (['signed', 'active', 'completed'].includes(c.status)) {
          pContractVal += (c.currentContractValue || c.baselineContractValue || 0);
        }
        const payments = paymentsByContract[idx] ?? [];
        for (const p of payments) {
          pCollectedVal += p.amount;
        }
      });

      totalContractValue += pContractVal;
      totalCollectedAmount += pCollectedVal;

      // 2. Quotations
      totalQuotationCount += quotations.length;
      for (const q of quotations) {
        totalQuotationValue += q.grandTotal;
        if (q.status === 'accepted') {
          acceptedQuotationCount++;
        }
      }

      // 3. Execution: Punch List & Site Diaries
      totalPunchListCount += punchList.length;
      let projectOpenPunchCount = 0;

      for (const pl of punchList) {
        if (pl.status !== 'verified' && pl.status !== 'rectified') {
          openPunchListCount++;
          projectOpenPunchCount++;
          if (pl.severity === 'critical') {
            criticalErrorsCount++;
          }
        }
      }

      siteDiaryCount += diaries.length;

      // 4. Delivery: Handover Dossiers
      handoverDossiersCount += handovers.length;
      for (const h of handovers) {
        if (h.clientAccepted) {
          clientAcceptedHandoversCount++;
        }
      }

      // 5. Warranty: Certificates & Tickets
      totalWarrantyTicketsCount += tickets.length;
      for (const t of tickets) {
        if (t.status === 'resolved' || t.status === 'closed') {
          resolvedWarrantyTicketsCount++;
        } else {
          openWarrantyTicketsCount++;
        }
      }

      // Stage & Progress Derivation via canonical Intermediate Progress Aggregator
      const projectSnapshot = InteriorProjectProgressAggregatorService.computeProjectSnapshot({
        project,
        approvedDesignRevisions: approvedRevisions?.length ?? 0,
        totalDesignRevisions: designRevisionSummaries?.length ?? 0,
        quotations,
        contracts,
        payments: paymentsByContract.flat(),
        productionOrders,
        siteDiaries: diaries,
        punchList,
        handovers,
        warrantyCertificatesCount: certsCount,
        warrantyTickets: tickets,
      });
      perProjectSnapshots.push(projectSnapshot);

      const { stage, stageLabel, stageBadgeClass, progressPercent } = projectSnapshot;

      // Schedule & Risk Evaluation
      const targetDateStr = project.targetCompletionDate;
      const targetTime = targetDateStr ? new Date(targetDateStr).getTime() : 0;
      const now = Date.now();
      const daysRemaining = targetTime > 0 && Number.isFinite(targetTime)
        ? Math.ceil((targetTime - now) / (1000 * 3600 * 24))
        : null;

      let scheduleStatus: ScheduleHealth = 'unknown';
      let scheduleStatusLabel = 'Chưa đối chiếu tiến độ thực tế';
      let scheduleStatusClass = 'text-slate-500 dark:text-slate-400';
      let isDeadlineUrgent = false;

      const projectStatus = String(project.status);
      if (projectStatus === 'completed') {
        completedCount++;
        scheduleStatusLabel = 'Đã hoàn thành';
      } else if (projectStatus === 'cancelled') {
        scheduleStatusLabel = 'Dự án đã hủy';
      } else if (projectStatus === 'handover' || projectStatus === 'warranty') {
        scheduleStatusLabel = projectStatus === 'warranty' ? 'Đang bảo hành' : 'Đang bàn giao';
      } else if (projectStatus === 'delayed' || (daysRemaining !== null && daysRemaining < 0)) {
        scheduleStatus = 'delayed';
        scheduleStatusLabel = daysRemaining !== null && daysRemaining < 0
          ? `Quá hạn ${Math.abs(daysRemaining)} ngày`
          : 'Được đánh dấu chậm tiến độ';
        scheduleStatusClass = 'text-rose-600 dark:text-rose-400 font-semibold';
        delayedRiskCount++;
        isDeadlineUrgent = true;

        actionAlerts.push({
          id: `alert-delay-${project.id}`,
          type: 'critical',
          title: `Dự án ${project.name}: cần rà soát hạn hoàn thành hoặc trạng thái chậm tiến độ`,
          timeAgo: 'Gần đây',
          relatedProjectId: project.id,
          actionUrl: `/dashboard/interior/projects/${project.id}`,
        });
      } else if (daysRemaining !== null && daysRemaining <= 7) {
        isDeadlineUrgent = true;
      }

      if (projectOpenPunchCount > 0) {
        actionAlerts.push({
          id: `alert-qc-${project.id}`,
          type: 'warning',
          title: `Dự án ${project.name}: còn ${projectOpenPunchCount} hạng mục QC cần xác nhận`,
          timeAgo: 'Gần đây',
          relatedProjectId: project.id,
          actionUrl: `/dashboard/interior/qc-handover?projectId=${encodeURIComponent(project.id)}`,
        });
      }

      portfolioProjects.push({
        id: project.id,
        code: project.code,
        name: project.name,
        customerName: project.customerName || 'Chưa liên kết khách hàng',
        customerSegment: project.projectType || 'Chưa phân loại',
        leadArchitect: project.leadArchitectName || 'Chưa phân công',
        leadArchitectAvatar: null,
        stage,
        stageLabel,
        stageBadgeClass,
        progressPercent,
        scheduleStatus,
        scheduleStatusLabel,
        scheduleStatusClass,
        deadlineDate: targetDateStr || '—',
        daysRemaining,
        daysRemainingLabel: daysRemaining === null ? 'Chưa có hạn hoàn thành'
          : daysRemaining < 0 ? `Quá hạn ${Math.abs(daysRemaining)} ngày` : `Còn ${daysRemaining} ngày`,
        isDeadlineUrgent,
        daysRemainingClass: isDeadlineUrgent ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-slate-500 dark:text-slate-400',
        contractValue: pContractVal > 0 ? pContractVal : null,
        contractValueFormatted: pContractVal > 0 ? this.formatVND(pContractVal) : 'Chưa có dữ liệu hợp đồng',
        estimatedBudget: project.estimatedBudget ?? null,
        estimatedBudgetFormatted: project.estimatedBudget == null ? 'Chưa có ngân sách dự kiến' : this.formatVND(project.estimatedBudget),
        grossMarginPercent: null,
        grossMarginFormatted: 'Chưa đủ dữ liệu chi phí thực tế',
        nextAction: 'Chưa có công việc được ghi nhận',
        imageUrl: null,
        approvedRevisionNumber: displayedApprovedRevision?.versionNumber ?? null,
        approvedRevisionIsActive: displayedApprovedRevision ? activeApprovedRevision !== null : null,
        designRevisionDataStatus,
        technicalDrawingAssetCount,
      });
    }

    inProgressCount = rawProjects.filter((project) => !['completed', 'warranty', 'cancelled'].includes(project.status)).length;
    const hasPortfolio = portfolioProjects.length > 0;

    const kpis: PortfolioKPIs = {
      totalProjects: {
        value: rawProjects.length,
        trend: 'Thực tế',
        isPositiveTrend: true,
        label: 'Tổng dự án',
      },
      inProgress: {
        value: inProgressCount,
        trend: 'Thực tế',
        isPositiveTrend: true,
        label: 'Đang triển khai',
      },
      delayedRisk: {
        value: delayedRiskCount,
        trend: delayedRiskCount > 0 ? 'Cần xử lý' : 'Chưa đối chiếu tiến độ',
        isPositiveTrend: delayedRiskCount === 0,
        label: 'Quá hạn hoàn thành',
      },
      averageGrossMargin: {
        value: 'Chờ hạch toán',
        trend: 'N/A',
        isPositiveTrend: true,
        label: 'Biên lợi nhuận TB',
      },
    };

    const totalPortfolioProjects = portfolioProjects.length;
    const trackedProgressValues = portfolioProjects
      .map((p) => p.progressPercent)
      .filter((value): value is number => value !== null);
    const overallProgressPercent = trackedProgressValues.length > 0
      ? Math.round(trackedProgressValues.reduce((sum, value) => sum + value, 0) / trackedProgressValues.length)
      : null;

    const progressOverview: ProgressOverviewSummary = {
      overallProgressPercent,
      onTrackPercent: hasPortfolio && trackedProgressValues.length > 0
        ? Math.max(0, Math.round(((totalPortfolioProjects - delayedRiskCount - completedCount) / totalPortfolioProjects) * 100))
        : null,
      delayedPercent: hasPortfolio ? Math.round((delayedRiskCount / totalPortfolioProjects) * 100) : null,
      completedPercent: hasPortfolio ? Math.round((completedCount / totalPortfolioProjects) * 100) : null,
      specialAttentionCount: delayedRiskCount,
      specialAttentionNote: delayedRiskCount > 0
        ? `Có ${delayedRiskCount} dự án cần theo dõi đặc biệt`
        : trackedProgressValues.length > 0
        ? 'Tiến độ các dự án đang được theo dõi từ cột mốc thực tế'
        : 'Chưa có đủ dữ liệu tiến độ thực tế để kết luận rủi ro',
    };

    const financialSummary: FinancialOverviewSummary = {
      period: 'Toàn thời gian',
      totalContractValue: totalContractValue > 0 ? totalContractValue : null,
      totalContractFormatted: totalContractValue > 0 ? this.formatVND(totalContractValue) : 'Chưa có dữ liệu hợp đồng',
      contractGrowthPercent: null,
      collectedAmount: totalCollectedAmount,
      collectedFormatted: this.formatVND(totalCollectedAmount),
      collectedGrowthPercent: null,
      receivableAmount: null,
      receivableFormatted: 'Chưa đối chiếu lịch thanh toán',
      costDataReliable: false,
      actualProfit: null,
      actualProfitFormatted: 'Chờ hạch toán chi phí',
      profitGrowthPercent: null,
      averageMarginPercent: null,
      averageMarginFormatted: 'N/A',
      averageMarginNote: 'Chưa đủ dữ liệu chi phí thực tế để tính lợi nhuận',
    };

    const businessChainProgress = this.computeBusinessChainProgress(portfolioProjects, perProjectSnapshots);

    const commercialAnalytics: CommercialAnalyticsSummary = {
      quotationCount: totalQuotationCount,
      acceptedQuotationCount,
      quotationConversionRate: totalQuotationCount > 0 ? Math.round((acceptedQuotationCount / totalQuotationCount) * 100) : 0,
      totalQuotationValue,
      totalContractValue,
      collectedAmount: totalCollectedAmount,
      receivableAmount: null,
      collectionRate: null,
    };

    const deliveryQualityAnalytics: DeliveryQualityAnalyticsSummary = {
      totalPunchListItems: totalPunchListCount,
      openPunchListItems: openPunchListCount,
      criticalErrorsCount,
      siteDiaryEntriesCount: siteDiaryCount,
      handoverDossiersCount,
      clientAcceptedHandoversCount,
      qualityPassRate: null,
    };

    const warrantyAnalytics: WarrantyAnalyticsSummary = {
      activeCertificatesCount: null,
      totalTicketsCount: totalWarrantyTicketsCount,
      openTicketsCount: openWarrantyTicketsCount,
      resolvedTicketsCount: resolvedWarrantyTicketsCount,
      resolutionRate: totalWarrantyTicketsCount > 0 ? Math.round((resolvedWarrantyTicketsCount / totalWarrantyTicketsCount) * 100) : null,
    };

    return {
      kpis,
      projects: portfolioProjects,
      progressOverview,
      financialSummary,
      actionAlerts,
      businessChainProgress,
      commercialAnalytics,
      deliveryQualityAnalytics,
      warrantyAnalytics,
    };
  }

  /**
   * Reports multi-period business chain progress across the 4 key stages
   * computed from persisted project snapshots (no fake fallback values).
   */
  public computeBusinessChainProgress(
    projects: PortfolioProjectItem[],
    snapshots?: ProjectAnalyticalSnapshot[],
  ): BusinessChainProgressOverview {
    const trackedSnapshots = (snapshots ?? []).filter((s) => s.progressPercent !== null);
    const stageAvg = (key: 'design' | 'commercial' | 'production' | 'handover'): number | null => {
      if (trackedSnapshots.length === 0) return null;
      const sum = trackedSnapshots.reduce((acc, s) => {
        const milestone = s.milestones.find((m) => m.key === key);
        return acc + (milestone ? Math.round((milestone.earnedPercent / milestone.weightPercent) * 100) : 0);
      }, 0);
      return Math.round(sum / trackedSnapshots.length);
    };

    const overallAvg = trackedSnapshots.length > 0
      ? Math.round(
          trackedSnapshots.reduce((acc, s) => acc + (s.progressPercent ?? 0), 0) /
            trackedSnapshots.length,
        )
      : null;

    const hasTrackedData = trackedSnapshots.length > 0;
    const makePeriod = (periodKey: BusinessChainPeriodKey, periodLabel: string) => ({
      periodKey,
      periodLabel,
      stages: [
        { key: 'design' as const, label: 'Thiết kế', percent: stageAvg('design') },
        { key: 'commercial' as const, label: 'Thương mại', percent: stageAvg('commercial') },
        { key: 'production' as const, label: 'Sản xuất', percent: stageAvg('production') },
        { key: 'handover' as const, label: 'Bàn giao', percent: stageAvg('handover') },
      ],
      overallPercent: overallAvg,
      statusLabel: hasTrackedData
        ? `Tổng hợp từ ${trackedSnapshots.length} dự án có dữ liệu cột mốc`
        : 'Chưa có dữ liệu tiến độ thực tế theo công đoạn',
    });

    return {
      defaultPeriod: 'this_month',
      periods: {
        this_month: makePeriod('this_month', 'Tháng này'),
        last_month: makePeriod('last_month', 'Tháng trước'),
        this_quarter: makePeriod('this_quarter', 'Quý này'),
        all: makePeriod('all', 'Toàn bộ thời gian'),
      },
    };
  }
}
