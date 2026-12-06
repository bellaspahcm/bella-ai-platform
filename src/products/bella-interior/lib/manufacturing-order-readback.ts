import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.types';
import type { RawInteriorProductionOrder, RawInteriorProductionOrderItem } from '../domain/interior-query.types';
import { interiorRbacRpcClient, isInteriorRbacRecord, validInteriorUuid } from './rbac-api';

export async function readManufacturingInteriorOrders(client: SupabaseClient<Database>, tenantId: string, projectId: string) {
  const orders: RawInteriorProductionOrder[] = [];
  const items: RawInteriorProductionOrderItem[] = [];
  let afterId: string | null = null;
  for (;;) {
    const { data, error } = await interiorRbacRpcClient(client).rpc('manufacturing_list_interior_orders', { p_project_id: projectId, p_after_id: afterId });
    if (error?.code === 'PGRST202' && afterId === null) return { orders, items, available: false };
    if (error || !isInteriorRbacRecord(data) || !Array.isArray(data.orders) || !Array.isArray(data.items)) throw new Error('MANUFACTURING_ORDER_READ_FAILED');
    const ids = new Set<string>();
    let previous=afterId;
    for (const row of data.orders) {
      if (!isInteriorRbacRecord(row) || !validInteriorUuid(row.id) || row.tenant_id !== tenantId || row.project_id !== projectId
        || (previous !== null && row.id <= previous) || ids.has(row.id) || typeof row.order_number !== 'string' || typeof row.status !== 'string') throw new Error('MANUFACTURING_ORDER_SCOPE_MISMATCH');
      ids.add(row.id);
      previous=row.id;
      orders.push({ id: row.id, manufacturing_order_id: row.id, tenant_id: tenantId, project_id: projectId, order_number: row.order_number, status: row.status,
        started_at: typeof row.started_at === 'string' ? row.started_at : null,
        routing_total_operations: typeof row.routing_total_operations === 'number' && Number.isInteger(row.routing_total_operations) && row.routing_total_operations >= 0 ? row.routing_total_operations : null,
        routing_completed_operations: typeof row.routing_completed_operations === 'number' && Number.isInteger(row.routing_completed_operations) && row.routing_completed_operations >= 0 ? row.routing_completed_operations : null,
        created_at: typeof row.created_at === 'string' ? row.created_at : null, created_by_name: typeof row.created_by_name === 'string' ? row.created_by_name : null,
        completed_at: typeof row.completed_at === 'string' ? row.completed_at : null,
        scheduled_completion_date: typeof row.scheduled_completion_date === 'string' ? row.scheduled_completion_date : null });
    }
    for (const row of data.items) {
      if (!isInteriorRbacRecord(row) || !validInteriorUuid(row.id) || row.tenant_id !== tenantId || typeof row.production_order_id !== 'string' || !ids.has(row.production_order_id)) throw new Error('MANUFACTURING_ITEM_SCOPE_MISMATCH');
      items.push({ id: row.id, tenant_id: tenantId, production_order_id: row.production_order_id,
        routing_stages: Array.isArray(row.routing_stages) ? row.routing_stages.map(stage => {
          if (!isInteriorRbacRecord(stage) || typeof stage.key !== 'string' || typeof stage.label !== 'string'
            || typeof stage.status !== 'string' || !['planned','ready','in_progress','blocked','completed'].includes(stage.status)) throw new Error('MANUFACTURING_ROUTING_READ_FAILED');
          return { key: stage.key, label: stage.label, status: stage.status,
            startedAt: typeof stage.startedAt === 'string' ? stage.startedAt : null,
            completedAt: typeof stage.completedAt === 'string' ? stage.completedAt : null };
        }) : [],
        room_zone_name: typeof row.room_zone_name === 'string' ? row.room_zone_name : null,
        item_name: typeof row.item_name === 'string' ? row.item_name : null,
        current_stage: typeof row.current_stage === 'string' ? row.current_stage : null });
    }
    if (data.orders.length < 250) return { orders, items, available: true };
    afterId = orders[orders.length-1].id;
  }
}
