import { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { resolveTenantProject } from '@/products/bella-interior/lib/project-resolver';
import { SupabaseInteriorRepository } from '@/products/bella-interior/repositories/supabase.repository';
import { interiorJsonBody, interiorRbacRpcClient, isInteriorRbacRecord, validInteriorUuid } from '@/products/bella-interior/lib/rbac-api';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;

  const projectIdParam = request.nextUrl.searchParams.get('projectId');
  const projectResult = await resolveTenantProject(ctx.supabase, ctx.tenantId, projectIdParam);

  if (!projectResult.ok && projectResult.error === 'AMBIGUOUS_PROJECT_SELECTION') {
    return NextResponse.json({
      success: false,
      error: projectResult.error,
      message: projectResult.message,
      availableProjects: projectResult.availableProjects,
    }, { status: 400 });
  }

  if (!projectResult.ok) {
    return NextResponse.json({ success: false, error: projectResult.error }, { status: 404 });
  }
  const effectiveProjectId = projectResult.projectId;

  try {
    const repo = new SupabaseInteriorRepository(ctx.supabase as unknown as SupabaseClient);
    const orders = effectiveProjectId
      ? await repo.listProductionOrderSummaries(ctx.tenantId, effectiveProjectId)
      : await repo.listProductionOrders(ctx.tenantId);

    return NextResponse.json(
      {
        success: true,
        data: {
          orders,
          total: orders.length,
        },
      },
      {
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      }
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed to retrieve production orders';
    return NextResponse.json(
      { success: false, error: 'INTERIOR_PRODUCTION_ORDERS_LOOKUP_FAILED', message: msg },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;
  const headers = { 'Cache-Control': 'no-store, max-age=0' };
  const body = await interiorJsonBody(request);
  if (!body || ['projectId','bomRevisionId','contractId','factoryId','warehouseId'].some(key => !validInteriorUuid(body[key]))
    || (body.paymentExceptionId !== undefined && body.paymentExceptionId !== null && !validInteriorUuid(body.paymentExceptionId))
    || typeof body.idempotencyKey !== 'string' || !body.idempotencyKey.trim() || body.idempotencyKey.length > 160) {
    return NextResponse.json({ success: false, error: 'INTERIOR_PRODUCTION_RELEASE_INPUT_INVALID' }, { status: 400, headers });
  }
  try {
    const { data, error } = await interiorRbacRpcClient(ctx.supabase).rpc('manufacturing_release_interior_item_with_payment_exception', {
      p_project_id: body.projectId, p_bom_revision_id: body.bomRevisionId, p_contract_id: body.contractId,
      p_factory_id: body.factoryId, p_source_location_id: body.warehouseId, p_idempotency_key: body.idempotencyKey,
      p_payment_exception_id: typeof body.paymentExceptionId === 'string' ? body.paymentExceptionId : null,
    });
    if (error) {
      const status = error.code === '42501' ? 403 : error.code === '23505' ? 409 : error.code === '23514' || error.code === '22023' ? 422 : 503;
      const reason = error.message?.includes('MANUFACTURING_FINISHED_GOOD_SOURCE_MISMATCH') ? 'INTERIOR_PRODUCTION_FINISHED_GOOD_SOURCE_MISMATCH'
        : error.message?.includes('MANUFACTURING_INTERIOR_DESIGN_ASSETS_REQUIRED') ? 'INTERIOR_PRODUCTION_DESIGN_ASSETS_REQUIRED'
        : error.message?.includes('MANUFACTURING_INTERIOR_ADDENDUM_EVIDENCE_REQUIRED') ? 'INTERIOR_PRODUCTION_ADDENDUM_EVIDENCE_REQUIRED'
        : error.message?.includes('INTERIOR_PAYMENT_GATE_EXCEPTION_REQUIRED') ? 'INTERIOR_PAYMENT_GATE_EXCEPTION_REQUIRED'
        : status === 403 ? 'INTERIOR_PERMISSION_DENIED' : status === 409 ? 'INTERIOR_PRODUCTION_RELEASE_CONFLICT'
        : status === 422 ? 'INTERIOR_PRODUCTION_SOURCE_OR_STOCK_INVALID' : 'INTERIOR_MANUFACTURING_UNAVAILABLE';
      return NextResponse.json({ success: false, error: reason }, { status, headers });
    }
    if (!isInteriorRbacRecord(data) || !validInteriorUuid(data.manufacturingProductionOrderId) || data.status !== 'released') {
      return NextResponse.json({ success: false, error: 'INTERIOR_PRODUCTION_RELEASE_UNCONFIRMED' }, { status: 503, headers });
    }
    return NextResponse.json({ success: true, data }, { headers });
  } catch {
    return NextResponse.json({ success: false, error: 'INTERIOR_MANUFACTURING_UNAVAILABLE' }, { status: 503, headers });
  }
}
