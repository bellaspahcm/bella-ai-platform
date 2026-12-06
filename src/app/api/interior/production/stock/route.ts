import { NextResponse } from 'next/server';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { interiorJsonBody, interiorRbacRpcClient, isInteriorRbacRecord, validInteriorUuid } from '@/products/bella-interior/lib/rbac-api';
import { changeLinkedLegacyStock, returnLinkedProductionMaterial } from '@/platform/logistics/warehouse/legacy-stock.adapter';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };
const fail = (status: number) => NextResponse.json({ success: false, error: 'Không thể xử lý kho. Kiểm tra dữ liệu, quyền và số lượng khả dụng.' }, { status, headers });

export async function GET(request: Request) {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;
  try {
    const { data, error } = await interiorRbacRpcClient(ctx.supabase).rpc('logistics_list_interior_legacy_stock');
    if (error || !isInteriorRbacRecord(data)) return fail(error?.code === '42501' ? 403 : 503);
    return NextResponse.json({ success: true, data }, { headers });
  } catch { return fail(503); }
}

export async function POST(request: Request) {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;
  const body = await interiorJsonBody(request);
  if (!body) return fail(400);
  try {
    if(body.action==='return') {
      if(!validInteriorUuid(body.projectId)||!validInteriorUuid(body.orderId)||!validInteriorUuid(body.itemId)
        ||typeof body.quantity!=='number'||!Number.isFinite(body.quantity)||body.quantity<=0
        ||typeof body.idempotencyKey!=='string'||!body.idempotencyKey||body.idempotencyKey.length>160)return fail(400);
      const result=await returnLinkedProductionMaterial(ctx.supabase,{
        projectId:body.projectId,orderId:body.orderId,itemId:body.itemId,quantity:body.quantity,
        notes:typeof body.notes==='string'?body.notes:'',commandKey:body.idempotencyKey,
      });
      return NextResponse.json({success:true,data:result},{headers});
    }
    if (body.action === 'move') {
      if (!validInteriorUuid(body.itemId) || !validInteriorUuid(body.orderId) || typeof body.quantity !== 'number' || !Number.isFinite(body.quantity) || body.quantity <= 0
        || typeof body.idempotencyKey !== 'string' || !body.idempotencyKey || body.idempotencyKey.length > 160) return fail(400);
      const result = await changeLinkedLegacyStock(ctx.supabase, {
        itemId: body.itemId, change: -body.quantity, orderId: body.orderId,
        commandKey: body.idempotencyKey, notes: typeof body.notes === 'string' ? body.notes : '',
      });
      return result.handled ? NextResponse.json({ success: true, data: result }, { headers }) : fail(422);
    }
    const rpc = interiorRbacRpcClient(ctx.supabase);
    let response: Awaited<ReturnType<typeof rpc.rpc>>;
    if (body.action === 'link' && validInteriorUuid(body.itemId) && validInteriorUuid(body.warehouseId)) {
      response = await rpc.rpc('logistics_link_interior_inventory_item', { p_item_id: body.itemId, p_location_id: body.warehouseId });
    } else if (body.action === 'create_warehouse' && typeof body.name === 'string' && typeof body.code === 'string' && typeof body.address === 'string') {
      response = await rpc.rpc('logistics_create_interior_warehouse', { p_name: body.name, p_code: body.code, p_address: body.address });
    } else return fail(400);
    if (response.error || !isInteriorRbacRecord(response.data)) return fail(response.error?.code === '42501' ? 403 : response.error?.code === '23505' ? 409 : 422);
    return NextResponse.json({ success: true, data: response.data }, { headers });
  } catch { return fail(503); }
}
