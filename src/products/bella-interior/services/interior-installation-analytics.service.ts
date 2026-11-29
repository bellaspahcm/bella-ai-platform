/**
 * Bella Interior OS — Canonical Site Operations & Installation Analytics Service
 *
 * Source of Truth for Site Operations & Installation Dashboard:
 * - Room-by-room installation status & progress tracking
 * - Top-level KPI counts (Total, Installing, Completed, Attention)
 * - Overall project installation progress (40%)
 * - 7-day Gantt timeline chart with pre-computed span coordinates
 * - Alerts & Recent Activity log
 * - Quick action navigation cards
 *
 * Enforces Zero UI Calculation — all numbers, formatted percentages,
 * Gantt coordinate spans, badge styles, and colors are computed here.
 * The UI component is purely presentational.
 *
 * @module src/products/bella-interior/services/interior-installation-analytics.service
 */

import type {
  InstallationOverviewResponse,
  InstallationProjectHeader,
  InstallationKpis,
  InstallationKpiItem,
  RoomInstallationCard,
  RoomInstallationStatus,
  TimelineDayColumn,
  TimelineGanttRow,
  TimelineRangeKey,
  InstallationTimelineChart,
  InstallationAlertActivityItem,
  InstallationQuickActionCard,
  InstallationAuditTrail,
  InstallationAuditStatusEntry,
} from '../domain/installation-overview.types';

export interface ProjectAnalyticsProjectRow {
  id: string;
  code: string;
  name: string;
  status: string;
  createdAt?: string | null;
  leadArchitectName?: string | null;
}

export interface ProjectAnalyticsRoomRow {
  id: string;
  roomZoneId: string | null;
  roomZoneName: string | null;
  status: string;
  installerTeamLeader: string | null;
  progressPercent: number;
  targetInstallDate: string | null;
  completedDate: string | null;
}

export interface ProjectAnalyticsPlanRow {
  id: string;
  planNumber: string;
  siteSupervisorName: string | null;
  scheduledStartDate: string | null;
  scheduledEndDate: string | null;
  overallProgressPercent: number;
  rooms: ProjectAnalyticsRoomRow[];
}

export interface ProjectAnalyticsDiaryRow {
  id: string;
  date: string;
  supervisorName: string;
  activitiesCompleted: string[];
  issuesEncountered: string[];
  photoUrls?: string[];
  legacyPhotoCount?: number;
  createdAt?: string | null;
}

export interface ProjectInstallationAnalyticsInput {
  project: ProjectAnalyticsProjectRow | null;
  availableProjects: Array<{ id: string; label: string; code: string }>;
  plans: ProjectAnalyticsPlanRow[];
  diaries: ProjectAnalyticsDiaryRow[];
  range?: TimelineRangeKey;
  todayIso?: string;
}

export class InteriorInstallationAnalyticsService {
  // ─── Helpers ────────────────────────────────────────────────────────────

  private static formatTwoDigits(value: number): string {
    return value < 10 ? `0${value}` : `${value}`;
  }

  // ─── Project Header ─────────────────────────────────────────────────────

  public static getProjectHeader(): InstallationProjectHeader {
    return {
      id: 'NT-2024-001',
      code: 'INT-2024-001',
      name: 'Villa Sunrise Renovation',
      selectorLabel: 'Villa Sunrise Renovation (INT-2024-001)',
      clientName: 'Nguyễn Thị Mai',
      status: 'installing',
      statusLabel: 'Đang thi công',
      badgeLabel: 'Site Operations',
    };
  }

  // ─── KPIs ────────────────────────────────────────────────────────────────

  private static buildKpiItem(
    rawValue: number,
    label: string,
    colorClass: string,
    iconName: string,
    iconBgClass: string,
    watermarkType: string,
  ): InstallationKpiItem {
    return {
      rawValue,
      formattedValue: InteriorInstallationAnalyticsService.formatTwoDigits(rawValue),
      label,
      colorClass,
      iconName,
      iconBgClass,
      cardBgClass: 'bg-white',
      watermarkType,
    };
  }

