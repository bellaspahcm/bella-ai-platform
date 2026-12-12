import { NextRequest, NextResponse } from 'next/server';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { interiorJsonBody, interiorRbacRpcClient, isInteriorRbacRecord, validInteriorUuid } from '@/products/bella-interior/lib/rbac-api';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store, max-age=0' };

function failure(error: { code?: string; message?: string } | null, fallback: string): NextResponse {
  const code = error?.message?.match(/INTERIOR_[A-Z0-9_]+|MANUFACTURING_[A-Z0-9_]+/)?.[0] ?? fallback;
  const status = error?.code === '42501' ? 403 : error?.code === 'P0002' ? 404
    : error?.code === '23505' ? 409 : error?.code === '23514' || error?.code === '22023' ? 422 : 503;
  return NextResponse.json({ success: false, error: code }, { status, headers });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;
  const params = request.nextUrl.searchParams;
  const projectId = params.get('projectId');
  const contractId = params.get('contractId');
  const bomRevisionId = params.get('bomRevisionId');
  const factoryId = params.get('factoryId');
  const sourceLocationId = params.get('warehouseId');
  if (!validInteriorUuid(projectId) || !validInteriorUuid(contractId) || !validInteriorUuid(bomRevisionId)
    || !validInteriorUuid(factoryId) || !validInteriorUuid(sourceLocationId)) {
    return NextResponse.json({ success: false, error: 'INTERIOR_PAYMENT_GATE_SCOPE_INVALID' }, { status: 400, headers });
  }
  const { data, error } = await interiorRbacRpcClient(ctx.supabase).rpc('interior_read_workshop_payment_gate', {
    p_project_id: projectId, p_contract_id: contractId, p_bom_revision_id: bomRevisionId,
    p_factory_id: factoryId, p_source_location_id: sourceLocationId,
  });
  if (error) return failure(error, 'INTERIOR_PAYMENT_GATE_UNAVAILABLE');
  if (!isInteriorRbacRecord(data)) return NextResponse.json({ success: false, error: 'INTERIOR_PAYMENT_GATE_RESPONSE_INVALID' }, { status: 503, headers });
  return NextResponse.json({ success: true, data }, { headers });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;
  const body = await interiorJsonBody(request);
  if (!body || typeof body.action !== 'string') return NextResponse.json({ success: false, error: 'INTERIOR_PAYMENT_GATE_INPUT_INVALID' }, { status: 400, headers });
  const client = interiorRbacRpcClient(ctx.supabase);
  if (body.action === 'request_exception') {
    const requiredIds = ['projectId','contractId','bomRevisionId','factoryId','warehouseId'];
    if (!requiredIds.every((key) => validInteriorUuid(body[key]))
      || typeof body.reason !== 'string' || body.reason.trim().length < 10 || body.reason.trim().length > 2000) {
      return NextResponse.json({ success: false, error: 'INTERIOR_PAYMENT_EXCEPTION_INPUT_INVALID' }, { status: 400, headers });
    }
    const { data, error } = await client.rpc('interior_request_workshop_payment_exception', {
      p_project_id: body.projectId, p_contract_id: body.contractId, p_bom_revision_id: body.bomRevisionId,
      p_factory_id: body.factoryId, p_source_location_id: body.warehouseId, p_reason: body.reason.trim(),
    });
    if (error?.message?.includes('INTERIOR_PAYMENT_GATE_ALREADY_MET')) {
      return NextResponse.json({ success: false, error: 'INTERIOR_PAYMENT_GATE_ALREADY_MET' }, { status: 409, headers });
    }
    if (error) return failure(error, 'INTERIOR_PAYMENT_EXCEPTION_REQUEST_FAILED');
    return NextResponse.json({ success: true, data }, { status: 201, headers });
  }
  if (body.action === 'decide_exception') {
    if (!validInteriorUuid(body.exceptionId) || !['approved','rejected'].includes(String(body.decision))
      || (body.note !== undefined && (typeof body.note !== 'string' || body.note.length > 2000))) {
      return NextResponse.json({ success: false, error: 'INTERIOR_PAYMENT_EXCEPTION_DECISION_INVALID' }, { status: 400, headers });
    }
    const { data, error } = await client.rpc('interior_decide_workshop_payment_exception', {
      p_exception_id: body.exceptionId, p_decision: body.decision, p_decision_note: typeof body.note === 'string' ? body.note.trim() : null,
    });
    if (error) return failure(error, 'INTERIOR_PAYMENT_EXCEPTION_DECISION_FAILED');
    return NextResponse.json({ success: true, data }, { headers });
  }
  return NextResponse.json({ success: false, error: 'INTERIOR_PAYMENT_GATE_ACTION_INVALID' }, { status: 400, headers });
}
