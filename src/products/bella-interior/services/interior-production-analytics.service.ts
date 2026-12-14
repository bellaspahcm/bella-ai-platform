/** Read-only Interior tracking. Never substitute samples for persisted facts. */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.types';
import type { InteriorQueryClient, InteriorQueryChain, RawInteriorProject,
  RawInteriorProductionOrder, RawInteriorProductionOrderItem } from '../domain/interior-query.types';
import type { ProductionOverviewResponse, ProductionOrderTableRow, ProductionOrderStatus,
  ProductionKpiItem, ProductionWorkflowStage } from '../domain/production-overview.types';
import type { WorkshopOperationStage } from '../domain/manufacturing-install/types';
import { computeOperationalLeadTime, type OperationalStatusHistoryEntry } from '../lib/operational-audit-trail';
import { readManufacturingInteriorOrders } from '../lib/manufacturing-order-readback';
import { interiorRbacRpcClient, isInteriorRbacRecord } from '../lib/rbac-api';

const STAGES: ReadonlyArray<{ key: WorkshopOperationStage; label: string; icon: string }> = [
  { key: 'queued', label: 'Chờ xếp lịch', icon: 'clipboard-check' },
  { key: 'cutting_cnc', label: 'Cắt CNC', icon: 'cpu' },
  { key: 'edge_banding', label: 'Dán cạnh', icon: 'settings' },
  { key: 'drilling', label: 'Khoan liên kết', icon: 'settings' },
  { key: 'pre_assembly', label: 'Lắp ráp', icon: 'grid' },
  { key: 'finishing', label: 'Hoàn thiện', icon: 'settings' },
  { key: 'workshop_qc', label: 'KCS xưởng', icon: 'clipboard-check' },
  { key: 'packed', label: 'Đóng gói', icon: 'package' },
  { key: 'dispatched', label: 'Xuất xưởng', icon: 'truck' },
];
const STATUS_LABELS: Record<ProductionOrderStatus, string> = {
  order_released: 'Đã phát lệnh', in_production: 'Đang sản xuất',
  partially_packed: 'Đóng gói một phần', ready_for_dispatch: 'Sẵn sàng xuất xưởng',
  dispatched: 'Đã xuất xưởng', completed: 'Hoàn thành', cancelled: 'Đã hủy', unknown: 'Chưa xác định',
  manufacturing_completed: 'Hoàn tất sản xuất',
};
const ACTIVE_STATUSES = new Set(['order_released', 'in_production', 'partially_packed', 'ready_for_dispatch']);
const NO_DATA = 'Chưa có dữ liệu';

export class InteriorProductionProjectNotFoundError extends Error {
  constructor() { super('INTERIOR_PRODUCTION_PROJECT_NOT_FOUND'); }
}

export class InteriorProductionProjectSelectionRequiredError extends Error {
  constructor(readonly availableProjects: Array<{ id: string; label: string; code: string }>) {
    super('INTERIOR_PRODUCTION_PROJECT_SELECTION_REQUIRED');
  }
}

/** Pagination prevents silent API row-limit truncation of counts. */
async function readAll<T extends { id: string }>(query: () => InteriorQueryChain<T>): Promise<T[]> {
  const rows: T[] = [];
  const size = 500;
  let cursor: string | undefined;
  for (;;) {
    let page = query().order('id', { ascending: true });
    if (cursor) page = page.gt('id', cursor);
    const { data, error } = await page.range(0, size - 1);
    if (error || !Array.isArray(data)) throw new Error('INTERIOR_PRODUCTION_READ_FAILED');
    rows.push(...data);
    if (data.length < size) return rows;
    const next = data[data.length - 1].id;
    if (cursor && next <= cursor) throw new Error('INTERIOR_PRODUCTION_READ_FAILED');
    cursor = next;
  }
}

async function readProductionProjects(client: SupabaseClient<Database>, tenantId: string): Promise<RawInteriorProject[]> {
  const { data, error } = await interiorRbacRpcClient(client).rpc('interior_list_production_projects');
  if (error || !Array.isArray(data)) throw new Error('INTERIOR_PRODUCTION_READ_FAILED');
  return data.map((value) => {
    if (!isInteriorRbacRecord(value) || value.tenant_id !== tenantId
      || typeof value.id !== 'string' || !value.id.trim()
      || typeof value.name !== 'string' || !value.name.trim()
      || (value.code != null && typeof value.code !== 'string')
      || (value.customer_name != null && typeof value.customer_name !== 'string')
      || (value.status != null && typeof value.status !== 'string')
      || (value.created_at != null && typeof value.created_at !== 'string')) {
      throw new Error('INTERIOR_PRODUCTION_SCOPE_MISMATCH');
    }
    return {
      id: value.id,
      code: typeof value.code === 'string' ? value.code : null,
      name: value.name,
      customer_name: typeof value.customer_name === 'string' ? value.customer_name : null,
      status: typeof value.status === 'string' ? value.status : null,
      created_at: typeof value.created_at === 'string' ? value.created_at : null,
    };
  });
}