  public static getKpis(): InstallationKpis {
    return {
      totalRooms: InteriorInstallationAnalyticsService.buildKpiItem(
        4,
        'Tổng số phòng',
        'text-blue-600',
        'home',
        'bg-blue-500 text-white',
        'home',
      ),
      installingRooms: InteriorInstallationAnalyticsService.buildKpiItem(
        2,
        'Đang thi công',
        'text-slate-800',
        'tool',
        'bg-emerald-500 text-white',
        'circle',
      ),
      completedRooms: InteriorInstallationAnalyticsService.buildKpiItem(
        0,
        'Hoàn thành',
        'text-slate-800',
        'check',
        'bg-emerald-500 text-white',
        'check',
      ),
      attentionRooms: InteriorInstallationAnalyticsService.buildKpiItem(
        1,
        'Cần chú ý',
        'text-amber-500',
        'alert-triangle',
        'bg-amber-500 text-white',
        'warning',
      ),
    };
  }

  // ─── Overall Progress ───────────────────────────────────────────────────

  public static getOverallProgress() {
    return {
      title: 'Tổng tiến độ dự án',
      progressPercent: 40,
      progressFormatted: '40%',
      progressBarColor: '#10b981',
    };
  }

  // ─── Room Installation Cards ────────────────────────────────────────────

  public static getRooms(): RoomInstallationCard[] {
    return [
      {
        id: 'room-01',
        code: 'R01_LIVING',
        roomName: 'Phòng Khách Luxury',
        assignee: 'Lê Văn Thắng (Tổ Lắp Đặt 1)',
        progressPercent: 75,
        progressFormatted: '75%',
        progressBarColor: '#10b981',
        modulesCount: 6,
        modulesFormatted: 'Khối lượng: 6 modules',
        deadlineFormatted: 'Hạn: 2026-11-12',
        status: 'installing',
        statusLabel: 'Đang lắp đặt',
        statusBadgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
        imageUrl: 'https://pub-a9633dba6b104c5e951ebd3609e71520.r2.dev/interior/installation/site-progress-main.jpg',
      },
      {
        id: 'room-02',
        code: 'R02_KITCHEN',
        roomName: 'Bếp & Phòng Ăn Master',
        assignee: 'Nguyễn Văn Hùng (Tổ Lắp Đặt 2)',
        progressPercent: 40,
        progressFormatted: '40%',
        progressBarColor: '#f59e0b',
        modulesCount: 12,
        modulesFormatted: 'Khối lượng: 12 modules',
        deadlineFormatted: 'Hạn: 2026-11-15',
        status: 'installing',
        statusLabel: 'Đang lắp đặt',
        statusBadgeClass: 'bg-amber-50 text-amber-700 border border-amber-200',
        imageUrl: 'https://pub-a9633dba6b104c5e951ebd3609e71520.r2.dev/interior/design/kitchen-design-render.jpg',
      },
      {
        id: 'room-03',
        code: 'R03_MASTER',
        roomName: 'Phòng Ngủ Master Suite',
        assignee: 'Trần Văn Bình (Tổ Lắp Đặt 1)',
        progressPercent: 10,
        progressFormatted: '10%',
        progressBarColor: '#3b82f6',
        modulesCount: 8,
        modulesFormatted: 'Khối lượng: 8 modules',
        deadlineFormatted: 'Hạn: 2026-11-15',
        status: 'pending',
        statusLabel: 'Chờ lắp',
        statusBadgeClass: 'bg-blue-50 text-blue-700 border border-blue-200',
        imageUrl: 'https://pub-a9633dba6b104c5e951ebd3609e71520.r2.dev/interior/installation/ceiling-work.jpg',
      },
      {
        id: 'room-04',
        code: 'R04_CLOSET',
        roomName: 'Phòng Thay Đồ Walk-in Closet',
        assignee: 'Lê Văn Thắng (Tổ Lắp Đặt 1)',
        progressPercent: 0,
        progressFormatted: '0%',
        progressBarColor: '#94a3b8',
        modulesCount: 5,
        modulesFormatted: 'Khối lượng: 5 modules',
        deadlineFormatted: 'Hạn: 2026-11-20',
        status: 'pending',
        statusLabel: 'Chờ lắp',
        statusBadgeClass: 'bg-slate-100 text-slate-600 border border-slate-200',
        imageUrl: 'https://pub-a9633dba6b104c5e951ebd3609e71520.r2.dev/interior/installation/furniture-assembly.jpg',
      },
    ];
  }

