/**
 * Bella Interior OS — Canonical Production & Workshop Analytics Types
 *
 * Interior production tracking read model. Missing measurements stay unavailable.
 * Enforces Zero UI Calculation: All values, percentages, SVG coordinates,
 * badge styles, and labels are computed server-side in the Canonical Domain Service.
 *
 * @module src/products/bella-interior/domain/production-overview.types
 */

import type { OperationalStatusHistoryEntry } from '../lib/operational-audit-trail';

export interface ProductionProjectHeader {
  id: string;
  code: string;
  name: string;
  selectorLabel: string;
  clientName: string;
  status: string;
  statusLabel: string;
}

export interface ProductionArchitectureNotice {
  title: string;
  description: string;
  bridgeBadgeLabel: string;
  documentationUrl?: string;
}

export interface ProductionKpiItem {
  rawValue: number;
  formattedValue: string;
  label: string;
  trendLabel: string;
  trendDirection: 'up' | 'down';
  trendColorClass: string;
  iconName: string;
  iconClass: string;
  bgClass: string;
  sparklineSvgPath: string;
}

export interface ProductionKpis {
  totalOrders: ProductionKpiItem;
  inProductionOrders: ProductionKpiItem;
  completedOrders: ProductionKpiItem;
  needsAttentionOrders: ProductionKpiItem;
}

export interface ProductionWorkflowStage {
  stageNumber: number;
  key: string;
  label: string;
  status: 'completed' | 'in_progress' | 'pending';
  statusBadge?: string;
  iconName: string;
  iconBgClass: string;
  iconColorClass: string;
  borderClass: string;
  itemCount: number;
}

export interface StageEfficiencyItem {
  stageName: string;
  percentage: number;
  percentageFormatted: string;
  barColor: string;
}

export interface ProductionEfficiencyMetrics {
  unavailableReason?: string;
  title: string;
  overallRate: number | null;
  overallRateFormatted: string;
  overallRateLabel: string;
  trendLabel: string;
  trendColorClass: string;
  donutDashArray: string;
  donutDashOffset: string;
  stages: StageEfficiencyItem[];
}

export interface ProductionTimelinePoint {
  dayLabel: string;
  plannedPercent: number;
  actualPercent: number;
  plannedPercentFormatted: string;
  actualPercentFormatted: string;
  xCoord: number;
  yPlannedCoord: number;
  yActualCoord: number;
}

export interface ProductionTimelineChart {
  unavailableReason?: string;
  title: string;
  range: string;
  availableRanges: string[];
  yAxisLabels: string[];
  legendPlanned: string;
  legendActual: string;
  points: ProductionTimelinePoint[];
  plannedSvgPath: string;
  actualSvgPath: string;
}

export type ProductionOrderStatus = 'order_released' | 'in_production' | 'partially_packed'
  | 'ready_for_dispatch' | 'dispatched' | 'completed' | 'manufacturing_completed' | 'cancelled' | 'unknown';

export interface ProductionOrderTableRow {
  sourceKind?: 'manufacturing';
  id: string;
  recordId: string;
  isDelayed: boolean;
  workshopManagerName: string | null;
  project: string;
  roomCategory: string;
  currentStageName: string;
  progressPercent: number | null;
  progressFormatted: string;
  progressBarColor: string;
  deadlineFormatted: string;
  status: ProductionOrderStatus;
  statusLabel: string;
  statusBadgeClass: string;
  actionMenuOptions: string[];
  createdAt?: string | null;
  createdByName?: string | null;
  startedAt?: string | null;
  startedByName?: string | null;
  completedAt?: string | null;
  completedByName?: string | null;
  executionDuration?: string | null;
  statusHistory?: readonly OperationalStatusHistoryEntry[];
}

export interface ProductionFilterTab {
  id: string;
  label: string;
  count: number;
  active: boolean;
}

export interface ProductionAlertItem {
  id: string;
  severity: 'danger' | 'warning' | 'info';
  message: string;
  timeFormatted: string;
  iconType: 'circle-alert' | 'triangle-alert' | 'info';
  iconClass: string;
}

export interface WorkshopCapacityItem {
  workshopName: string;
  capacityPercent: number;
  capacityFormatted: string;
  barColor: string;
  heightPercent: number;
}

export interface ProductionOverviewResponse {
  realtimeScope: { tenantId: string; projectId: string | null };
  projectHeader: ProductionProjectHeader;
  availableProjects: Array<{ id: string; label: string; code: string }>;
  architectureNotice: ProductionArchitectureNotice;
  kpis: ProductionKpis;
  workflowStages: ProductionWorkflowStage[];
  efficiencyMetrics: ProductionEfficiencyMetrics;
  timelineChart: ProductionTimelineChart;
  ordersTable: {
    title: string;
    searchPlaceholder: string;
    filterLabel: string;
    tabs: ProductionFilterTab[];
    headers: string[];
    rows: ProductionOrderTableRow[];
  };
  alerts: {
    title: string;
    viewAllLabel: string;
    items: ProductionAlertItem[];
  };
  workshopCapacities: {
    unavailableReason?: string;
    title: string;
    detailLabel: string;
    yAxisLabels: string[];
    workshops: WorkshopCapacityItem[];
  };
}

