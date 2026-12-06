import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.types';

interface StockRpcClient {
  rpc(name: 'logistics_change_interior_legacy_stock' | 'logistics_return_interior_production_material', args: Record<string, unknown>): PromiseLike<{
    data: unknown; error: { code?: string; message?: string } | null;
  }>;
}

export async function returnLinkedProductionMaterial(client: SupabaseClient<Database>, input: {
  projectId: string; orderId: string; itemId: string; quantity: number; notes: string; commandKey: string;
}): Promise<{ handled: true; newStock: number }> {
  const {data,error}=await (client as unknown as StockRpcClient).rpc('logistics_return_interior_production_material',{
    p_project_id:input.projectId,p_order_id:input.orderId,p_item_id:input.itemId,
    p_quantity:input.quantity,p_notes:input.notes,p_command_key:input.commandKey,
  });
  if(error)throw new Error('Không thể hoàn vật tư. Kiểm tra quyền, trạng thái lệnh và số lượng đã xuất.');
  if(!data||typeof data!=='object'||Array.isArray(data)||!('handled' in data)||data.handled!==true
    ||!('newStock' in data)||typeof data.newStock!=='number'||!Number.isFinite(data.newStock))throw new Error('Chưa xác nhận số tồn sau khi hoàn.');
  return {handled:true,newStock:data.newStock};
}

/** Typed boundary for the additive RPC until deployed schema types are generated. */
export async function changeLinkedLegacyStock(client: SupabaseClient<Database>, input: {
  itemId: string; change: number; unitPrice?: number; notes?: string; commandKey: string; orderId?: string;
}): Promise<{ handled: false } | { handled: true; newStock: number }> {
  const { data, error } = await (client as unknown as StockRpcClient).rpc('logistics_change_interior_legacy_stock', {
    p_item_id: input.itemId, p_change: input.change, p_unit_price: input.unitPrice ?? null,
    p_notes: input.notes ?? '', p_command_key: input.commandKey, p_order_id: input.orderId ?? null,
  });
  // Before this additive module deploys there cannot be linked legacy records.
  if (error?.code === 'PGRST202') return { handled: false };
  if (error) throw new Error('Không thể ghi biến động kho. Kiểm tra quyền, số tồn khả dụng và vật tư đã giữ cho sản xuất.');
  if (!data || typeof data !== 'object' || Array.isArray(data) || !('handled' in data)) throw new Error('Kết quả ghi kho không hợp lệ.');
  if (data.handled === false) return { handled: false };
  if (data.handled !== true || !('newStock' in data) || typeof data.newStock !== 'number' || !Number.isFinite(data.newStock)) throw new Error('Chưa xác nhận số tồn sau khi ghi.');
  return { handled: true, newStock: data.newStock };
}
