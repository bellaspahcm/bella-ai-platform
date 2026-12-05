import type { IInteriorRepository } from '../repositories/interior-repository.interface';
import type { InteriorProject } from '../domain/design-specification/types';
import type { InteriorContract, InteriorQuotation } from '../domain/commercial-costing/types';
import type { PaymentTransaction } from '../domain/commercial-costing/contract.types';
import type { ProductionOrder } from '../domain/manufacturing-install/types';
import type {
  HandoverDossier,
  QCPunchListItem,
  SiteDiaryEntry,
  WarrantyServiceTicket,
} from '../domain/delivery-aftercare/types';
import type { ProjectStage } from '../domain/portfolio-overview.types';
import type {
  PortfolioAnalyticalSnapshot,
  ProjectAnalyticalSnapshot,
  ProjectMilestoneEvidence,
} from '../domain/project-progress.types';
import { TenantIsolationViolationError } from '../domain/errors';

export interface ProjectProgressInput {
  readonly project: InteriorProject;
  readonly approvedDesignRevisions: number;
  readonly totalDesignRevisions: number;
  readonly quotations: readonly InteriorQuotation[];
  readonly contracts: readonly InteriorContract[];
  readonly payments: readonly PaymentTransaction[];
  readonly productionOrders: readonly ProductionOrder[];
  readonly siteDiaries: readonly SiteDiaryEntry[];
  readonly punchList: readonly QCPunchListItem[];
  readonly handovers: readonly HandoverDossier[];
  readonly warrantyCertificatesCount: number;
  readonly warrantyTickets: readonly WarrantyServiceTicket[];
  readonly includeFinancials?: boolean;
}

const COMPLETED_PRODUCTION_STATUSES = new Set([
  'completed',
  'manufacturing_completed',
  'dispatched',
  'ready_for_dispatch',
]);

const STAGE_STYLES: Record<ProjectStage, { label: string; badgeClass: string }> = {
  design: {
    label: 'Thiết kế',
    badgeClass:
      'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800',
  },
  production: {
    label: 'Sản xuất',
    badgeClass:
      'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800',
  },
  installation: {
    label: 'Lắp đặt',
    badgeClass:
      'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800',
  },
  handover: {
    label: 'Bàn giao',
    badgeClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800',
  },
};

function avgOrNull(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const total = values.reduce((acc, v) => acc + v, 0);
  return Math.round(total / values.length);
}

/**
 * Intermediate Analytics & Progress Engine.
 *
 * Single source of truth for deriving verified project stage, milestone progress,
 * and cross-module operational metrics directly from persisted DB facts.
 * Never fabricates fallback percentages when no operational records exist.
 */