  // ─── Timeline Gantt Chart ────────────────────────────────────────────────

  public static getTimelineChart(): InstallationTimelineChart {
    const days: TimelineDayColumn[] = [
      { dayNumber: '03', monthNumber: '11', dayOfWeek: 'T2', dateKey: '2026-11-03', label: '03/11' },
      { dayNumber: '04', monthNumber: '11', dayOfWeek: 'T3', dateKey: '2026-11-04', label: '04/11' },
      { dayNumber: '05', monthNumber: '11', dayOfWeek: 'T4', dateKey: '2026-11-05', label: '05/11' },
      { dayNumber: '06', monthNumber: '11', dayOfWeek: 'T5', dateKey: '2026-11-06', label: '06/11' },
      { dayNumber: '07', monthNumber: '11', dayOfWeek: 'T6', dateKey: '2026-11-07', label: '07/11' },
      { dayNumber: '08', monthNumber: '11', dayOfWeek: 'T7', dateKey: '2026-11-08', label: '08/11' },
      { dayNumber: '09', monthNumber: '11', dayOfWeek: 'CN', dateKey: '2026-11-09', label: '09/11' },
    ];

    const totalDays = days.length; // 7

    // Pre-compute percentages for exact CSS grid/absolute placement
    const rows: TimelineGanttRow[] = [
      {
        roomCode: 'R01_LIVING',
        roomName: 'Phòng Khách Luxury',
        startDayIndex: 0,
        durationDays: 4,
        leftPercent: parseFloat(((0 / totalDays) * 100).toFixed(2)),
        widthPercent: parseFloat(((4 / totalDays) * 100).toFixed(2)),
        barColor: '#10b981',
        barBgClass: 'bg-emerald-500',
        hasStartMarker: true,
        hasEndMarker: true,
        isFaintTrack: false,
      },
      {
        roomCode: 'R02_KITCHEN',
        roomName: 'Bếp & Phòng Ăn Master',
        startDayIndex: 1,
        durationDays: 5,
        leftPercent: parseFloat(((1 / totalDays) * 100).toFixed(2)),
        widthPercent: parseFloat(((5 / totalDays) * 100).toFixed(2)),
        barColor: '#f59e0b',
        barBgClass: 'bg-amber-500',
        hasStartMarker: true,
        hasEndMarker: true,
        isFaintTrack: false,
      },
      {
        roomCode: 'R03_MASTER',
        roomName: 'Phòng Ngủ Master Suite',
        startDayIndex: 2,
        durationDays: 3,
        leftPercent: parseFloat(((2 / totalDays) * 100).toFixed(2)),
        widthPercent: parseFloat(((3 / totalDays) * 100).toFixed(2)),
        barColor: '#3b82f6',
        barBgClass: 'bg-blue-500',
        hasStartMarker: true,
        hasEndMarker: true,
        isFaintTrack: false,
      },
      {
        roomCode: 'R04_CLOSET',
        roomName: 'Phòng Thay Đồ Walk-in Closet',
        startDayIndex: 2,
        durationDays: 5,
        leftPercent: parseFloat(((2 / totalDays) * 100).toFixed(2)),
        widthPercent: parseFloat(((5 / totalDays) * 100).toFixed(2)),
        barColor: '#cbd5e1',
        barBgClass: 'bg-slate-300',
        hasStartMarker: false,
        hasEndMarker: false,
        isFaintTrack: true,
      },
    ];

    return {
      title: 'Tiến độ theo thời gian',
      rangeLabel: '7 ngày gần nhất',
      availableRanges: ['7 ngày gần nhất', '14 ngày tới', 'Toàn bộ tiến độ'],
      days,
      rows,
    };
  }

  // ─── Alerts & Recent Activity ────────────────────────────────────────────

