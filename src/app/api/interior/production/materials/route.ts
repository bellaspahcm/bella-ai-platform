import { NextResponse } from 'next/server';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { interiorRbacRpcClient, isInteriorRbacRecord, validInteriorUuid } from '@/products/bella-interior/lib/rbac-api';
export const dynamic='force-dynamic';
export async function GET(request:Request) {
  const ctx=await resolveInteriorContext(request);if(!ctx.ok)return ctx.response;
  const query=new URL(request.url).searchParams;
  if(!validInteriorUuid(query.get('projectId'))||!validInteriorUuid(query.get('orderId')))return NextResponse.json({success:false},{status:400});
  const {data,error}=await interiorRbacRpcClient(ctx.supabase).rpc('manufacturing_list_interior_order_materials',{p_project_id:query.get('projectId'),p_order_id:query.get('orderId')});
  if(error||!isInteriorRbacRecord(data))return NextResponse.json({success:false,error:'Không đọc được vật tư của lệnh.'},{status:error?.code==='42501'?403:error?.code==='P0002'?404:503});
  return NextResponse.json({success:true,data},{headers:{'Cache-Control':'no-store'}});
}
