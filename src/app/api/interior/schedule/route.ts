import { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { interiorRbacRpcClient, isInteriorRbacRecord, validInteriorUuid } from '@/products/bella-interior/lib/rbac-api';

import type {
  ScheduleOverviewResponse,
  ScheduledCalendarEvent,
  ScheduleTaskCategory,
  ScheduleTaskStatus,
  WeeklyTimeSlot,
  CalendarDayColumn,
  ProjectScheduleProgressItem,
  TimelineStageItem,
  ResourceStaffItem,
  ScheduleActionItem,
  TaskStatusHistoryEntry,
} from '@/products/bella-interior/domain/schedule-overview.types';

export const dynamic = 'force-dynamic';

// ── Static slot / day config (matches UI) ──────────────────────────────────
const TIME_SLOTS: WeeklyTimeSlot[] = [
  { slotId: 'slot-1', timeRange: '08:00 - 10:00' },
  { slotId: 'slot-2', timeRange: '10:00 - 12:00' },
  { slotId: 'slot-3', timeRange: '13:30 - 15:30' },
  { slotId: 'slot-4', timeRange: '15:30 - 17:30' },
];

const DAY_LABELS = ['Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'CN', 'Thứ 2'];

// ── Category CSS helpers ──────────────────────────────────────────────────
interface CategoryStyle {
  label: string;
  badgeBgClass: string;
  badgeBorderClass: string;
  textColorClass: string;
}

function getCategoryStyle(cat: ScheduleTaskCategory, status?: string): CategoryStyle {
  if (status === 'completed') {
    const baseLabel =
      cat === 'design'
        ? 'Thiết kế'
        : cat === 'workshop'
        ? 'Sản xuất'
        : cat === 'site'
        ? 'Lắp đặt'
        : 'Nghiệm thu';
    return {
      label: `${baseLabel} (Đã xong)`,
      badgeBgClass: 'bg-emerald-50/95 dark:bg-emerald-950/50',
      badgeBorderClass: 'border-l-4 border-l-emerald-500 border-emerald-200 dark:border-emerald-800',
      textColorClass: 'text-emerald-900 dark:text-emerald-200',
    };
  }

  switch (cat) {
    case 'design':
      return {
        label: 'Thiết kế',
        badgeBgClass: 'bg-blue-50/90 dark:bg-blue-950/40',
        badgeBorderClass: 'border-l-4 border-l-blue-500 border-blue-100 dark:border-blue-800',
        textColorClass: 'text-blue-900 dark:text-blue-200',
      };
    case 'workshop':
      return {
        label: 'Sản xuất',
        badgeBgClass: 'bg-purple-50/90 dark:bg-purple-950/40',
        badgeBorderClass: 'border-l-4 border-l-purple-500 border-purple-100 dark:border-purple-800',
        textColorClass: 'text-purple-900 dark:text-purple-200',
      };
    case 'site':
      return {
        label: 'Lắp đặt',
        badgeBgClass: 'bg-sky-50/90 dark:bg-sky-950/40',
        badgeBorderClass: 'border-l-4 border-l-sky-500 border-sky-100 dark:border-sky-800',
        textColorClass: 'text-sky-900 dark:text-sky-200',
      };
    case 'handover':
      return {
        label: 'Nghiệm thu',
        badgeBgClass: 'bg-teal-50/90 dark:bg-teal-950/40',
        badgeBorderClass: 'border-l-4 border-l-teal-500 border-teal-100 dark:border-teal-800',
        textColorClass: 'text-teal-900 dark:text-teal-200',
      };
  }
}

// ── Project & User interfaces ─────────────────────────────────────────────
interface ProjectRow {
  id: string;
  code?: string;
  name: string;
  status: string;
  target_completion_date?: string | null;
  lead_architect_name?: string | null;
}

interface UserRoleInfo {
  user_id: string;
  role_key: string;
  display_name?: string;
  full_name?: string;
  email?: string;
}

// ── Build Project Schedule Progress with 4 Detailed Stages (Gantt) ─────────
function buildProjectProgress(
  projects: ProjectRow[],
  rows: ScheduleEventRow[] = [],
  weekStart: Date = new Date(),
): ProjectScheduleProgressItem[] {
  const stageConfig: Array<{ key: ScheduleTaskCategory; label: string; color: string }> = [
    { key: 'design', label: 'Thiết kế', color: 'bg-blue-500' },
    { key: 'workshop', label: 'Sản xuất', color: 'bg-purple-500' },
    { key: 'site', label: 'Lắp đặt', color: 'bg-sky-500' },
    { key: 'handover', label: 'Nghiệm thu', color: 'bg-teal-500' },
  ];
  const days = buildWeekDays(weekStart);
  return projects.map((project) => {
    const projectRows = rows.filter((row) => row.project_id === project.id);
    const completedCount = projectRows.filter((row) => row.status === 'completed').length;
    const progressPercent = projectRows.length > 0 ? Math.round((completedCount / projectRows.length) * 100) : null;
    const stages: TimelineStageItem[] = stageConfig.map((stage) => {
      const stageRows = projectRows.filter((row) => row.category === stage.key);
      const stageCompleted = stageRows.filter((row) => row.status === 'completed').length;
      const stageProgress = stageRows.length > 0 ? Math.round((stageCompleted / stageRows.length) * 100) : null;
      const scheduledDays = stageRows.map((row) => days[row.day_index]?.dateFormatted).filter((day): day is string => Boolean(day)).sort();
      const status: TimelineStageItem['status'] = stageRows.length === 0
        ? 'pending'
        : stageCompleted === stageRows.length
          ? 'completed'
          : stageRows.some((row) => row.status === 'in_progress') ? 'in_progress' : 'pending';
      return {
        stageKey: stage.key as TimelineStageItem['stageKey'],
        stageLabel: stage.label,
        startDate: scheduledDays[0] || 'Chưa xếp lịch',
        endDate: scheduledDays[scheduledDays.length - 1] || 'Chưa xếp lịch',
        progressPercent: stageProgress,
        status,
        colorClass: stage.color,
      };
    });
    const currentStage = stages.find((stage) => stage.status !== 'completed' && projectRows.some((row) => row.category === stage.stageKey))?.stageLabel;
    const allComplete = projectRows.length > 0 && completedCount === projectRows.length;
    return {
      id: project.id,
      projectName: project.name,
      projectCode: project.code,
      projectThumbnail: '',
      progressPercent,
      statusLabel: projectRows.length === 0 ? 'Chưa có công việc trong lịch tuần' : `${completedCount}/${projectRows.length} công việc tuần hoàn tất`,
      statusBadgeClass: allComplete
        ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300'
        : projectRows.length > 0
          ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300'
          : 'bg-slate-50 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300',
      progressBarClass: allComplete ? 'bg-emerald-500' : 'bg-blue-500',
      targetEndDate: project.target_completion_date ?? undefined,
      leadArchitect: project.lead_architect_name ?? undefined,
      currentStage: currentStage || (projectRows.length > 0 ? 'Lịch công việc tuần' : 'Chưa có dữ liệu'),
      stages,
    };
  });
}
// ── Build Staff Resources with Dynamic Workload Calculation ────────────────
function buildStaffResources(events: ScheduleEventRow[], userRoles: UserRoleInfo[]): ResourceStaffItem[] {
  return userRoles.map((user) => {
    const assignedTasks = events.filter((event) => event.assignee_user_id === user.user_id);
    return {
      id: user.user_id,
      userId: user.user_id,
      name: user.full_name || user.email || 'Người dùng Interior',
      roleLabel: user.display_name || user.role_key || 'Thành viên',
      taskCount: assignedTasks.length,
      loadPercent: null,
      isOverloaded: false,
      statusLabel: assignedTasks.length > 0 ? 'Chưa có định mức tải' : 'Chưa được phân công việc trong tuần',
      isRealUser: true,
      email: user.email,
    };
  });
}
// ── Row type from DB ──────────────────────────────────────────────────────
interface ScheduleEventRow {
  id: string;
  project_id: string | null;
  assignee_user_id: string | null;
  project_name: string;
  title: string;
  category: string;
  status: string;
  assignee_name: string;
  day_index: number;
  time_slot_id: string;
  priority: string;
  scheduled_week_start: string;
  notes: string | null;
  created_at?: string | null;
  created_by_name?: string | null;
  started_at?: string | null;
  started_by_name?: string | null;
  completed_at?: string | null;
  completed_by_name?: string | null;
  status_history?: unknown[] | null;
}

// ── Lead time / Execution duration calculator ─────────────────────────────
function computeExecutionDuration(
  startIso?: string | null,
  endIso?: string | null,
): string | null {
  if (!startIso) return null;
  const startTime = new Date(startIso).getTime();
  const endTime = endIso ? new Date(endIso).getTime() : Date.now();
  if (isNaN(startTime) || isNaN(endTime) || endTime < startTime) return null;

  const diffMinutes = Math.floor((endTime - startTime) / (1000 * 60));
  if (diffMinutes < 1) return '< 1 phút';
  if (diffMinutes < 60) return `${diffMinutes} phút`;
  const diffHours = Math.floor(diffMinutes / 60);
  const remMinutes = diffMinutes % 60;
  if (diffHours < 24) {
    return remMinutes > 0 ? `${diffHours} giờ ${remMinutes} phút` : `${diffHours} giờ`;
  }
  const diffDays = Math.floor(diffHours / 24);
  const remHours = diffHours % 24;
  return remHours > 0 ? `${diffDays} ngày ${remHours} giờ` : `${diffDays} ngày`;
}

const VIETNAM_TIME_ZONE = 'Asia/Ho_Chi_Minh';

function getVietnamTodayIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: VIETNAM_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function parseIsoDateUtc(isoDate: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!match) return new Date(isoDate);
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

// ── Build week days array for a given week-start date ────────────────────
function buildWeekDays(weekStart: Date): CalendarDayColumn[] {
  // UI shows: Thu 3 (day+0), Thu 4 (+1), Thu 5 (+2), Thu 6 (+3), Thu 7 (+4), CN (+5), Thu 2 (+6)
  // weekStart is Monday (offset 0 from Mon), UI Thu 3 = Tue = Mon+1
  const days: CalendarDayColumn[] = [];
  const todayStr = getVietnamTodayIso();
  for (let i = 0; i < 7; i++) {
    const d = new Date(weekStart.getTime());
    d.setUTCDate(weekStart.getUTCDate() + 1 + i); // +1: skip Monday, start from Tuesday
    const fullDate = d.toISOString().split('T')[0];
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    days.push({
      dayOfWeek: DAY_LABELS[i],
      dateFormatted: `${dd}/${mm}`,
      fullDate,
      isToday: fullDate === todayStr,
    });
  }
  return days;
}

// ── Compute Monday of the current week (or week at offset) in Vietnam TZ ─
function getWeekStart(offset = 0): Date {
  const mon = parseIsoDateUtc(getVietnamTodayIso());
  const dow = mon.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = dow === 0 ? -6 : 1 - dow;
  mon.setUTCDate(mon.getUTCDate() + diffToMon + offset * 7);
  return mon;
}

// ── Build human-readable week range label ────────────────────────────────
function buildWeekRangeLabel(weekStart: Date): string {
  const tue = new Date(weekStart.getTime());
  tue.setUTCDate(weekStart.getUTCDate() + 1);
  const mon = new Date(weekStart.getTime());
  mon.setUTCDate(weekStart.getUTCDate() + 7);

  const fmtDate = (d: Date) =>
    `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  return `${fmtDate(tue)} - ${fmtDate(mon)}/${mon.getUTCFullYear()}`;
}

// ── Assemble full ScheduleOverviewResponse ───────────────────────────────
function buildOverview(
  rows: ScheduleEventRow[],
  tenantId: string,
  weekStart: Date,
  projectRows: ProjectRow[] = [],
  userRoleRows: UserRoleInfo[] = [],
): ScheduleOverviewResponse {
  const days = buildWeekDays(weekStart);
  const weekRangeLabel = buildWeekRangeLabel(weekStart);

  const totalTasks = rows.length;
  const completedTasks = rows.filter((r) => r.status === 'completed').length;
  const inProgressTasks = rows.filter((r) => r.status === 'in_progress').length;
  const overdueTasks = rows.filter((r) => r.status === 'overdue').length;

  const calendarEvents: ScheduledCalendarEvent[] = rows
    .filter((r) => r.day_index >= 0 && r.day_index <= 6)
    .map((r) => {
      const cat = r.category as ScheduleTaskCategory;
      const isCompleted = r.status === 'completed';
      const style = getCategoryStyle(cat, r.status);
      return {
        id: r.id,
        title: r.title,
        projectName: r.project_name,
        assignee: r.assignee_name,
        dayIndex: r.day_index,
        timeSlotId: r.time_slot_id,
        category: cat,
        categoryLabel: style.label,
        status: (r.status as ScheduleTaskStatus) || (isCompleted ? 'completed' : 'pending'),
        badgeBgClass: style.badgeBgClass,
        badgeBorderClass: style.badgeBorderClass,
        textColorClass: style.textColorClass,
        notes: r.notes ?? null,
        priority: (r.priority === 'urgent' ? 'urgent' : 'normal') as 'normal' | 'urgent',
        createdAt: r.created_at ?? null,
        createdByName: r.created_by_name || 'Quản lý dự án',
        startedAt: r.started_at ?? null,
        startedByName: r.started_by_name || null,
        completedAt: r.completed_at ?? null,
        completedByName: r.completed_by_name || null,
        executionDuration: computeExecutionDuration(r.started_at || r.created_at, r.completed_at),
        statusHistory: Array.isArray(r.status_history)
          ? (r.status_history as unknown as TaskStatusHistoryEntry[])
          : [],
      };
    });

  const overdueCount = overdueTasks;
  const attentionAlerts = [];
  if (overdueCount > 0) {
    attentionAlerts.push({
      id: 'alt-overdue',
      title: `${overdueCount} công việc quá hạn`,
      subtitle: 'Cần xử lý ngay',
      actionLabel: 'Quá hạn',
      actionClass: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300',
      severity: 'critical' as const,
    });
  }

  const urgentPendingTasks = rows.filter((r) => r.priority === 'urgent' && r.status !== 'completed');
  if (urgentPendingTasks.length > 0) {
    attentionAlerts.push({
      id: 'alt-urgent-tasks',
      title: `${urgentPendingTasks.length} công việc khẩn cấp`,
      subtitle: urgentPendingTasks.length === 1 && urgentPendingTasks[0].title
        ? `"${urgentPendingTasks[0].title}" cần ưu tiên thực hiện`
        : 'Cần xử lý ưu tiên trong ngày',
      actionLabel: 'Khẩn cấp',
      actionClass: 'bg-rose-100 text-rose-700 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 animate-pulse',
      severity: 'critical' as const,
    });
  }

  const upcoming = rows
    .filter((r) => r.status !== 'completed' && r.status !== 'cancelled')
    .slice(0, 4)
    .map((r) => {
      const cat = r.category as ScheduleTaskCategory;
      const style = getCategoryStyle(cat, r.status);
      const slot = TIME_SLOTS.find((s) => s.slotId === r.time_slot_id);
      return {
        id: `up-${r.id}`,
        time: slot ? slot.timeRange.split(' - ')[0] : '08:00',
        title: `${r.title} ${r.project_name}`,
        projectName: r.project_name,
        category: cat,
        categoryLabel: style.label,
        categoryClass: `bg-blue-50 text-blue-700 border-blue-200`,
        assigneeAvatar: '',
        calendarEventId: r.id,
        priority: (r.priority === 'urgent' ? 'urgent' : 'normal') as 'normal' | 'urgent',
      };
    });

  const projectProgress = buildProjectProgress(projectRows, rows, weekStart);
  const staffResources = buildStaffResources(rows, userRoleRows);

  const overloadedStaffCount = null;
  const workingStaffCount = staffResources.filter((s) => s.taskCount > 0 && !s.isOverloaded).length;
  const availableStaffCount = null;
  const unassignedTasksCount = rows.filter((r) => !r.assignee_name || r.assignee_name.trim() === '').length;
  const readinessPercentage = null;

  // Build actionable suggestions based on real operational events
  const actions: ScheduleActionItem[] = [];

  // 1. Overdue tasks
  const overdueRows = rows.filter((r) => r.status === 'overdue');
  if (overdueRows.length > 0) {
    const firstOverdue = overdueRows[0];
    actions.push({
      id: 'act-overdue',
      text: `Ưu tiên xử lý ${overdueRows.length} công việc quá hạn: "${firstOverdue.title}" (${firstOverdue.project_name})`,
      actionLabel: 'Xử lý ngay',
      actionType: 'open_task',
      targetId: firstOverdue.id,
      badgeColorClass: 'text-rose-600 bg-rose-50 hover:bg-rose-100 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300',
    });
  }

  // 2. Urgent pending tasks
  const urgentRows = rows.filter((r) => r.priority === 'urgent' && r.status !== 'completed' && r.status !== 'overdue');
  if (urgentRows.length > 0) {
    const firstUrgent = urgentRows[0];
    actions.push({
      id: 'act-urgent',
      text: `Xử lý ưu tiên ${urgentRows.length} công việc khẩn cấp: "${firstUrgent.title}" (${firstUrgent.project_name})`,
      actionLabel: 'Chi tiết việc',
      actionType: 'open_task',
      targetId: firstUrgent.id,
      badgeColorClass: 'text-amber-600 bg-amber-50 hover:bg-amber-100 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300',
    });
  }

  // 3. Overloaded staff
  const overloadedStaffList = staffResources.filter((s) => s.isOverloaded);
  if (overloadedStaffList.length > 0) {
    const staffNames = overloadedStaffList.map((s) => `${s.name} (${s.taskCount} việc / ${s.loadPercent}%)`).join(', ');
    actions.push({
      id: 'act-overloaded',
      text: `Cân đối tải nhân sự: ${staffNames} đang quá tải`,
      actionLabel: 'Xem tải nhân sự',
      actionType: 'switch_tab',
      targetId: 'resource',
      badgeColorClass: 'text-purple-600 bg-purple-50 hover:bg-purple-100 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300',
    });
  }

  // 4. In-progress tasks
  const inProgRows = rows.filter((r) => r.status === 'in_progress');
  if (inProgRows.length > 0 && actions.length < 4) {
    const firstProg = inProgRows[0];
    actions.push({
      id: 'act-in-progress',
      text: `Theo dõi tiến độ: "${firstProg.title}" đang thực hiện (${firstProg.assignee_name})`,
      actionLabel: 'Kiểm tra',
      actionType: 'open_task',
      targetId: firstProg.id,
      badgeColorClass: 'text-blue-600 bg-blue-50 hover:bg-blue-100 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300',
    });
  }

  if (actions.length === 0) {
    actions.push({
      id: 'act-all-good',
      text: totalTasks === 0 ? 'Chưa có công việc nào được xếp lịch trong tuần này' : 'Không có công việc cần chú ý theo trạng thái hiện tại',
      actionLabel: 'Xem lịch tuần',
      actionType: 'switch_tab',
      targetId: 'week',
      badgeColorClass: 'text-emerald-600 bg-emerald-50 hover:bg-emerald-100 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300',
    });
  }

  return {
    success: true,
    tenantId,
    weekRangeLabel,
    kpis: {
      totalTasks: {
        value: totalTasks,
        label: 'Tổng công việc',
        trend: 'Chưa có kỳ so sánh',
        isPositiveTrend: true,
      },
      completedTasks: {
        value: completedTasks,
        label: 'Đã hoàn thành',
        trend: 'Chưa có kỳ so sánh',
        isPositiveTrend: true,
      },
      inProgressTasks: {
        value: inProgressTasks,
        label: 'Đang thực hiện',
        trend: 'Chưa có kỳ so sánh',
        isPositiveTrend: true,
      },
      overdueTasks: {
        value: overdueTasks,
        label: 'Quá hạn',
        trend: overdueTasks > 0 ? 'Cần xử lý' : 'Chưa có kỳ so sánh',
        isPositiveTrend: overdueTasks === 0,
      },
    },
    timeSlots: TIME_SLOTS,
    days,
    calendarEvents,
    attentionAlerts,
    resourceCapacity: {
      readinessPercentage,
      readinessLabel: 'Chưa cấu hình định mức tải',
      workingCount: workingStaffCount,
      availableCount: availableStaffCount,
      overloadedCount: overloadedStaffCount,
      unassignedCount: unassignedTasksCount,
    },
    upcomingTasks: upcoming,
    projectProgress,
    staffResources,
    actionSuggestions: {
      title: 'Gợi ý hành động',
      items: actions.map((a) => a.text),
      actions,
    },
  };
}

// ════════════════════════════════════════════════════════════════
// GET — fetch schedule overview for current week
// ════════════════════════════════════════════════════════════════
export async function GET(request: NextRequest): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;

  const isOverview =
    request.nextUrl.searchParams.has('weekOffset') ||
    request.nextUrl.searchParams.get('mode') === 'overview';

  if (!isOverview) {
    const projectId = request.nextUrl.searchParams.get('projectId') || undefined;
    try {
      const { data, error } = await interiorRbacRpcClient(ctx.supabase).rpc('interior_list_installation_plans', {
        p_project_id: projectId ?? null,
      });
      if (error || !Array.isArray(data)) {
        return NextResponse.json({ success: false, error: 'INTERIOR_SCHEDULE_LOOKUP_FAILED' }, { status: 503 });
      }
      const plans = data.filter(isInteriorRbacRecord);
      return NextResponse.json({ success: true, data: { plans, total: plans.length } }, {
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    } catch {
      return NextResponse.json({ success: false, error: 'INTERIOR_SCHEDULE_LOOKUP_FAILED' }, { status: 503 });
    }
  }

  const db = ctx.supabase as unknown as SupabaseClient;
  if (!db || typeof db.from !== 'function') {
    return NextResponse.json({ success: false, error: 'INTERIOR_SCHEDULE_LOOKUP_FAILED' }, { status: 503 });
  }

  const weekOffset = parseInt(request.nextUrl.searchParams.get('weekOffset') ?? '0', 10);
  const weekStart = getWeekStart(isNaN(weekOffset) ? 0 : weekOffset);
  const weekStartStr = weekStart.toISOString().split('T')[0];

  // End of week = Sunday (weekStart + 7 days)
  const weekEnd = new Date(weekStart.getTime());
  weekEnd.setUTCDate(weekStart.getUTCDate() + 7);
  const weekEndStr = weekEnd.toISOString().split('T')[0];

  try {
    const { data, error } = await db
      .from('interior_scheduled_events')
      .select('id, project_id, project_name, assignee_user_id, title, category, status, assignee_name, day_index, time_slot_id, priority, scheduled_week_start, notes, created_at, created_by_name, started_at, started_by_name, completed_at, completed_by_name, status_history')
      .eq('tenant_id', ctx.tenantId)
      .neq('status', 'cancelled')
      .gte('scheduled_week_start', weekStartStr)
      .lte('scheduled_week_start', weekEndStr)
      .order('day_index', { ascending: true })
      .order('time_slot_id', { ascending: true });

    if (error) {
      console.error('[schedule/GET] DB error:', error.message);
      return NextResponse.json(
        { success: false, error: 'INTERIOR_SCHEDULE_LOOKUP_FAILED', detail: error.message },
        { status: 503 },
      );
    }

    const [{ data: projectData }, { data: userData, error: userError }] = await Promise.all([
      db
        .from('interior_projects')
        .select('id, code, name, status, target_completion_date, lead_architect_name')
        .eq('tenant_id', ctx.tenantId)
        .neq('status', 'cancelled')
        .order('created_at', { ascending: false })
        .limit(8),
      interiorRbacRpcClient(db).rpc('interior_list_users'),
    ]);

    const projectRows: ProjectRow[] = (projectData ?? []) as ProjectRow[];
    const userRoleRows: UserRoleInfo[] = !userError && Array.isArray(userData)
      ? userData.flatMap((value): UserRoleInfo[] => {
        if (!isInteriorRbacRecord(value) || typeof value.user_id !== 'string') return [];
        const roles = Array.isArray(value.roles) ? value.roles : [];
        const firstRole = roles.find(isInteriorRbacRecord);
        return [{
          user_id: value.user_id,
          full_name: typeof value.full_name === 'string' ? value.full_name : undefined,
          email: typeof value.email === 'string' ? value.email : undefined,
          role_key: firstRole && typeof firstRole.role_key === 'string' ? firstRole.role_key : 'Thành viên',
        }];
      })
      : [];
    const rows: ScheduleEventRow[] = (data ?? []) as ScheduleEventRow[];
    const overview = buildOverview(rows, ctx.tenantId, weekStart, projectRows, userRoleRows);

    return NextResponse.json(
      { success: true, data: { overview } },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } },
    );
  } catch (err) {
    console.error('[schedule/GET] unexpected error:', err);
    return NextResponse.json({ success: false, error: 'INTERIOR_SCHEDULE_LOOKUP_FAILED' }, { status: 503 });
  }
}

// ════════════════════════════════════════════════════════════════
// POST — create a new scheduled event
// ════════════════════════════════════════════════════════════════
export async function POST(request: NextRequest): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;

  const db = ctx.supabase as unknown as SupabaseClient;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'INVALID_JSON_BODY' }, { status: 400 });
  }

  if (
    typeof body !== 'object' ||
    body === null ||
    typeof (body as Record<string, unknown>).title !== 'string' ||
    !(body as Record<string, unknown>).title
  ) {
    return NextResponse.json({ success: false, error: 'MISSING_REQUIRED_FIELDS' }, { status: 400 });
  }

  const payload = body as {
    title: string;
    projectId?: string;
    projectName?: string;
    assigneeUserId?: string;
    assignee?: string;
    category?: string;
    dayIndex?: number;
    timeSlotId?: string;
    priority?: string;
    notes?: string;
    weekOffset?: number;
  };

  if (!validInteriorUuid(payload.projectId)) {
    return NextResponse.json({ success: false, error: 'PROJECT_REQUIRED' }, { status: 400 });
  }

  const weekOffset = typeof payload.weekOffset === 'number' ? payload.weekOffset : 0;
  const weekStart = getWeekStart(weekOffset);
  const weekStartStr = weekStart.toISOString().split('T')[0];

  const validCategories = ['design', 'workshop', 'site', 'handover'];
  const category = validCategories.includes(payload.category ?? '') ? payload.category! : 'design';
  const validSlots = ['slot-1', 'slot-2', 'slot-3', 'slot-4'];
  const timeSlotId = validSlots.includes(payload.timeSlotId ?? '') ? payload.timeSlotId! : 'slot-1';
  const dayIndex = typeof payload.dayIndex === 'number' && payload.dayIndex >= 0 && payload.dayIndex <= 6
    ? payload.dayIndex
    : 0;

  try {
    const { data: project, error: projectError } = await db
      .from('interior_projects')
      .select('id, name')
      .eq('tenant_id', ctx.tenantId)
      .eq('id', payload.projectId)
      .neq('status', 'cancelled')
      .maybeSingle();
    if (projectError || !project) {
      return NextResponse.json({ success: false, error: 'PROJECT_NOT_FOUND' }, { status: 404 });
    }

    if (payload.assigneeUserId && !validInteriorUuid(payload.assigneeUserId)) {
      return NextResponse.json({ success: false, error: 'INVALID_ASSIGNEE' }, { status: 400 });
    }

    let canonicalAssigneeName = '';
    if (payload.assigneeUserId) {
      const { data: users, error: usersError } = await interiorRbacRpcClient(db).rpc('interior_list_users');
      if (usersError || !Array.isArray(users)) {
        return NextResponse.json({ success: false, error: 'ASSIGNEE_DIRECTORY_UNAVAILABLE' }, { status: 503 });
      }
      const assignee = users.find((value): value is Record<string, unknown> =>
        isInteriorRbacRecord(value) && value.user_id === payload.assigneeUserId && value.status === 'active',
      );
      if (!assignee) {
        return NextResponse.json({ success: false, error: 'ASSIGNEE_NOT_AUTHORIZED' }, { status: 403 });
      }
      const assignedProjectIds = Array.isArray(assignee.project_ids) ? assignee.project_ids : [];
      const tenantScopedRole = Array.isArray(assignee.roles) && assignee.roles.some((role) =>
        isInteriorRbacRecord(role) && role.status === 'ACTIVE' && String(role.scope_type).toLowerCase() === 'tenant',
      );
      if (!assignedProjectIds.includes(project.id) && !tenantScopedRole) {
        return NextResponse.json({ success: false, error: 'ASSIGNEE_NOT_AUTHORIZED_FOR_PROJECT' }, { status: 403 });
      }
      canonicalAssigneeName = typeof assignee.full_name === 'string' ? assignee.full_name : '';
      if (!canonicalAssigneeName.trim()) {
        return NextResponse.json({ success: false, error: 'ASSIGNEE_PROFILE_INCOMPLETE' }, { status: 422 });
      }
    }

    const now = new Date().toISOString();
    const actorName = ctx.actor.full_name || ctx.actor.email || 'Quản lý dự án';
    const initialHistory: TaskStatusHistoryEntry[] = [
      {
        action: 'created',
        fromStatus: null,
        toStatus: 'pending',
        timestamp: now,
        actorId: ctx.actor.id,
        actorName,
        note: 'Khởi tạo công việc và điều phối nhân sự',
      },
    ];

    const { error: insertError } = await db
      .from('interior_scheduled_events')
      .insert({
        tenant_id: ctx.tenantId,
        project_id: project.id,
        project_name: project.name,
        title: payload.title.trim(),
        category,
        status: 'pending',
        assignee_name: canonicalAssigneeName || '',
        assignee_user_id: payload.assigneeUserId ?? null,
        day_index: dayIndex,
        time_slot_id: timeSlotId,
        priority: payload.priority === 'urgent' ? 'urgent' : 'normal',
        scheduled_week_start: weekStartStr,
        notes: payload.notes ?? null,
        created_by_id: ctx.actor.id,
        created_by_name: actorName,
        status_history: initialHistory,
      });

    if (insertError) {
      console.error('[schedule/POST] insert error:', insertError.message);
      return NextResponse.json(
        { success: false, error: 'INTERIOR_SCHEDULE_CREATE_FAILED', detail: insertError.message },
        { status: 503 },
      );
    }

    // Return updated overview
    const [{ data: rows }, { data: projectData }, { data: userRoleData }] = await Promise.all([
      db
        .from('interior_scheduled_events')
      .select('id, project_id, project_name, assignee_user_id, title, category, status, assignee_name, day_index, time_slot_id, priority, scheduled_week_start, notes, created_at, created_by_name, started_at, started_by_name, completed_at, completed_by_name, status_history')
        .eq('tenant_id', ctx.tenantId)
        .neq('status', 'cancelled')
        .eq('scheduled_week_start', weekStartStr)
        .order('day_index', { ascending: true }),
      db
        .from('interior_projects')
        .select('id, code, name, status, target_completion_date, lead_architect_name')
        .eq('tenant_id', ctx.tenantId)
        .neq('status', 'cancelled')
        .order('created_at', { ascending: false })
        .limit(8),
      db
        .from('interior_user_roles')
        .select('user_id, role_key, status')
        .eq('tenant_id', ctx.tenantId)
        .eq('status', 'ACTIVE'),
    ]);

    const overview = buildOverview(
      (rows ?? []) as ScheduleEventRow[],
      ctx.tenantId,
      weekStart,
      (projectData ?? []) as ProjectRow[],
      (userRoleData ?? []) as UserRoleInfo[],
    );
    return NextResponse.json({ success: true, data: { overview } }, { status: 201 });
  } catch (err) {
    console.error('[schedule/POST] unexpected error:', err);
    return NextResponse.json({ success: false, error: 'INTERIOR_SCHEDULE_CREATE_FAILED' }, { status: 503 });
  }
}

// ════════════════════════════════════════════════════════════════
// PATCH — mark a task completed or toggle status
// ════════════════════════════════════════════════════════════════
export async function PATCH(request: NextRequest): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;

  const db = ctx.supabase as unknown as SupabaseClient;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'INVALID_JSON_BODY' }, { status: 400 });
  }

  const taskId =
    typeof body === 'object' && body !== null
      ? (body as Record<string, unknown>).taskId
      : undefined;

  if (typeof taskId !== 'string' || !taskId) {
    return NextResponse.json({ success: false, error: 'MISSING_TASK_ID' }, { status: 400 });
  }

  try {
    // Verify ownership (tenant isolation)
    const { data: existing } = await db
      .from('interior_scheduled_events')
      .select('id, status, scheduled_week_start, tenant_id, created_at, started_at, completed_at, status_history')
      .eq('id', taskId)
      .eq('tenant_id', ctx.tenantId)
      .single();

    if (!existing) {
      return NextResponse.json({ success: false, error: 'TASK_NOT_FOUND' }, { status: 404 });
    }

    const bodyObj = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
    const requestedStatus = typeof bodyObj.status === 'string' ? bodyObj.status : undefined;
    const currentStatus = (existing as Record<string, unknown>).status;
    const targetStatus = requestedStatus || (currentStatus === 'completed' ? 'in_progress' : 'completed');

    const now = new Date().toISOString();
    const actorName = ctx.actor.full_name || ctx.actor.email || 'Quản lý dự án';
    const prevHistory: TaskStatusHistoryEntry[] = Array.isArray(existing.status_history)
      ? (existing.status_history as unknown as TaskStatusHistoryEntry[])
      : [];

    const updatePayload: Record<string, unknown> = {
      status: targetStatus,
      updated_at: now,
    };

    if (targetStatus === 'completed') {
      updatePayload.completed_at = now;
      updatePayload.completed_by_id = ctx.actor.id;
      updatePayload.completed_by_name = actorName;
      if (!existing.started_at) {
        updatePayload.started_at = existing.created_at || now;
      }
      const newEntry: TaskStatusHistoryEntry = {
        action: 'completed',
        fromStatus: currentStatus as string,
        toStatus: 'completed',
        timestamp: now,
        actorId: ctx.actor.id,
        actorName,
        note: 'Duyệt hoàn thành công việc và ghi nhận kết quả',
      };
      updatePayload.status_history = [...prevHistory, newEntry];
    } else if (targetStatus === 'in_progress') {
      if (currentStatus === 'completed') {
        updatePayload.completed_at = null;
        updatePayload.completed_by_id = null;
        updatePayload.completed_by_name = '';
        const newEntry: TaskStatusHistoryEntry = {
          action: 'reopened',
          fromStatus: 'completed',
          toStatus: 'in_progress',
          timestamp: now,
          actorId: ctx.actor.id,
          actorName,
          note: 'Mở lại công việc để tiếp tục xử lý hoặc kiểm tra bổ sung',
        };
        updatePayload.status_history = [...prevHistory, newEntry];
      } else {
        if (!existing.started_at) {
          updatePayload.started_at = now;
          updatePayload.started_by_id = ctx.actor.id;
          updatePayload.started_by_name = actorName;
        }
        const newEntry: TaskStatusHistoryEntry = {
          action: 'started',
          fromStatus: currentStatus as string,
          toStatus: 'in_progress',
          timestamp: now,
          actorId: ctx.actor.id,
          actorName,
          note: 'Bắt đầu triển khai thực hiện công việc',
        };
        updatePayload.status_history = [...prevHistory, newEntry];
      }
    } else {
      const newEntry: TaskStatusHistoryEntry = {
        action: 'updated',
        fromStatus: currentStatus as string,
        toStatus: targetStatus,
        timestamp: now,
        actorId: ctx.actor.id,
        actorName,
        note: `Chuyển trạng thái sang ${targetStatus}`,
      };
      updatePayload.status_history = [...prevHistory, newEntry];
    }

    const { error: updateError } = await db
      .from('interior_scheduled_events')
      .update(updatePayload)
      .eq('id', taskId)
      .eq('tenant_id', ctx.tenantId);

    if (updateError) {
      return NextResponse.json(
        { success: false, error: 'INTERIOR_SCHEDULE_UPDATE_FAILED', detail: updateError.message },
        { status: 503 },
      );
    }

    const weekStartStr = existing.scheduled_week_start as string;
    const weekStart = parseIsoDateUtc(weekStartStr);

    const [{ data: rows }, { data: projectData }, { data: userRoleData }] = await Promise.all([
      db
        .from('interior_scheduled_events')
        .select('id, project_name, title, category, status, assignee_name, day_index, time_slot_id, priority, scheduled_week_start, notes, created_at, created_by_name, started_at, started_by_name, completed_at, completed_by_name, status_history')
        .eq('tenant_id', ctx.tenantId)
        .neq('status', 'cancelled')
        .eq('scheduled_week_start', weekStartStr)
        .order('day_index', { ascending: true }),
      db
        .from('interior_projects')
        .select('id, code, name, status, target_completion_date, lead_architect_name')
        .eq('tenant_id', ctx.tenantId)
        .neq('status', 'cancelled')
        .order('created_at', { ascending: false })
        .limit(8),
      db
        .from('interior_user_roles')
        .select('user_id, role_key, status')
        .eq('tenant_id', ctx.tenantId)
        .eq('status', 'ACTIVE'),
    ]);

    const overview = buildOverview(
      (rows ?? []) as ScheduleEventRow[],
      ctx.tenantId,
      weekStart,
      (projectData ?? []) as ProjectRow[],
      (userRoleData ?? []) as UserRoleInfo[],
    );
    return NextResponse.json({ success: true, data: { overview } });
  } catch (err) {
    console.error('[schedule/PATCH] unexpected error:', err);
    return NextResponse.json({ success: false, error: 'INTERIOR_SCHEDULE_UPDATE_FAILED' }, { status: 503 });
  }
}

// ════════════════════════════════════════════════════════════════
// DELETE — remove a scheduled event
// ════════════════════════════════════════════════════════════════
export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;

  const db = ctx.supabase as unknown as SupabaseClient;

  const taskId = request.nextUrl.searchParams.get('taskId');
  if (!taskId) {
    return NextResponse.json({ success: false, error: 'MISSING_TASK_ID' }, { status: 400 });
  }

  try {
    // Verify ownership
    const { data: existing } = await db
      .from('interior_scheduled_events')
      .select('id, project_id, scheduled_week_start, tenant_id')
      .eq('id', taskId)
      .eq('tenant_id', ctx.tenantId)
      .single();

    if (!existing) {
      return NextResponse.json({ success: false, error: 'TASK_NOT_FOUND' }, { status: 404 });
    }

    const weekStartStr = existing.scheduled_week_start as string;

    const { error: deleteError } = await db
      .from('interior_scheduled_events')
      .delete()
      .eq('id', taskId)
      .eq('tenant_id', ctx.tenantId);

    if (deleteError) {
      return NextResponse.json(
        { success: false, error: 'INTERIOR_SCHEDULE_DELETE_FAILED', detail: deleteError.message },
        { status: 503 },
      );
    }

    const weekStart = parseIsoDateUtc(weekStartStr);
    const [{ data: rows }, { data: projectData }, { data: userRoleData }] = await Promise.all([
      db
        .from('interior_scheduled_events')
        .select('id, project_id, project_name, assignee_user_id, title, category, status, assignee_name, day_index, time_slot_id, priority, scheduled_week_start, notes, created_at, created_by_name, started_at, started_by_name, completed_at, completed_by_name, status_history')
        .eq('tenant_id', ctx.tenantId)
        .neq('status', 'cancelled')
        .eq('scheduled_week_start', weekStartStr)
        .order('day_index', { ascending: true }),
      db
        .from('interior_projects')
        .select('id, code, name, status, target_completion_date, lead_architect_name')
        .eq('tenant_id', ctx.tenantId)
        .neq('status', 'cancelled')
        .order('created_at', { ascending: false })
        .limit(8),
      db
        .from('interior_user_roles')
        .select('user_id, role_key, status')
        .eq('tenant_id', ctx.tenantId)
        .eq('status', 'ACTIVE'),
    ]);

    const overview = buildOverview(
      (rows ?? []) as ScheduleEventRow[],
      ctx.tenantId,
      weekStart,
      (projectData ?? []) as ProjectRow[],
      (userRoleData ?? []) as UserRoleInfo[],
    );
    return NextResponse.json({ success: true, data: { overview } });
  } catch (err) {
    console.error('[schedule/DELETE] unexpected error:', err);
    return NextResponse.json({ success: false, error: 'INTERIOR_SCHEDULE_DELETE_FAILED' }, { status: 503 });
  }
}