  public static getAlerts() {
    const items: InstallationAlertActivityItem[] = [
      {
        id: 'alert-1',
        type: 'warning',
        message: 'Phòng R02_KITCHEN đã chậm tiến độ 5 ngày',
        timeFormatted: '09:30 09/11',
        iconType: 'alert-triangle',
        iconClass: 'text-amber-500',
        iconBgClass: 'bg-amber-50',
      },
      {
        id: 'alert-2',
        type: 'success',
        message: 'Hoàn thành QC hạng mục Tủ bếp - R01_LIVING',
        timeFormatted: '08:45 09/11',
        iconType: 'check-circle',
        iconClass: 'text-blue-500',
        iconBgClass: 'bg-blue-50',
      },
      {
        id: 'alert-3',
        type: 'note',
        message: 'Thêm nhật ký thi công: Hoàn thiện trần thạch cao',
        timeFormatted: '16:20 08/11',
        iconType: 'file-text',
        iconClass: 'text-emerald-500',
        iconBgClass: 'bg-emerald-50',
      },
      {
        id: 'alert-4',
        type: 'media',
        message: 'Cập nhật hình ảnh hiện trường tại R03_MASTER',
        timeFormatted: '14:10 08/11',
        iconType: 'image',
        iconClass: 'text-purple-500',
        iconBgClass: 'bg-purple-50',
      },
    ];

    return {
      title: 'Cảnh báo & Hoạt động gần đây',
      viewAllLabel: 'Xem tất cả →',
      items,
    };
  }

  // ─── Quick Actions ───────────────────────────────────────────────────────

  public static getQuickActions(): InstallationQuickActionCard[] {
    return [
      {
        id: 'action-schedule',
        title: 'Lịch Thi Công',
        actionLabel: 'Xem kế hoạch chi tiết →',
        href: '/dashboard/interior/schedule',
        iconType: 'calendar',
        iconColorClass: 'text-blue-500',
        bgGradientClass: 'from-blue-50/60 to-white',
        borderColorClass: 'border-blue-100',
      },
      {
        id: 'action-qc',
        title: 'QC & Punch List',
        actionLabel: 'Kiểm tra và xử lý lỗi →',
        href: '/dashboard/interior/qc-handover',
        iconType: 'alert-triangle',
        iconColorClass: 'text-amber-500',
        bgGradientClass: 'from-amber-50/60 to-white',
        borderColorClass: 'border-amber-100',
      },
      {
        id: 'action-reports',
        title: 'Báo Cáo Tiến Độ',
        actionLabel: 'Xem báo cáo →',
        href: '/dashboard/interior/reports',
        iconType: 'bar-chart',
        iconColorClass: 'text-emerald-500',
        bgGradientClass: 'from-emerald-50/60 to-white',
        borderColorClass: 'border-emerald-100',
      },
      {
        id: 'action-diary',
        title: 'Nhật Ký Thi Công',
        actionLabel: 'Xem tất cả ảnh →',
        href: '/dashboard/interior/site-diary',
        iconType: 'image',
        iconColorClass: 'text-purple-500',
        bgGradientClass: 'from-purple-50/60 to-white',
        borderColorClass: 'border-purple-100',
      },
    ];
  }

  // ─── Main Overview Aggregator ────────────────────────────────────────────

  public static getInstallationOverview(): InstallationOverviewResponse {
    return {
      projectHeader: InteriorInstallationAnalyticsService.getProjectHeader(),
      availableProjects: [
        { id: 'NT-2024-001', label: 'Villa Sunrise Renovation (INT-2024-001)', code: 'INT-2024-001' },
        { id: 'NT-2024-002', label: 'Sky Garden Apartment (INT-2024-002)', code: 'INT-2024-002' },
        { id: 'NT-2024-003', label: 'Ocean View Villa (INT-2024-003)', code: 'INT-2024-003' },
      ],
      kpis: InteriorInstallationAnalyticsService.getKpis(),
      overallProgress: InteriorInstallationAnalyticsService.getOverallProgress(),
      rooms: InteriorInstallationAnalyticsService.getRooms(),
      timelineChart: InteriorInstallationAnalyticsService.getTimelineChart(),
      alerts: InteriorInstallationAnalyticsService.getAlerts(),
      quickActions: InteriorInstallationAnalyticsService.getQuickActions(),
    };
  }

