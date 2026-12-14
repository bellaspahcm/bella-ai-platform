import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.types';
import { InteriorProductionAnalyticsService as Service } from '../services/interior-production-analytics.service';

type Row = Record<string, unknown>;
const project = { id: 'project-a', name: 'Dự án A', code: 'PRJ-A' };
const order = { id: 'order-a', tenant_id: 'tenant-a', project_id: 'project-a', order_number: 'PO-A',
  status: 'order_released', scheduled_completion_date: '2026-12-10', workshop_manager_name: 'Phụ trách thật' };
const item = { id: 'item-a', tenant_id: 'tenant-a', production_order_id: 'order-a',
  room_zone_name: 'Tầng 2', item_name: 'Tủ áo', current_stage: 'drilling' };

function database(tables: Record<string, Row[]> = {}, failTable?: string) {
  const calls: Array<{ table: string; eq: Array<[string, unknown]>; inside: Array<[string, readonly string[]]> }> = [];
  const data = { interior_projects: [project], interior_production_orders: [order], interior_production_order_items: [item], ...tables };
  const from = jest.fn((table: string) => {
    const call = { table, eq: [] as Array<[string, unknown]>, inside: [] as Array<[string, readonly string[]]> };
    calls.push(call);
    let cursor: string | undefined;
    const chain: { select: jest.Mock; eq: jest.Mock; in: jest.Mock; order: jest.Mock; range: jest.Mock; gt: jest.Mock } = {
      select: jest.fn(() => chain),
      eq: jest.fn((key: string, value: unknown) => { call.eq.push([key, value]); return chain; }),
      in: jest.fn((key: string, values: readonly string[]) => { call.inside.push([key, values]); return chain; }),
      order: jest.fn(() => chain),
      gt: jest.fn((_column: string, value: string) => { cursor = value; return chain; }),
      range: jest.fn(async (start: number, end: number) => ({
        data: [...(data[table as keyof typeof data] ?? [])].sort((a, b) => String(a.id).localeCompare(String(b.id)))
          .filter(row => !cursor || String(row.id) > cursor).slice(start, end + 1),
        error: table === failTable ? { message: 'DB failure' } : null,
      })),
    };
    return chain;
  });
  const rpc = jest.fn(async (name: string) => name === 'interior_list_production_projects'
    ? { data: (data.interior_projects ?? []).map(row => ({ tenant_id: 'tenant-a', ...row })), error: null }
    : { data: { orders: [], items: [] }, error: null });
  return { client: { from, rpc } as unknown as SupabaseClient<Database>, calls };
}