function statusOf(value?: string | null): ProductionOrderStatus {
  return value && Object.prototype.hasOwnProperty.call(STATUS_LABELS, value)
    ? value as ProductionOrderStatus : 'unknown';
}

function dateOnly(value?: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

function historyOf(value: unknown): OperationalStatusHistoryEntry[] {
  if (!Array.isArray(value)) return [];
  const actions = new Set(['created', 'started', 'completed', 'approved', 'reopened', 'rejected', 'updated',
    'create', 'start', 'complete', 'approve', 'reopen', 'reject', 'transition']);
  return value.filter((entry): entry is OperationalStatusHistoryEntry => {
    if (!entry || typeof entry !== 'object') return false;
    const e = entry as Record<string, unknown>;
    return typeof e.action === 'string' && actions.has(e.action) && typeof e.toStatus === 'string'
      && typeof e.timestamp === 'string' && Number.isFinite(Date.parse(e.timestamp))
      && ['actorName', 'actorId', 'fromStatus', 'note'].every(k => e[k] == null || typeof e[k] === 'string');
  });
}

function kpi(value: number, label: string, iconName: string): ProductionKpiItem {
  return { rawValue: value, formattedValue: String(value), label, iconName,
    trendLabel: '', trendDirection: 'up', trendColorClass: '', sparklineSvgPath: '',
    iconClass: 'text-emerald-700', bgClass: 'bg-emerald-50' };
}

export class InteriorProductionAnalyticsService {
  public static getArchitectureNotice() {
    return { title: 'Theo dõi sản xuất theo hồ sơ đã lưu',
      description: 'Công đoạn lấy từ hồ sơ đã lưu. Phát lệnh yêu cầu BOM và hồ sơ đã duyệt, cùng vật tư khả dụng; hệ thống kiểm tra lại điều kiện khi ghi lệnh.',
      bridgeBadgeLabel: 'Sản xuất xưởng' };
  }

  public static async getProductionOverview(
    tenantId?: string, projectId?: string, supabaseClient?: SupabaseClient<Database>,
  ): Promise<ProductionOverviewResponse> {
    if (!tenantId || !supabaseClient) throw new Error('INTERIOR_PRODUCTION_CONTEXT_REQUIRED');
    // Project choices come from a narrowly scoped RPC so production readers do
    // not need project:read merely to see projects containing production work.
    const client = supabaseClient as unknown as InteriorQueryClient;
    const projects = await readProductionProjects(supabaseClient, tenantId);
    projects.sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? '') || a.id.localeCompare(b.id));
    const activeProject = projectId
      ? projects.find(p => p.id === projectId || p.code === projectId)
      : projects.length === 1 ? projects[0] : undefined;
    if (projectId && !activeProject) throw new InteriorProductionProjectNotFoundError();
    if (!activeProject && projects.length > 0) {
      throw new InteriorProductionProjectSelectionRequiredError(projects.map(p => ({
        id: p.id,
        code: p.code ?? '',
        label: `${p.name}${p.code ? ` (${p.code})` : ''}`,
      })));
    }
    const orders = activeProject ? await readAll(() => client.from<RawInteriorProductionOrder>('interior_production_orders')
      .select('id,tenant_id,project_id,order_number,status,scheduled_completion_date,workshop_manager_name,created_at,created_by_name,started_at,started_by_name,completed_at,completed_by_name,status_history')
      .eq('tenant_id', tenantId).eq('project_id', activeProject.id)) : [];
    orders.sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? '') || a.id.localeCompare(b.id));
    if (orders.some(o => o.tenant_id !== tenantId || o.project_id !== activeProject?.id)) {
      throw new Error('INTERIOR_PRODUCTION_SCOPE_MISMATCH');
    }
    const items: RawInteriorProductionOrderItem[] = [];
    for (let i = 0; i < orders.length; i += 100) {
      const ids = orders.slice(i, i + 100).map(o => o.id);
      const batch = await readAll(() => client.from<RawInteriorProductionOrderItem>('interior_production_order_items')
        .select('id,tenant_id,production_order_id,room_zone_name,item_name,current_stage')
        .eq('tenant_id', tenantId).in('production_order_id', ids));
      if (batch.some(item => item.tenant_id !== tenantId || !ids.includes(item.production_order_id))) {
        throw new Error('INTERIOR_PRODUCTION_SCOPE_MISMATCH');
      }
      items.push(...batch);
    }
    if (activeProject) {
      const manufacturing = await readManufacturingInteriorOrders(supabaseClient, tenantId, activeProject.id);
      if (!manufacturing.available) throw new Error('MANUFACTURING_ORDER_READBACK_UNAVAILABLE');
      if (manufacturing.orders.some(order => orders.some(existing => existing.id === order.id))) throw new Error('INTERIOR_PRODUCTION_IDENTITY_CONFLICT');
      orders.push(...manufacturing.orders);
      items.push(...manufacturing.items);
      orders.sort((a,b) => (b.created_at ?? '').localeCompare(a.created_at ?? '') || a.id.localeCompare(b.id));
    }
    const byOrder = new Map<string, RawInteriorProductionOrderItem[]>();
    for (const item of items) {
      const list = byOrder.get(item.production_order_id) ?? [];
      list.push(item);
      byOrder.set(item.production_order_id, list);
    }
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const rows: ProductionOrderTableRow[] = orders.map(order => {
      const orderItems = byOrder.get(order.id) ?? [];
      const status = statusOf(order.status);
      const deadline = dateOnly(order.scheduled_completion_date);
      const isDelayed = Boolean(deadline && deadline < today && ACTIVE_STATUSES.has(status));
      const stageCounts = new Map<string, number>();
      for (const item of orderItems) {
        const key = item.current_stage || 'unknown';
        stageCounts.set(key, (stageCounts.get(key) ?? 0) + 1);
      }
      const currentStageName = [...stageCounts].map(([key, count]) =>
        `${orderItems.flatMap(item => item.routing_stages ?? []).find(stage => stage.key === key)?.label ?? STAGES.find(s => s.key === key)?.label ?? 'Chưa xác định'} (${count})`).join(', ') || NO_DATA;
      const roomCategory = [...new Set(orderItems.map(item => item.room_zone_name?.trim()).filter(Boolean))].join(', ') || NO_DATA;
      const total = order.routing_total_operations;
      const done = order.routing_completed_operations;
      const progressPercent = typeof total === 'number' && total > 0 && typeof done === 'number' && done >= 0 && done <= total
        ? Math.round(done / total * 100) : null;
      return {
        ...(order.manufacturing_order_id ? { sourceKind: 'manufacturing' as const } : {}),
        id: order.order_number || order.id, recordId: order.id, project: activeProject?.name ?? NO_DATA,
        roomCategory, currentStageName, progressPercent, progressFormatted: progressPercent === null ? NO_DATA : `${progressPercent}% công đoạn`, progressBarColor: '#2D7A4F',
        deadlineFormatted: deadline ? deadline.split('-').reverse().join('/') : '—',
        status, isDelayed, statusLabel: STATUS_LABELS[status],
        statusBadgeClass: status === 'completed' ? 'bg-blue-100 text-blue-700' : status === 'cancelled'
          ? 'bg-slate-100 text-slate-600' : 'bg-green-100 text-green-700',
        actionMenuOptions: ['Xem dấu vết'], workshopManagerName: order.workshop_manager_name || null,
        createdAt: order.created_at, createdByName: order.created_by_name,
        startedAt: order.started_at, startedByName: order.started_by_name,
        completedAt: order.completed_at, completedByName: order.completed_by_name,
        executionDuration: status === 'completed' && !order.completed_at ? null
          : computeOperationalLeadTime(order.started_at, order.completed_at),
        statusHistory: historyOf(order.status_history),
      };
    });
    const delayedRows = rows.filter(r => r.isDelayed);
    const inProductionCount = rows.filter(r => r.status === 'in_production').length;
    const completedCount = rows.filter(r => r.status === 'completed' || r.status === 'manufacturing_completed').length;
    const routed = items.flatMap(item => item.routing_stages ?? []);
    const legacy = items.filter(item => !item.routing_stages?.length);
    const definitions = routed.length ? [...new Map([
      ...routed.map(stage => [stage.key, {key: stage.key, label: stage.label, icon: STAGES.find(s => s.key === stage.key)?.icon ?? 'settings'}] as const),
      ...STAGES.filter(stage => legacy.some(item => item.current_stage === stage.key)).map(stage => [stage.key, stage] as const),
    ]).values()] : STAGES;
    const unknownCount = legacy.filter(item => !definitions.some(s => s.key === item.current_stage)).length;
    const workflowStages: ProductionWorkflowStage[] = definitions.map((s, i) => {
      const entries = routed.filter(stage => stage.key === s.key);
      const legacyCount = legacy.filter(item => item.current_stage === s.key).length;
      const completed = entries.filter(stage => stage.status === 'completed').length;
      const count = entries.length + legacyCount;
      const status = count > 0 && completed === count ? 'completed' : legacyCount > 0 || entries.some(stage => ['in_progress','blocked','ready'].includes(stage.status)) ? 'in_progress' : 'pending';
      return { stageNumber: i + 1, key: s.key, label: s.label, itemCount: count,
        status, statusBadge: entries.length ? `${completed}/${count} hoàn tất${entries.some(stage => stage.status === 'blocked') ? ' · Có vướng mắc' : ''}` : `${count} hạng mục`, iconName: s.icon,
        iconBgClass: count > 0 ? 'bg-green-100' : 'bg-slate-50', iconColorClass: count > 0 ? 'text-green-700' : 'text-slate-400',
        borderClass: count > 0 ? 'border-green-200' : 'border-slate-200' };
    });
    if (unknownCount) workflowStages.push({ stageNumber: workflowStages.length + 1, key: 'unknown', label: 'Chưa xác định',
      itemCount: unknownCount, status: 'pending', statusBadge: `${unknownCount} hạng mục`, iconName: 'clipboard-check',
      iconBgClass: 'bg-slate-50', iconColorClass: 'text-slate-400', borderClass: 'border-slate-200' });
    return {
      realtimeScope: { tenantId, projectId: activeProject?.id ?? null },
      projectHeader: { id: activeProject?.id ?? '', code: activeProject?.code ?? '', name: activeProject?.name ?? 'Chưa có dự án',
        selectorLabel: activeProject?.name ?? 'Chưa có dự án', clientName: activeProject?.customer_name || NO_DATA,
        status: activeProject?.status ?? '', statusLabel: activeProject?.status ?? NO_DATA },
      availableProjects: projects.map(p => ({ id: p.id, code: p.code ?? '', label: `${p.name}${p.code ? ` (${p.code})` : ''}` })),
      architectureNotice: this.getArchitectureNotice(),
      kpis: { totalOrders: kpi(rows.length, 'Tổng lệnh sản xuất', 'list-checks'),
        inProductionOrders: kpi(inProductionCount, 'Đang sản xuất', 'play-circle'),
        completedOrders: kpi(completedCount, 'Hoàn thành', 'check-circle'),
        needsAttentionOrders: kpi(delayedRows.length, 'Trễ hạn', 'alert-triangle') },
      workflowStages,
      efficiencyMetrics: { title: 'Hiệu suất sản xuất', overallRate: null, overallRateFormatted: '—', overallRateLabel: NO_DATA,
        trendLabel: '', trendColorClass: '', donutDashArray: '', donutDashOffset: '', stages: [],
        unavailableReason: 'Chưa có dữ liệu đo thời gian và hiệu suất từng công đoạn.' },
      timelineChart: { title: 'Tiến độ sản xuất theo thời gian', range: '7 ngày', availableRanges: [], yAxisLabels: [],
        legendPlanned: 'Kế hoạch', legendActual: 'Thực tế', points: [], plannedSvgPath: '', actualSvgPath: '',
        unavailableReason: 'Chưa có lịch sử đo tiến độ để đối chiếu kế hoạch và thực tế.' },
      ordersTable: { title: 'Danh sách lệnh sản xuất', searchPlaceholder: 'Tìm mã lệnh, dự án, hạng mục...', filterLabel: 'Bộ lọc',
        headers: ['Mã lệnh SX', 'Dự án', 'Hạng mục', 'Công đoạn', 'Tiến độ', 'Khởi tạo & Phụ trách', 'Hạn hoàn thành', 'Dấu vết & Lead Time', 'Trạng thái'],
        tabs: [{ id: 'all', label: 'Tất cả', count: rows.length, active: true },
          { id: 'in_production', label: 'Đang sản xuất', count: inProductionCount, active: false },
          { id: 'delayed', label: 'Trễ hạn', count: delayedRows.length, active: false },
          { id: 'completed', label: 'Hoàn thành', count: completedCount, active: false }], rows },
      alerts: { title: 'Cảnh báo sản xuất', viewAllLabel: 'Xem lệnh trễ hạn', items: delayedRows.map(row => ({
        id: row.recordId, severity: 'warning', message: `Lệnh ${row.id} quá hạn ${row.deadlineFormatted}`,
        timeFormatted: row.deadlineFormatted, iconType: 'triangle-alert', iconClass: 'text-amber-600' })) },
      workshopCapacities: { title: 'Năng suất theo xưởng', detailLabel: 'Chưa khả dụng', yAxisLabels: [], workshops: [],
        unavailableReason: 'Chưa có số liệu công suất và sản lượng theo xưởng.' },
    };
  }
}