  // ─── Real-Data Project Overview Builder ──────────────────────────────────

  private static normalizeRoomStatus(raw: string): RoomInstallationStatus {
    if (raw === 'completed') return 'completed';
    if (raw === 'installing' || raw === 'in_progress') return 'installing';
    if (raw === 'punch_listed') return 'punch_listed';
    return 'pending';
  }

  private static isRoomOverdue(room: ProjectAnalyticsRoomRow, todayIso: string): boolean {
    const status = InteriorInstallationAnalyticsService.normalizeRoomStatus(room.status);
    if (status === 'completed') return false;
    return Boolean(room.targetInstallDate && room.targetInstallDate < todayIso);
  }

  private static buildDayColumns(startDate: Date, numDays: number): TimelineDayColumn[] {
    const dayNames = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
    const cols: TimelineDayColumn[] = [];
    for (let i = 0; i < numDays; i++) {
      const d = new Date(startDate);
      d.setUTCDate(startDate.getUTCDate() + i);
      const dd = String(d.getUTCDate()).padStart(2, '0');
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      const dateKey = d.toISOString().slice(0, 10);
      cols.push({
        dayNumber: dd,
        monthNumber: mm,
        dayOfWeek: dayNames[d.getUTCDay()] ?? '',
        dateKey,
        label: `${dd}/${mm}`,
      });
    }
    return cols;
  }

  private static diffDaysUtc(fromIso: string, toIso: string): number {
    const fromMs = Date.parse(`${fromIso.slice(0, 10)}T00:00:00.000Z`);
    const toMs = Date.parse(`${toIso.slice(0, 10)}T00:00:00.000Z`);
    if (Number.isNaN(fromMs) || Number.isNaN(toMs)) return 0;
    return Math.round((toMs - fromMs) / 86_400_000);
  }