export class InteriorProjectProgressAggregatorService {
  public static computeProjectSnapshot(input: ProjectProgressInput): ProjectAnalyticalSnapshot {
    const {
      project,
      approvedDesignRevisions,
      totalDesignRevisions,
      quotations,
      contracts,
      payments,
      productionOrders,
      siteDiaries,
      punchList,
      handovers,
      warrantyCertificatesCount,
      warrantyTickets,
      includeFinancials = true,
    } = input;

    const projectStatus = String(project.status || '');
    const acceptedQuotations = quotations.filter((q) => q.status === 'accepted').length;
    const signedContracts = contracts.filter((c) =>
      ['signed', 'active', 'completed'].includes(c.status),
    );
    const productionOrdersTotal = productionOrders.length;
    const productionOrdersCompleted = productionOrders.filter((o) =>
      COMPLETED_PRODUCTION_STATUSES.has(o.status),
    ).length;
    const acceptedHandovers = handovers.filter((h) => h.clientAccepted).length;
    const openPunchList = punchList.filter(
      (pl) => pl.status !== 'verified' && pl.status !== 'rectified',
    );
    const criticalPunchList = openPunchList.filter((pl) => pl.severity === 'critical').length;
    const openWarrantyTickets = warrantyTickets.filter(
      (t) => t.status !== 'resolved' && t.status !== 'closed',
    ).length;

    // 1. Derive operational Stage: respect explicit execution statuses first,
    // otherwise derive from the highest verified persisted milestone.
    let stage: ProjectStage = 'design';
    let stageLabel = STAGE_STYLES.design.label;
    let stageBadgeClass = STAGE_STYLES.design.badgeClass;

    if (
      projectStatus === 'completed' ||
      projectStatus === 'warranty' ||
      projectStatus === 'handover'
    ) {
      stage = 'handover';
      stageLabel =
        projectStatus === 'completed'
          ? 'Hoàn thành'
          : projectStatus === 'warranty'
          ? 'Bảo hành'
          : 'Bàn giao';
      stageBadgeClass = STAGE_STYLES.handover.badgeClass;
    } else if (projectStatus === 'installing') {
      stage = 'installation';
      stageLabel = STAGE_STYLES.installation.label;
      stageBadgeClass = STAGE_STYLES.installation.badgeClass;
    } else if (projectStatus === 'in_production') {
      stage = 'production';
      stageLabel = STAGE_STYLES.production.label;
      stageBadgeClass = STAGE_STYLES.production.badgeClass;
    } else if (acceptedHandovers > 0 || handovers.length > 0) {
      stage = 'handover';
      stageLabel = STAGE_STYLES.handover.label;
      stageBadgeClass = STAGE_STYLES.handover.badgeClass;
    } else if (siteDiaries.length > 0) {
      stage = 'installation';
      stageLabel = STAGE_STYLES.installation.label;
      stageBadgeClass = STAGE_STYLES.installation.badgeClass;
    } else if (productionOrdersTotal > 0) {
      stage = 'production';
      stageLabel = STAGE_STYLES.production.label;
      stageBadgeClass = STAGE_STYLES.production.badgeClass;
    }

    // 2. Compute 5 verifiable milestone gates (20% each)
    const isCompleted = projectStatus === 'completed';

    const designEarned = approvedDesignRevisions > 0 || isCompleted ? 20 : 0;
    const commercialEarned =
      signedContracts.length > 0 || isCompleted ? 20 : acceptedQuotations > 0 ? 10 : 0;
    const productionEarned =
      isCompleted ||
      (productionOrdersTotal > 0 && productionOrdersCompleted === productionOrdersTotal)
        ? 20
        : productionOrdersTotal > 0 || projectStatus === 'in_production'
        ? 10
        : 0;
    const installationEarned =
      isCompleted || acceptedHandovers > 0 || projectStatus === 'handover' || projectStatus === 'warranty'
        ? 20
        : siteDiaries.length > 0 || projectStatus === 'installing'
        ? 10
        : 0;
    const handoverEarned =
      isCompleted || acceptedHandovers > 0
        ? 20
        : handovers.length > 0 || projectStatus === 'handover' || projectStatus === 'warranty'
        ? 10
        : 0;

    const milestones: ProjectMilestoneEvidence[] = [
      {
        key: 'design',
        label: 'Thiết kế & Hồ sơ kỹ thuật',
        weightPercent: 20,
        earnedPercent: designEarned,
        completed: designEarned === 20,
        inProgress: designEarned === 0 && totalDesignRevisions > 0,
        evidenceSummary:
          approvedDesignRevisions > 0
            ? `${approvedDesignRevisions} revision đã duyệt`
            : totalDesignRevisions > 0
            ? `${totalDesignRevisions} revision đang xử lý`
            : 'Chưa có revision',
      },
      {
        key: 'commercial',
        label: 'Báo giá & Hợp đồng',
        weightPercent: 20,
        earnedPercent: commercialEarned,
        completed: commercialEarned === 20,
        inProgress: commercialEarned === 10,
        evidenceSummary:
          signedContracts.length > 0
            ? `${signedContracts.length} hợp đồng đã ký`
            : acceptedQuotations > 0
            ? `${acceptedQuotations} báo giá đã duyệt`
            : 'Chưa có hợp đồng ký',
      },
      {
        key: 'production',
        label: 'Sản xuất xưởng',
        weightPercent: 20,
        earnedPercent: productionEarned,
        completed: productionEarned === 20,
        inProgress: productionEarned === 10,
        evidenceSummary:
          productionOrdersTotal > 0
            ? `${productionOrdersCompleted}/${productionOrdersTotal} lệnh hoàn thành`
            : projectStatus === 'in_production'
            ? 'Đang ở giai đoạn sản xuất'
            : 'Chưa phát lệnh sản xuất',
      },
      {
        key: 'installation',
        label: 'Thi công & Lắp đặt',
        weightPercent: 20,
        earnedPercent: installationEarned,
        completed: installationEarned === 20,
        inProgress: installationEarned === 10,
        evidenceSummary:
          siteDiaries.length > 0
            ? `${siteDiaries.length} nhật ký công trình`
            : installationEarned === 20
            ? 'Đã qua giai đoạn lắp đặt'
            : 'Chưa ghi nhận thi công',
      },
      {
        key: 'handover',
        label: 'Nghiệm thu & Bàn giao',
        weightPercent: 20,
        earnedPercent: handoverEarned,
        completed: handoverEarned === 20,
        inProgress: handoverEarned === 10,
        evidenceSummary:
          acceptedHandovers > 0
            ? `${acceptedHandovers} biên bản đã nghiệm thu`
            : handovers.length > 0
            ? `${handovers.length} hồ sơ chờ xác nhận`
            : 'Chưa bàn giao',
      },
    ];

    const hasAnyPersistedMilestone =
      approvedDesignRevisions > 0 ||
      acceptedQuotations > 0 ||
      signedContracts.length > 0 ||
      productionOrdersTotal > 0 ||
      siteDiaries.length > 0 ||
      handovers.length > 0 ||
      ['in_production', 'installing', 'handover', 'completed', 'warranty'].includes(projectStatus);

    const progressPercent = hasAnyPersistedMilestone
      ? Math.min(
          100,
          milestones.reduce((sum, item) => sum + item.earnedPercent, 0),
        )
      : null;

    // 3. Financials
    let contractValue: number | null = null;
    let collectedAmount: number | null = null;
    let collectionRatePercent: number | null = null;
    if (includeFinancials) {
      const totalContract = signedContracts.reduce(
        (sum, c) => sum + (c.currentContractValue || c.baselineContractValue || 0),
        0,
      );
      const totalCollected = payments.reduce((sum, p) => sum + p.amount, 0);
      contractValue = totalContract > 0 ? totalContract : null;
      collectedAmount = totalCollected > 0 ? totalCollected : null;
      collectionRatePercent =
        totalContract > 0 ? Math.min(100, Math.round((totalCollected / totalContract) * 100)) : null;
    }

    return {
      projectId: project.id,
      code: project.code,
      name: project.name,
      projectStatus,
      stage,
      stageLabel,
      stageBadgeClass,
      progressPercent,
      hasVerifiedProgress: progressPercent !== null,
      milestones,
      evidenceCounts: {
        approvedDesignRevisions,
        totalDesignRevisions,
        acceptedQuotations,
        signedContracts: signedContracts.length,
        productionOrdersTotal,
        productionOrdersCompleted,
        siteDiaries: siteDiaries.length,
        openPunchList: openPunchList.length,
        criticalPunchList,
        handoverDossiers: handovers.length,
        acceptedHandovers,
        warrantyCertificates: warrantyCertificatesCount,
        openWarrantyTickets,
      },
      financials: {
        contractValue,
        collectedAmount,
        collectionRatePercent,
      },
    };
  }