describe('production analytics persisted read model', () => {
  beforeEach(() => { jest.useFakeTimers(); jest.setSystemTime(new Date('2026-11-30T12:00:00Z')); });
  afterEach(() => {jest.useRealTimers();jest.restoreAllMocks();});

  it('uses persisted routing completion counts and timestamps, without showing completed operations as active', async () => {
    const db=database({interior_production_orders:[],interior_production_order_items:[]});
    jest.mocked(db.client.rpc).mockImplementation(async (name: string) => name === 'interior_list_production_projects'
      ? { data: [{ ...project, tenant_id: 'tenant-a' }], error: null } as never
      : ({error:null,count:null,status:200,statusText:'OK',data:{orders:[{
        id:'123e4567-e89b-42d3-a456-426614174007',tenant_id:'tenant-a',project_id:'project-a',order_number:'MFG-1',
        status:'manufacturing_completed',started_at:'2026-11-30T01:00:00Z',completed_at:'2026-11-30T03:00:00Z',
        routing_total_operations:2,routing_completed_operations:2,
      }],items:[{id:'123e4567-e89b-42d3-a456-426614174008',tenant_id:'tenant-a',production_order_id:'123e4567-e89b-42d3-a456-426614174007',room_zone_name:'Bếp',item_name:'Tủ',current_stage:'packed',
        routing_stages:[{key:'cutting_cnc',label:'Cắt CNC',status:'completed',startedAt:'2026-11-30T01:00:00Z',completedAt:'2026-11-30T02:00:00Z'},
          {key:'packed',label:'Đóng gói',status:'completed',startedAt:'2026-11-30T02:00:00Z',completedAt:'2026-11-30T03:00:00Z'}]}]}} as never));
    const result=await Service.getProductionOverview('tenant-a','project-a',db.client);
    expect(result.ordersTable.rows[0]).toMatchObject({progressPercent:100,progressFormatted:'100% công đoạn',startedAt:'2026-11-30T01:00:00Z'});
    expect(result.workflowStages).toHaveLength(2);
    expect(result.workflowStages.every(stage=>stage.status==='completed')).toBe(true);
    expect(result.kpis.completedOrders.rawValue).toBe(1);
    expect(result.timelineChart.points).toEqual([]);
  });

  it('requires an authenticated database context; never returns samples', async () => {
    await expect(Service.getProductionOverview()).rejects.toThrow('CONTEXT_REQUIRED');
    await expect(Service.getProductionOverview('', undefined, database().client)).rejects.toThrow('CONTEXT_REQUIRED');
  });

  it('uses item stages/rooms and the actual manager, preserving released status and unknown percent', async () => {
    const db = database();
    const result = await Service.getProductionOverview('tenant-a', 'PRJ-A', db.client);
    expect(result.ordersTable.rows[0]).toMatchObject({ id: 'PO-A', recordId: 'order-a', project: 'Dự án A',
      roomCategory: 'Tầng 2', currentStageName: 'Khoan liên kết (1)', progressPercent: null,
      status: 'order_released', statusLabel: 'Đã phát lệnh', workshopManagerName: 'Phụ trách thật' });
    expect(result.kpis.inProductionOrders.rawValue).toBe(0);
    expect(result.workflowStages.find(s => s.key === 'drilling')?.itemCount).toBe(1);
    expect(result.workflowStages.find(s => s.key === 'cutting_cnc')?.itemCount).toBe(0);
    expect(result.workflowStages.some(s => s.status === 'completed')).toBe(false);
    expect(db.calls.every(c => c.eq.some(([key, value]) => key === 'tenant_id' && value === 'tenant-a'))).toBe(true);
    expect(db.calls.find(c => c.table === 'interior_production_orders')?.eq).toContainEqual(['project_id', 'project-a']);
    expect(db.calls.find(c => c.table === 'interior_production_order_items')?.inside).toContainEqual(['production_order_id', ['order-a']]);
  });

  it('has no fake charts, capacities, trend, or attribution', async () => {
    const result = await Service.getProductionOverview('tenant-a', 'project-a', database().client);
    expect(result.efficiencyMetrics.overallRate).toBeNull();
    expect(result.timelineChart.points).toEqual([]);
    expect(result.timelineChart.availableRanges).toEqual([]);
    expect(result.workshopCapacities.workshops).toEqual([]);
    expect(Object.values(result.kpis).every(k => !k.trendLabel && !k.sparklineSvgPath)).toBe(true);
    expect(result.ordersTable.rows[0].createdByName).toBeUndefined();
    expect(result.ordersTable.rows[0].executionDuration).toBeNull();
  });

  it('maps stored audit data and computes duration from actual timestamps', async () => {
    const history = [{ action: 'started', toStatus: 'in_production', timestamp: '2026-11-28T00:00:00Z', actorName: 'Người thực hiện' }];
    const db = database({ interior_production_orders: [{ ...order, status: 'completed', created_at: '2026-11-27T00:00:00Z',
      created_by_name: 'Người tạo', started_at: '2026-11-28T00:00:00Z', started_by_name: 'Người thực hiện',
      completed_at: '2026-11-29T00:00:00Z', completed_by_name: 'Người hoàn thành', status_history: history }] });
    const result = await Service.getProductionOverview('tenant-a', 'project-a', db.client);
    expect(result.ordersTable.rows[0]).toMatchObject({ createdByName: 'Người tạo', startedByName: 'Người thực hiện',
      completedByName: 'Người hoàn thành', statusHistory: history, executionDuration: '1 ngày' });
    expect(result.kpis.completedOrders.rawValue).toBe(1);
  });

  it('counts only real overdue active orders without overwriting their status', async () => {
    const db = database({ interior_production_orders: [
      { ...order, scheduled_completion_date: '2026-11-29' },
      { ...order, id: 'cancelled', status: 'cancelled', scheduled_completion_date: '2026-11-20' },
      { ...order, id: 'completed', status: 'completed', scheduled_completion_date: '2026-11-20' },
      { ...order, id: 'dispatched', status: 'dispatched', scheduled_completion_date: '2026-11-20' },
    ] });
    const result = await Service.getProductionOverview('tenant-a', 'project-a', db.client);
    expect(result.kpis.needsAttentionOrders.rawValue).toBe(1);
    expect(result.ordersTable.rows.find(row => row.recordId === 'order-a')).toMatchObject({ status: 'order_released', isDelayed: true });
    expect(result.alerts.items).toHaveLength(1);
    expect(result.alerts.items[0].message).toContain('PO-A');
    expect(result.alerts.items[0].message).toContain('29/11/2026');
  });

  it('does not consider today overdue before the Vietnam day ends', async () => {
    jest.setSystemTime(new Date('2026-11-29T18:00:00Z'));
    const db = database({ interior_production_orders: [{ ...order, scheduled_completion_date: '2026-11-30' }] });
    expect((await Service.getProductionOverview('tenant-a', 'project-a', db.client)).alerts.items).toEqual([]);
  });

  it('rejects unknown project instead of silently switching to the first project', async () => {
    const db = database();
    await expect(Service.getProductionOverview('tenant-a', 'not-authorized', db.client)).rejects.toThrow('PROJECT_NOT_FOUND');
    expect(db.calls.map(c => c.table)).toEqual([]);
  });

  it.each(['interior_production_orders', 'interior_production_order_items'])('propagates %s query errors', async table => {
    await expect(Service.getProductionOverview('tenant-a', 'project-a', database({}, table).client)).rejects.toThrow('READ_FAILED');
  });

  it('returns genuine empty state with no projects or orders', async () => {
    const result = await Service.getProductionOverview('tenant-a', undefined, database({ interior_projects: [] }).client);
    expect(result.projectHeader.id).toBe('');
    expect(result.ordersTable.rows).toEqual([]);
    expect(result.kpis.totalOrders.rawValue).toBe(0);
    expect(result.alerts.items).toEqual([]);
  });

  it('keeps missing items/invalid dates/history unavailable', async () => {
    const db = database({ interior_production_orders: [{ ...order, status: 'completed', scheduled_completion_date: '2026-02-30',
      status_history: [{ action: 'started', toStatus: 'in_production', timestamp: 'bad' }] }], interior_production_order_items: [] });
    const row = (await Service.getProductionOverview('tenant-a', 'project-a', db.client)).ordersTable.rows[0];
    expect(row).toMatchObject({ roomCategory: 'Chưa có dữ liệu', currentStageName: 'Chưa có dữ liệu', deadlineFormatted: '—',
      executionDuration: null, statusHistory: [], progressPercent: null });
  });

  it('preserves mixed and unknown item stages rather than inventing one current stage', async () => {
    const db = database({ interior_production_order_items: [item, { ...item, id: 'b', current_stage: 'packed' }, { ...item, id: 'c', current_stage: 'unexpected' }] });
    const result = await Service.getProductionOverview('tenant-a', 'project-a', db.client);
    for (const stage of ['Khoan liên kết (1)', 'Đóng gói (1)', 'Chưa xác định (1)']) {
      expect(result.ordersTable.rows[0].currentStageName).toContain(stage);
    }
    expect(result.workflowStages.find(s => s.key === 'unknown')?.itemCount).toBe(1);
  });

  it.each<[string, Row]>([
    ['interior_production_orders', { ...order, tenant_id: 'other-tenant' }],
    ['interior_production_orders', { ...order, project_id: 'other-project' }],
    ['interior_production_order_items', { ...item, production_order_id: 'other-order' }],
    ['interior_production_order_items', { ...item, tenant_id: 'other-tenant' }],
  ])('fails closed for inconsistent %s rows', async (table, badRow) => {
    await expect(Service.getProductionOverview('tenant-a', 'project-a', database({ [table]: [badRow] }).client)).rejects.toThrow('SCOPE_MISMATCH');
  });

  it('reads beyond the first page so a 501-item stage count is accurate', async () => {
    const db = database({ interior_production_order_items: Array.from({ length: 501 }, (_, i) => ({ ...item, id: `item-${i}` })) });
    const result = await Service.getProductionOverview('tenant-a', 'project-a', db.client);
    expect(result.workflowStages.find(s => s.key === 'drilling')?.itemCount).toBe(501);
  });
});