  public static buildProjectOverview(input: ProjectInstallationAnalyticsInput): InstallationOverviewResponse {
    const todayIso = input.todayIso ?? new Date().toISOString().slice(0, 10);
    const rangeKey: TimelineRangeKey = input.range === '14d' || input.range === 'all' ? input.range : '7d';
    const plan = input.plans.find((p) => p.rooms.length > 0) ?? input.plans[0] ?? null;
    const rawRooms = plan?.rooms ?? [];
    const hasPlan = plan !== null && rawRooms.length > 0;

    const projectHeader: InstallationProjectHeader = input.project
      ? {
          id: input.project.id,
          code: input.project.code,
          name: input.project.name,
          selectorLabel: `${input.project.name} (${input.project.code})`,
          clientName: input.project.leadArchitectName || '—',
          status: input.project.status || 'active',
          statusLabel: input.project.status ? input.project.status.toUpperCase() : 'ACTIVE',
          badgeLabel: input.project.status ? input.project.status.toUpperCase() : 'Site Operations',
        }
      : {
          id: '',
          code: '',
          name: 'Chưa chọn dự án',
          selectorLabel: 'Chưa có dự án',
          clientName: '—',
          status: 'draft',
          statusLabel: 'Chưa có dự án',
          badgeLabel: 'Site Operations',
        };

    const totalCount = rawRooms.length;
    const installingCount = rawRooms.filter(
      (r) => InteriorInstallationAnalyticsService.normalizeRoomStatus(r.status) === 'installing',
    ).length;
    const completedCount = rawRooms.filter(
      (r) => InteriorInstallationAnalyticsService.normalizeRoomStatus(r.status) === 'completed',
    ).length;
    const attentionCount = rawRooms.filter((r) => {
      const st = InteriorInstallationAnalyticsService.normalizeRoomStatus(r.status);
      return st === 'punch_listed' || InteriorInstallationAnalyticsService.isRoomOverdue(r, todayIso);
    }).length;

    const kpis: InstallationKpis = {
      totalRooms: InteriorInstallationAnalyticsService.buildKpiItem(totalCount, 'Tổng số phòng', 'text-blue-600', 'home', 'bg-blue-500 text-white', 'home'),
      installingRooms: InteriorInstallationAnalyticsService.buildKpiItem(installingCount, 'Đang thi công', 'text-slate-800', 'tool', 'bg-emerald-500 text-white', 'circle'),
      completedRooms: InteriorInstallationAnalyticsService.buildKpiItem(completedCount, 'Hoàn thành', 'text-slate-800', 'check', 'bg-emerald-500 text-white', 'check'),
      attentionRooms: InteriorInstallationAnalyticsService.buildKpiItem(attentionCount, 'Cần chú ý', 'text-amber-500', 'alert-triangle', 'bg-amber-500 text-white', 'warning'),
    };

    const computedAvg = rawRooms.length > 0
      ? Math.round(rawRooms.reduce((sum, r) => sum + (Number(r.progressPercent) || 0), 0) / rawRooms.length)
      : 0;
    const progressPercent = hasPlan
      ? Math.max(0, Math.min(100, Number.isFinite(plan.overallProgressPercent) ? Math.round(plan.overallProgressPercent) : computedAvg))
      : 0;

    const rooms: RoomInstallationCard[] = rawRooms.map((r, idx) => {
      const st = InteriorInstallationAnalyticsService.normalizeRoomStatus(r.status);
      const overdue = InteriorInstallationAnalyticsService.isRoomOverdue(r, todayIso);
      const pct = Math.max(0, Math.min(100, Math.round(Number(r.progressPercent) || 0)));
      const statusLabel = st === 'completed'
        ? 'Hoàn thành'
        : st === 'punch_listed'
        ? 'Cần xử lý QC'
        : overdue
        ? 'Chậm tiến độ'
        : st === 'installing'
        ? 'Đang lắp đặt'
        : 'Chờ lắp đặt';
      const statusBadgeClass = st === 'completed'
        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
        : st === 'punch_listed' || overdue
        ? 'bg-amber-50 text-amber-700 border border-amber-200'
        : st === 'installing'
        ? 'bg-blue-50 text-blue-700 border border-blue-200'
        : 'bg-slate-100 text-slate-600 border border-slate-200';
      const progressBarColor = st === 'completed'
        ? '#10b981'
        : st === 'punch_listed' || overdue
        ? '#f59e0b'
        : st === 'installing'
        ? '#3b82f6'
        : '#94a3b8';

      return {
        id: r.id,
        code: (r.roomZoneId ?? r.id ?? `R${idx + 1}`).slice(0, 12),
        roomName: r.roomZoneName || `Khu vực #${idx + 1}`,
        assignee: r.installerTeamLeader ? `Đội trưởng: ${r.installerTeamLeader}` : 'Chưa phân công',
        progressPercent: pct,
        progressFormatted: `${pct}%`,
        progressBarColor,
        modulesCount: 0,
        modulesFormatted: r.completedDate ? `Xong: ${r.completedDate}` : 'Theo kế hoạch',
        deadlineFormatted: r.targetInstallDate ? `Hạn: ${r.targetInstallDate}` : 'Chưa đặt hạn',
        status: st,
        statusLabel,
        statusBadgeClass,
        imageUrl: '',
      };
    });

    // Build real timeline window
    const rangeLabelMap: Record<TimelineRangeKey, string> = {
      '7d': '7 ngày gần nhất',
      '14d': '14 ngày tới',
      all: 'Toàn bộ tiến độ',
    };
    let windowStart = new Date(`${todayIso}T00:00:00.000Z`);
    let windowDays = rangeKey === '14d' ? 14 : 7;
    if (rangeKey === 'all' && plan?.scheduledStartDate && plan?.scheduledEndDate) {
      const span = InteriorInstallationAnalyticsService.diffDaysUtc(plan.scheduledStartDate, plan.scheduledEndDate) + 1;
      windowStart = new Date(`${plan.scheduledStartDate.slice(0, 10)}T00:00:00.000Z`);
      windowDays = Math.max(7, Math.min(30, span));
    } else if (rangeKey === '7d') {
      windowStart.setUTCDate(windowStart.getUTCDate() - 3);
    }

    const days = InteriorInstallationAnalyticsService.buildDayColumns(windowStart, windowDays);
    const windowStartIso = days[0]?.dateKey ?? todayIso;
    const planStartIso = plan?.scheduledStartDate?.slice(0, 10) ?? windowStartIso;

    const rows: TimelineGanttRow[] = rawRooms.map((r, idx) => {
      const st = InteriorInstallationAnalyticsService.normalizeRoomStatus(r.status);
      const overdue = InteriorInstallationAnalyticsService.isRoomOverdue(r, todayIso);
      const endIso = r.completedDate?.slice(0, 10) ?? r.targetInstallDate?.slice(0, 10) ?? todayIso;
      const rawStartIdx = InteriorInstallationAnalyticsService.diffDaysUtc(windowStartIso, planStartIso);
      const rawEndIdx = InteriorInstallationAnalyticsService.diffDaysUtc(windowStartIso, endIso);
      const startDayIndex = Math.max(0, Math.min(windowDays - 1, rawStartIdx));
      const endDayIndex = Math.max(startDayIndex, Math.min(windowDays - 1, rawEndIdx));
      const durationDays = Math.max(1, endDayIndex - startDayIndex + 1);
      const barBgClass = st === 'completed'
        ? 'bg-emerald-500'
        : st === 'punch_listed' || overdue
        ? 'bg-amber-500'
        : st === 'installing'
        ? 'bg-blue-500'
        : 'bg-slate-300';

      return {
        roomCode: r.roomZoneName || (r.roomZoneId ?? r.id ?? `R${idx + 1}`).slice(0, 12),
        roomName: r.roomZoneName || `Khu vực #${idx + 1}`,
        startDayIndex,
        durationDays,
        leftPercent: parseFloat(((startDayIndex / windowDays) * 100).toFixed(2)),
        widthPercent: parseFloat(((durationDays / windowDays) * 100).toFixed(2)),
        barColor: st === 'completed' ? '#10b981' : st === 'punch_listed' || overdue ? '#f59e0b' : st === 'installing' ? '#3b82f6' : '#cbd5e1',
        barBgClass,
        hasStartMarker: st !== 'pending',
        hasEndMarker: st !== 'pending',
        isFaintTrack: st === 'pending',
      };
    });

    // Build real alerts from rooms + site diaries
    const alertItems: InstallationAlertActivityItem[] = [];
    for (const r of rawRooms) {
      const st = InteriorInstallationAnalyticsService.normalizeRoomStatus(r.status);
      const name = r.roomZoneName || (r.roomZoneId ?? r.id).slice(0, 8);
      if (st === 'punch_listed') {
        alertItems.push({
          id: `room-qc-${r.id}`,
          type: 'warning',
          message: `Phòng ${name} có hạng mục QC / Punch List cần xử lý`,
          timeFormatted: r.targetInstallDate || todayIso,
          iconType: 'alert-triangle',
          iconClass: 'text-amber-500',
          iconBgClass: 'bg-amber-50',
        });
      } else if (InteriorInstallationAnalyticsService.isRoomOverdue(r, todayIso) && r.targetInstallDate) {
        const lateDays = InteriorInstallationAnalyticsService.diffDaysUtc(r.targetInstallDate, todayIso);
        alertItems.push({
          id: `room-late-${r.id}`,
          type: 'warning',
          message: `Phòng ${name} đã quá hạn lắp đặt ${lateDays} ngày`,
          timeFormatted: r.targetInstallDate,
          iconType: 'alert-triangle',
          iconClass: 'text-amber-500',
          iconBgClass: 'bg-amber-50',
        });
      } else if (st === 'completed') {
        alertItems.push({
          id: `room-done-${r.id}`,
          type: 'success',
          message: `Hoàn thành lắp đặt ${name}`,
          timeFormatted: r.completedDate || todayIso,
          iconType: 'check-circle',
          iconClass: 'text-emerald-600',
          iconBgClass: 'bg-emerald-50',
        });
      }
    }

    for (const d of input.diaries.slice(0, 6)) {
      if (d.issuesEncountered.length > 0) {
        alertItems.push({
          id: `diary-issue-${d.id}`,
          type: 'warning',
          message: `Nhật ký ${d.date}: ${d.issuesEncountered[0]}`,
          timeFormatted: d.date,
          iconType: 'alert-triangle',
          iconClass: 'text-amber-500',
          iconBgClass: 'bg-amber-50',
        });
      } else if (d.activitiesCompleted.length > 0) {
        alertItems.push({
          id: `diary-act-${d.id}`,
          type: 'note',
          message: `Nhật ký ${d.date} (${d.supervisorName}): ${d.activitiesCompleted[0]}`,
          timeFormatted: d.date,
          iconType: 'file-text',
          iconClass: 'text-emerald-600',
          iconBgClass: 'bg-emerald-50',
        });
      }
      if ((d.photoUrls?.length ?? 0) > 0 || (d.legacyPhotoCount ?? 0) > 0) {
        const photoTotal = (d.photoUrls?.length ?? 0) + (d.legacyPhotoCount ?? 0);
        alertItems.push({
          id: `diary-media-${d.id}`,
          type: 'media',
          message: `Cập nhật ${photoTotal} ảnh hiện trường ngày ${d.date}`,
          timeFormatted: d.date,
          iconType: 'image',
          iconClass: 'text-purple-500',
          iconBgClass: 'bg-purple-50',
        });
      }
    }

    const statusHistory: InstallationAuditStatusEntry[] = [];
    if (input.project?.createdAt) {
      statusHistory.push({
        action: 'create',
        fromStatus: null,
        toStatus: 'draft',
        timestamp: input.project.createdAt,
        actorId: 'project-owner',
        actorName: input.project.leadArchitectName || 'Quản lý dự án',
        note: `Khởi tạo dự án ${input.project.name} (${input.project.code})`,
      });
    }
    if (plan?.scheduledStartDate) {
      statusHistory.push({
        action: 'transition',
        fromStatus: 'draft',
        toStatus: 'in_progress',
        timestamp: plan.scheduledStartDate,
        actorId: 'site-supervisor',
        actorName: plan.siteSupervisorName || 'Chỉ huy trưởng công trình',
        note: `Triển khai kế hoạch lắp đặt ${plan.planNumber}`,
      });
    }
    for (const d of input.diaries.slice(0, 5)) {
      statusHistory.push({
        action: 'transition',
        fromStatus: 'in_progress',
        toStatus: 'in_progress',
        timestamp: d.createdAt || d.date,
        actorId: 'site-diary',
        actorName: d.supervisorName,
        note: d.activitiesCompleted[0] || `Ghi nhật ký hiện trường ngày ${d.date}`,
      });
    }

    const auditTrail: InstallationAuditTrail = {
      createdAt: input.project?.createdAt ?? null,
      createdByName: input.project?.leadArchitectName || '—',
      startedAt: plan?.scheduledStartDate ?? input.diaries[input.diaries.length - 1]?.date ?? null,
      startedByName: plan?.siteSupervisorName || input.diaries[0]?.supervisorName || '—',
      completedAt: hasPlan && completedCount === totalCount ? (rawRooms.map((r) => r.completedDate).filter(Boolean).sort().pop() ?? null) : null,
      completedByName: hasPlan && completedCount === totalCount ? (plan?.siteSupervisorName || 'Đã hoàn thành') : '— (Đang thi công hiện trường)',
      status: input.project?.status || (hasPlan ? 'in_progress' : 'pending'),
      statusHistory,
    };

    return {
      hasPlan,
      projectHeader,
      availableProjects: input.availableProjects,
      kpis,
      overallProgress: {
        title: 'Tổng tiến độ dự án',
        progressPercent,
        progressFormatted: `${progressPercent}%`,
        progressBarColor: progressPercent >= 100 ? '#10b981' : '#10b981',
      },
      rooms,
      timelineChart: {
        title: 'Tiến độ theo thời gian',
        rangeLabel: rangeLabelMap[rangeKey],
        rangeKey,
        availableRanges: ['7 ngày gần nhất', '14 ngày tới', 'Toàn bộ tiến độ'],
        days,
        rows,
      },
      alerts: {
        title: 'Cảnh báo & Hoạt động gần đây',
        viewAllLabel: 'Xem tất cả →',
        items: alertItems.slice(0, 8),
      },
      quickActions: InteriorInstallationAnalyticsService.getQuickActions(),
      auditTrail,
    };
  }
}