  public static async buildTenantSnapshot(
    tenantId: string,
    repo: IInteriorRepository,
    options?: {
      readonly projectId?: string;
      readonly includeFinancials?: boolean;
    },
  ): Promise<PortfolioAnalyticalSnapshot> {
    if (!tenantId) {
      throw new TenantIsolationViolationError('Tenant ID is required to build analytical snapshot');
    }

    const includeFinancials = options?.includeFinancials ?? true;
    const allProjects = await repo.listProjects(tenantId);
    const targetProjects = options?.projectId
      ? allProjects.filter((p) => p.id === options.projectId || p.code === options.projectId)
      : allProjects;

    const designSummaries = repo.listDesignRevisionPortfolioSummaries
      ? await repo
          .listDesignRevisionPortfolioSummaries(
            tenantId,
            targetProjects.map((p) => p.id),
          )
          .catch(() => [])
      : [];
    const designMap = new Map(designSummaries.map((item) => [item.projectId, item]));

    const snapshots = await Promise.all(
      targetProjects.map(async (project) => {
        const [quotations, contracts, productionOrders, siteDiaries, punchList, handovers, certs, tickets] =
          await Promise.all([
            repo.listQuotationsByProject(tenantId, project.id).catch(() => []),
            repo.listContractsByProject(tenantId, project.id).catch(() => []),
            typeof repo.listProductionOrders === 'function'
              ? repo.listProductionOrders(tenantId, project.id).catch(() => [])
              : Promise.resolve([]),
            repo.listSiteDiaries(tenantId, project.id).catch(() => []),
            repo.listPunchListItems(tenantId, project.id).catch(() => []),
            typeof repo.listHandoverDossiers === 'function'
              ? repo.listHandoverDossiers(tenantId, project.id).catch(() => [])
              : repo
                  .getHandoverDossier(tenantId, project.id)
                  .then((d) => (d ? [d] : []))
                  .catch(() => []),
            typeof repo.listWarrantyCertificates === 'function'
              ? repo.listWarrantyCertificates(tenantId, project.id).catch(() => [])
              : Promise.resolve([]),
            repo.listWarrantyTickets(tenantId, project.id).catch(() => []),
          ]);

        const payments = includeFinancials
          ? (
              await Promise.all(
                contracts.map((c) => repo.listPaymentTransactions(tenantId, c.id).catch(() => [])),
              )
            ).flat()
          : [];

        const designSummary = designMap.get(project.id);
        const totalDesignRevisions = designSummary?.canReadDesign ? designSummary.revisions.length : 0;
        const approvedDesignRevisions = designSummary?.canReadDesign
          ? designSummary.revisions.filter((r) => r.status === 'approved').length
          : 0;

        return this.computeProjectSnapshot({
          project,
          approvedDesignRevisions,
          totalDesignRevisions,
          quotations,
          contracts,
          payments,
          productionOrders,
          siteDiaries,
          punchList,
          handovers,
          warrantyCertificatesCount: certs.length,
          warrantyTickets: tickets,
          includeFinancials,
        });
      }),
    );

    const tracked = snapshots.filter((s) => s.progressPercent !== null);
    const overallProgressPercent = avgOrNull(
      tracked.map((s) => s.progressPercent as number),
    );

    const stageCompletion = (key: 'design' | 'commercial' | 'production' | 'handover') =>
      avgOrNull(
        tracked.map((s) => {
          const m = s.milestones.find((item) => item.key === key);
          return m ? Math.round((m.earnedPercent / m.weightPercent) * 100) : 0;
        }),
      );

    return {
      tenantId,
      generatedAt: new Date().toISOString(),
      projectCount: snapshots.length,
      trackedProjectCount: tracked.length,
      overallProgressPercent,
      projects: snapshots,
      businessChain: {
        designPercent: stageCompletion('design'),
        commercialPercent: stageCompletion('commercial'),
        productionPercent: stageCompletion('production'),
        handoverPercent: stageCompletion('handover'),
        overallPercent: overallProgressPercent,
      },
    };
  }
}
