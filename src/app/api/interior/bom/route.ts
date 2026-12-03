import { NextResponse } from 'next/server';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { resolveTenantProject } from '@/products/bella-interior/lib/project-resolver';
import {
  interiorJsonBody,
  interiorRbacRpcClient,
  isInteriorRbacRecord,
  validInteriorUuid,
} from '@/products/bella-interior/lib/rbac-api';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store, max-age=0' };

function fail(error: string, status: number): NextResponse {
  return NextResponse.json({ success: false, error }, { status, headers: noStore });
}

function rpcFailure(code: string | undefined, message: string | undefined): NextResponse {
  const messageText = message ?? '';
  if (code === '42501' || messageText.includes('_DENIED') || messageText.includes('_ACCESS_REQUIRED')) {
    return fail('INTERIOR_BOM_PERMISSION_DENIED', 403);
  }
  if (code === 'P0002' || messageText.includes('_NOT_FOUND')) return fail('INTERIOR_BOM_RESOURCE_NOT_FOUND', 404);
  if (code === '23505' || code === '23514' || code === '22023' || code === '55000') {
    return fail('INTERIOR_BOM_INPUT_OR_STATE_INVALID', 409);
  }
  return fail('INTERIOR_BOM_UNAVAILABLE', 503);
}

export async function GET(request: Request): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;

  const projectIdParam = new URL(request.url).searchParams.get('projectId');
  const project = await resolveTenantProject(ctx.supabase, ctx.tenantId, projectIdParam);
  if (!project.ok) {
    return fail(project.error, project.error === 'PROJECT_NOT_FOUND' ? 404 : 400);
  }

  try {
    const { data, error } = await interiorRbacRpcClient(ctx.supabase).rpc('interior_list_manufacturing_bom_data', {
      p_project_id: project.projectId,
    });
    if (error) return rpcFailure(error.code, error.message);
    if (!isInteriorRbacRecord(data)) return fail('INTERIOR_BOM_RESPONSE_INVALID', 503);
    return NextResponse.json({ success: true, data }, { status: 200, headers: noStore });
  } catch {
    return fail('INTERIOR_BOM_UNAVAILABLE', 503);
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  // Keep the original stream available: resolveInteriorContext reads the same
  // JSON body from request.clone() to determine project scope and permission.
  const body = await interiorJsonBody(request.clone());
  if (!body || typeof body.action !== 'string') return fail('INTERIOR_BOM_REQUEST_INVALID', 400);

  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;

  const projectId = typeof body.projectId === 'string' ? body.projectId : '';
  if (!validInteriorUuid(projectId)) return fail('PROJECT_REQUIRED', 400);
  const project = await resolveTenantProject(ctx.supabase, ctx.tenantId, projectId);
  if (!project.ok) return fail(project.error, project.error === 'PROJECT_NOT_FOUND' ? 404 : 400);

  const idempotencyKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
  if (!idempotencyKey || idempotencyKey.length > 160) return fail('INTERIOR_BOM_IDEMPOTENCY_KEY_INVALID', 400);

  const rpc = interiorRbacRpcClient(ctx.supabase);
  try {
    if (body.action === 'register_finished_good') {
      if (!validInteriorUuid(body.boqItemId)) return fail('INTERIOR_BOM_REQUEST_INVALID', 400);
      const { data, error } = await rpc.rpc('manufacturing_register_interior_finished_good', { p_project_id: project.projectId, p_boq_item_id: body.boqItemId });
      if (error) return rpcFailure(error.code, error.message);
      if (!isInteriorRbacRecord(data) || !validInteriorUuid(data.id)) return fail('INTERIOR_BOM_CREATE_UNCONFIRMED', 503);
      return NextResponse.json({ success: true, data }, { headers: noStore });
    }
    if (body.action === 'create') {
      if (!validInteriorUuid(body.boqId)
          || !validInteriorUuid(body.boqItemId)
          || !validInteriorUuid(body.finishedGoodItemId)
          || !validInteriorUuid(body.factoryId)
          || !Array.isArray(body.components)
          || body.components.length < 1
          || body.components.length > 100) {
        return fail('INTERIOR_BOM_REQUEST_INVALID', 400);
      }

      const components: Array<Record<string, unknown>> = [];
      for (const value of body.components) {
        if (!isInteriorRbacRecord(value)
            || !validInteriorUuid(value.materialId)
            || typeof value.unit !== 'string'
            || value.unit.trim().length === 0
            || value.unit.length > 32
            || typeof value.quantityPerUnit !== 'number'
            || !Number.isFinite(value.quantityPerUnit)
            || value.quantityPerUnit <= 0
            || (value.scrapAllowancePercent !== null
              && value.scrapAllowancePercent !== undefined
              && (typeof value.scrapAllowancePercent !== 'number'
                || !Number.isFinite(value.scrapAllowancePercent)
                || value.scrapAllowancePercent < 0))) {
          return fail('INTERIOR_BOM_COMPONENT_INVALID', 400);
        }
        components.push({
          materialId: value.materialId,
          unit: value.unit.trim(),
          quantityPerUnit: value.quantityPerUnit,
          scrapAllowancePercent: value.scrapAllowancePercent ?? null,
        });
      }

      const { data, error } = await rpc.rpc('manufacturing_create_interior_bom_revision', {
        p_project_id: project.projectId,
        p_boq_id: body.boqId,
        p_boq_item_id: body.boqItemId,
        p_finished_good_item_id: body.finishedGoodItemId,
        p_factory_org_unit_id: body.factoryId,
        p_components: components,
        p_idempotency_key: idempotencyKey,
      });
      if (error) return rpcFailure(error.code, error.message);
      if (!isInteriorRbacRecord(data) || (data.status !== 'COMMITTED' && data.status !== 'EXISTS')) {
        return fail('INTERIOR_BOM_CREATE_UNCONFIRMED', 503);
      }
      return NextResponse.json({ success: true, data }, { status: 200, headers: noStore });
    }

    if (body.action === 'approve') {
      if (!validInteriorUuid(body.bomRevisionId)) return fail('INTERIOR_BOM_REQUEST_INVALID', 400);
      const { data, error } = await rpc.rpc('manufacturing_approve_interior_bom_revision', {
        p_project_id: project.projectId,
        p_bom_revision_id: body.bomRevisionId,
        p_idempotency_key: idempotencyKey,
      });
      if (error) return rpcFailure(error.code, error.message);
      if (!isInteriorRbacRecord(data) || (data.status !== 'COMMITTED' && data.status !== 'EXISTS')) {
        return fail('INTERIOR_BOM_APPROVAL_UNCONFIRMED', 503);
      }
      return NextResponse.json({ success: true, data }, { status: 200, headers: noStore });
    }

    return fail('INTERIOR_BOM_ACTION_INVALID', 400);
  } catch {
    return fail('INTERIOR_BOM_UNAVAILABLE', 503);
  }
}
