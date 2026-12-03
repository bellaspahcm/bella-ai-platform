import { NextResponse } from 'next/server';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { interiorJsonBody, interiorRbacRpcClient, isInteriorRbacRecord, validInteriorUuid } from '@/products/bella-interior/lib/rbac-api';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

export async function GET(request: Request): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;
  const { data, error } = await interiorRbacRpcClient(ctx.supabase).rpc('interior_list_factories');
  if (error || !isInteriorRbacRecord(data)) return NextResponse.json({ error: 'Không tải được danh sách xưởng.' }, { status: 503, headers });
  return NextResponse.json({ data }, { headers });
}

async function mutate(request: Request, update: boolean): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;
  const body = await interiorJsonBody(request);
  if (!body || (update && !validInteriorUuid(body.id)) || ['name', 'code', 'address', 'phone', 'contact'].some(key => typeof body[key] !== 'string')) {
    return NextResponse.json({ error: 'Thông tin xưởng không hợp lệ.' }, { status: 400, headers });
  }
  const { data, error } = await interiorRbacRpcClient(ctx.supabase).rpc(update ? 'interior_update_factory' : 'interior_create_factory', {
    ...(update ? { p_id: body.id } : {}),
    p_name: body.name, p_code: body.code, p_address: body.address, p_phone: body.phone, p_contact: body.contact,
  });
  if (error || !isInteriorRbacRecord(data) || !validInteriorUuid(data.id)) {
    const status = error?.code === '42501' ? 403 : error?.code === '23505' ? 409 : error?.code === '22023' ? 400 : 503;
    return NextResponse.json({ error: status === 409 ? 'Mã xưởng đã tồn tại.' : 'Không lưu được xưởng. Kiểm tra thông tin và quyền truy cập.' }, { status, headers });
  }
  return NextResponse.json({ data }, { status: update ? 200 : 201, headers });
}

export async function POST(request: Request): Promise<NextResponse> { return mutate(request, false); }
export async function PATCH(request: Request): Promise<NextResponse> { return mutate(request, true); }
