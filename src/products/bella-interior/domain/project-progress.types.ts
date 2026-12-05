import type { ProjectStage } from './portfolio-overview.types';

export type ProjectStageMilestoneKey =
  | 'design'
  | 'commercial'
  | 'production'
  | 'installation'
  | 'handover';

export interface ProjectMilestoneEvidence {
  readonly key: ProjectStageMilestoneKey;
  readonly label: string;
  readonly weightPercent: number;
  readonly earnedPercent: number;
  readonly completed: boolean;
  readonly inProgress: boolean;
  readonly evidenceSummary: string;
}

export interface ProjectAnalyticalEvidenceCounts {
  readonly approvedDesignRevisions: number;
  readonly totalDesignRevisions: number;
  readonly acceptedQuotations: number;
  readonly signedContracts: number;
  readonly productionOrdersTotal: number;
  readonly productionOrdersCompleted: number;
  readonly siteDiaries: number;
  readonly openPunchList: number;
  readonly criticalPunchList: number;
  readonly handoverDossiers: number;
  readonly acceptedHandovers: number;
  readonly warrantyCertificates: number;
  readonly openWarrantyTickets: number;
}

export interface ProjectAnalyticalSnapshot {
  readonly projectId: string;
  readonly code: string;
  readonly name: string;
  readonly projectStatus: string;
  readonly stage: ProjectStage;
  readonly stageLabel: string;
  readonly stageBadgeClass: string;
  readonly progressPercent: number | null;
  readonly hasVerifiedProgress: boolean;
  readonly milestones: readonly ProjectMilestoneEvidence[];
  readonly evidenceCounts: ProjectAnalyticalEvidenceCounts;
  readonly financials: {
    readonly contractValue: number | null;
    readonly collectedAmount: number | null;
    readonly collectionRatePercent: number | null;
  };
}

export interface BusinessChainStageSnapshot {
  readonly key: 'design' | 'commercial' | 'production' | 'handover';
  readonly label: string;
  readonly percent: number | null;
}

export interface PortfolioAnalyticalSnapshot {
  readonly tenantId: string;
  readonly generatedAt: string;
  readonly projectCount: number;
  readonly trackedProjectCount: number;
  readonly overallProgressPercent: number | null;
  readonly projects: readonly ProjectAnalyticalSnapshot[];
  readonly businessChain: {
    readonly designPercent: number | null;
    readonly commercialPercent: number | null;
    readonly productionPercent: number | null;
    readonly handoverPercent: number | null;
    readonly overallPercent: number | null;
  };
}
