import { NextResponse } from 'next/server';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { interiorMutationRow, interiorRbacRpcClient, isInteriorRbacRecord } from '@/products/bella-interior/lib/rbac-api';
import { resolveTenantProject } from '@/products/bella-interior/lib/project-resolver';
import { randomUUID, createHash } from 'node:crypto';

export const dynamic = 'force-dynamic';

// ─── GET /api/interior/boq ────────────────────────────────────────────────────

export async function GET(request: Request): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;
  const { searchParams } = new URL(request.url);
  const requestedProjectId = searchParams.get('projectId');

  let effectiveProjectId: string | undefined;
  const projectResult = await resolveTenantProject(ctx.supabase, ctx.tenantId, requestedProjectId);
  if (!projectResult.ok) {
    const status = projectResult.error === 'PROJECT_NOT_FOUND' ? 404 : 400;
    return NextResponse.json({ success: false, error: projectResult.error }, {
      status,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } else {
    effectiveProjectId = projectResult.projectId;
  }

  try {
    const { data, error } = await interiorRbacRpcClient(ctx.supabase).rpc('interior_read_boqs', {
      p_project_id: effectiveProjectId,
    });

    if (error || !isInteriorRbacRecord(data) || !Array.isArray(data.boqs)) {
      return NextResponse.json({ success: false, error: 'INTERIOR_BOQ_LOOKUP_FAILED' }, {
        status: 503,
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    }
    return NextResponse.json({ success: true, data: { ...data, hasBoq: data.boqs.length > 0 } }, {
      status: 200,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch {
    return NextResponse.json({ success: false, error: 'INTERIOR_BOQ_LOOKUP_FAILED' }, { status: 503 });
  }
}

// ─── POST /api/interior/boq ───────────────────────────────────────────────────

export async function POST(request: Request): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: 'Invalid JSON body' },
      { status: 400 }
    );
  }

  const payload = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};

  const noStore = { 'Cache-Control': 'no-store, max-age=0' };
  const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers: noStore });
  const action = payload.action;
  if (typeof action !== 'string') return fail('BOQ_ACTION_REQUIRED', 400);
  if (action === 'reset') return fail('BOQ_SAMPLE_RESET_DISABLED', 410);
  if (action === 'add_zone' || action === 'delete_zone') {
    return fail('PROJECT_ROOM_ZONE_WORKFLOW_REQUIRED', 409);
  }

  const projectId = typeof payload.projectId === 'string' ? payload.projectId : null;
  const projectResult = await resolveTenantProject(ctx.supabase, ctx.tenantId, projectId);
  if (!projectResult.ok) return fail(projectResult.error, projectResult.error === 'PROJECT_NOT_FOUND' ? 404 : 400);
  const effectiveProjectId = projectResult.projectId;
  const rpc = interiorRbacRpcClient(ctx.supabase);

  try {
    const { data: readData, error: readError } = await rpc.rpc('interior_read_boqs', { p_project_id: effectiveProjectId });
    if (readError || !isInteriorRbacRecord(readData) || !Array.isArray(readData.boqs)) {
      return fail('INTERIOR_BOQ_LOOKUP_FAILED', 503);
    }
    const boqs = readData.boqs.filter(isInteriorRbacRecord);
    const current = boqs[0];
    if (!current || payload.boqId !== current.id ||
        typeof payload.expectedUpdatedAt !== 'string' ||
        payload.expectedUpdatedAt !== current.updatedAt) {
      return fail('BOQ_CONCURRENT_EDIT', 409);
    }

    if (action === 'create_revision') {
      if (!current || typeof current.id !== 'string') return fail('BOQ_NOT_FOUND', 404);
      const { data: newId, error } = await rpc.rpc('fork_interior_boq_revision', {
        p_tenant_id: ctx.tenantId,
        p_source_boq_id: current.id,
        p_actor_id: ctx.actor.id,
        p_release_notes: typeof (payload.revision as Record<string, unknown> | undefined)?.releaseNotes === 'string'
          ? (payload.revision as Record<string, string>).releaseNotes : null,
        p_idempotency_key: randomUUID(),
      });
      if (error || typeof newId !== 'string') return fail('BOQ_REVISION_CREATE_FAILED', 422);
      return NextResponse.json({ success: true, data: { boqId: newId } }, { status: 200, headers: noStore });
    }

    if (!current || typeof current.id !== 'string') return fail('BOQ_NOT_FOUND', 404);
    if (current.projectId !== effectiveProjectId) return fail('BOQ_PROJECT_MISMATCH', 403);
    const currentStatus = current.status === 'review' ? 'under_review' : current.status;
    const isLifecycleAction = action === 'update_status';
    if (currentStatus !== 'draft' && !(isLifecycleAction && (currentStatus === 'under_review' || currentStatus === 'approved'))) {
      return fail('BOQ_IMMUTABLE_OR_INVALID_STATE', 409);
    }
    if (isLifecycleAction) {
      const transition = isInteriorRbacRecord(payload.transition) ? payload.transition : {};
      if (transition.targetStatus === 'approved') {
        const { data, error } = await rpc.rpc('interior_approve_boq', { p_boq_id: current.id });
        const outcome = interiorMutationRow(data);
        if (error || !outcome || outcome.status !== 'COMMITTED') return fail('BOQ_APPROVAL_DENIED', 403);
        return NextResponse.json({ success: true, data: { boqId: current.id, status: 'approved' } }, { status: 200, headers: noStore });
      }
      if (transition.targetStatus === 'locked_for_contract') {
        const { data, error } = await rpc.rpc('interior_lock_boq_for_contract', { p_boq_id: current.id });
        const outcome = interiorMutationRow(data);
        if (error || !outcome || outcome.status !== 'COMMITTED') return fail('BOQ_LOCK_DENIED', 403);
        return NextResponse.json({ success: true, data: { boqId: current.id, status: 'locked_for_contract' } }, { status: 200, headers: noStore });
      }
    }

    const currentItems = Array.isArray(current.items) ? current.items.filter(isInteriorRbacRecord) : [];
    const hasFullCommercialAccess =
      typeof current.totalInternalCost === 'number' &&
      typeof current.totalClientPrice === 'number' &&
      typeof current.totalGrossMargin === 'number' &&
      currentItems.every((item) => typeof item.internalUnitCost === 'number' && typeof item.clientUnitPrice === 'number');
    if (!hasFullCommercialAccess) return fail('BOQ_COMMERCIAL_FIELDS_ACCESS_REQUIRED', 403);

    const itemInput = isInteriorRbacRecord(payload.item) ? payload.item : {};
    const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
    const categories = ['cabinetry','loose_furniture','wall_paneling','stone_work','metal_glass','lighting_fitout','curtain_soft'];
    const units: Record<string, string> = {
      'Bộ': 'bộ', 'Cái': 'cái', 'Mét dài': 'md', 'm²': 'm2', m3: 'm3', 'Gói': 'gói',
      'bộ': 'bộ', 'cái': 'cái', md: 'md', m2: 'm2', 'gói': 'gói',
    };
    const requestKey = typeof payload.idempotencyKey === 'string' && payload.idempotencyKey.length <= 128
      ? payload.idempotencyKey : randomUUID();
    const currentById = new Map(currentItems.filter((item) => typeof item.id === 'string').map((item) => [item.id as string, item]));
    let targetItems = currentItems.map((item) => ({ ...item }));

    if (action === 'add_item') {
      const name = typeof itemInput.itemName === 'string' ? itemInput.itemName.trim() : '';
      const category = itemInput.category;
      const qty = itemInput.quantity;
      const cost = itemInput.internalUnitCost;
      const price = itemInput.clientUnitPrice;
      if (!name || !finite(qty) || qty <= 0 || !finite(cost) || cost < 0 || !finite(price) || price < 0) return fail('BOQ_ITEM_FIELDS_INVALID', 400);
      if (!categories.includes(String(category))) return fail('BOQ_ITEM_CATEGORY_REQUIRED', 400);
      const unit = typeof itemInput.unit === 'string' ? units[itemInput.unit] : undefined;
      if (!unit) return fail('BOQ_ITEM_UNIT_INVALID', 400);
      const zoneId = typeof itemInput.zoneId === 'string' ? itemInput.zoneId : '';
      const zone = currentItems.find((item) => item.roomZoneId === zoneId);
      if (!zone) return fail('BOQ_PROJECT_ROOM_ZONE_REQUIRED', 400);
      const newItem = {
        id: randomUUID(), tenantId: ctx.tenantId, boqId: current.id, roomZoneId: zoneId,
        roomZoneName: typeof zone.roomZoneName === 'string' ? zone.roomZoneName : 'Chưa gán khu vực',
        itemCode: `BOQ-${randomUUID().slice(0, 8).toUpperCase()}`, itemName: name, category,
        dimensions: {}, specifications: typeof itemInput.specifications === 'string' ? itemInput.specifications.trim() : '',
        unit, quantity: qty,
        internalUnitCost: cost, internalTotalCost: qty * cost,
        clientUnitPrice: price, clientTotalPrice: qty * price,
        grossMarginAmount: qty * (price - cost),
        grossMarginPercent: price > 0 ? ((price - cost) / price) * 100 : 0,
      };
      targetItems.push(newItem);
    } else if (action === 'update_item') {
      const id = typeof itemInput.itemId === 'string' ? itemInput.itemId : '';
      if (!currentById.has(id)) return fail('BOQ_ITEM_NOT_FOUND', 404);
      targetItems = targetItems.map((item) => {
        if (item.id !== id) return item;
        const name = typeof itemInput.itemName === 'string' ? itemInput.itemName.trim() : item.itemName;
        const qty = itemInput.quantity === undefined ? item.quantity : itemInput.quantity;
        const cost = itemInput.internalUnitCost === undefined ? item.internalUnitCost : itemInput.internalUnitCost;
        const price = itemInput.clientUnitPrice === undefined ? item.clientUnitPrice : itemInput.clientUnitPrice;
        if (!name || !finite(qty) || qty <= 0 || !finite(cost) || cost < 0 || !finite(price) || price < 0) throw new Error('BOQ_ITEM_FIELDS_INVALID');
        if (itemInput.category !== undefined && !categories.includes(String(itemInput.category))) throw new Error('BOQ_ITEM_CATEGORY_INVALID');
        const unit = typeof itemInput.unit === 'string' ? units[itemInput.unit] : item.unit;
        if (typeof unit !== 'string') throw new Error('BOQ_ITEM_UNIT_INVALID');
        return {
          ...item, itemName: name,
          specifications: typeof itemInput.specifications === 'string' ? itemInput.specifications.trim() : item.specifications,
          unit,
          category: typeof itemInput.category === 'string' ? itemInput.category : item.category,
          quantity: qty, internalUnitCost: cost, internalTotalCost: qty * cost,
          clientUnitPrice: price, clientTotalPrice: qty * price,
          grossMarginAmount: qty * (price - cost),
          grossMarginPercent: price > 0 ? ((price - cost) / price) * 100 : 0,
        };
      });
    } else if (action === 'delete_item') {
      const id = typeof payload.itemId === 'string' ? payload.itemId : '';
      if (!currentById.has(id)) return fail('BOQ_ITEM_NOT_FOUND', 404);
      targetItems = targetItems.filter((item) => item.id !== id);
    } else if (action === 'duplicate_item') {
      const duplicate = isInteriorRbacRecord(payload.duplicate) ? payload.duplicate : {};
      const id = typeof duplicate.itemId === 'string' ? duplicate.itemId : '';
      const source = currentById.get(id);
      if (!source) return fail('BOQ_ITEM_NOT_FOUND', 404);
      targetItems.push({ ...source, id: randomUUID(), itemCode: `BOQ-${randomUUID().slice(0, 8).toUpperCase()}`, itemName: `${String(source.itemName)} (bản sao)` });
    }

    let targetStatus = currentStatus;
    if (action === 'update_status') {
      const transition = isInteriorRbacRecord(payload.transition) ? payload.transition : {};
      const requested = transition.targetStatus;
      if (requested === 'under_review' && currentStatus === 'draft') targetStatus = 'under_review';
      else if (requested === 'draft' && currentStatus === 'under_review') targetStatus = 'draft';
      else return fail('BOQ_STATUS_TRANSITION_INVALID', 409);
    } else if (!['add_item','update_item','delete_item','duplicate_item'].includes(action)) {
      return fail('BOQ_ACTION_UNSUPPORTED', 400);
    }

    const normalizedItems = targetItems.map((item) => ({
      id: item.id,
      room_zone_id: item.roomZoneId || null,
      room_zone_name: item.roomZoneName,
      item_code: item.itemCode,
      item_name: item.itemName,
      category: item.category,
      dimensions: item.dimensions ?? {},
      specifications: item.specifications ?? {},
      unit: item.unit,
      quantity: item.quantity,
      internal_unit_cost: item.internalUnitCost,
      internal_total_cost: item.internalTotalCost,
      client_unit_price: item.clientUnitPrice,
      client_total_price: item.clientTotalPrice,
      gross_margin_amount: item.grossMarginAmount,
      gross_margin_percent: item.grossMarginPercent,
    }));
    const totalInternalCost = targetItems.reduce((sum, item) => sum + Number(item.internalTotalCost), 0);
    const totalClientPrice = targetItems.reduce((sum, item) => sum + Number(item.clientTotalPrice), 0);
    const totalGrossMargin = totalClientPrice - totalInternalCost;
    const header = {
      id: current.id, project_id: effectiveProjectId, design_revision_id: current.designRevisionId,
      boq_number: current.boqNumber, version_number: current.versionNumber, status: targetStatus,
      total_internal_cost: totalInternalCost, total_client_price: totalClientPrice,
      total_gross_margin: totalGrossMargin,
      gross_margin_percent: totalClientPrice > 0 ? totalGrossMargin / totalClientPrice * 100 : 0,
      prepared_by: typeof current.preparedBy === 'string' ? current.preparedBy : ctx.actor.id,
    };
    const requestHash = createHash('sha256').update(JSON.stringify({ header, items: normalizedItems })).digest('hex');
    if (typeof current.updatedAt !== 'string' || Number.isNaN(Date.parse(current.updatedAt))) {
      return fail('BOQ_EDIT_REVISION_REQUIRED', 409);
    }
    const { error: saveError } = await rpc.rpc('interior_save_boq_if_current', {
      p_tenant_id: ctx.tenantId,
      p_boq_header: header,
      p_boq_items: normalizedItems,
      p_expected_updated_at: current.updatedAt,
      p_idempotency_key: requestKey,
      p_request_hash: requestHash,
      p_audit_actor_id: ctx.actor.id,
    });
    if (saveError) {
      return saveError.message?.includes('ConcurrencyConflict')
        ? fail('BOQ_CONCURRENT_EDIT', 409)
        : fail('BOQ_PERSISTENCE_REJECTED', 422);
    }

    const { data: refreshed, error: refreshError } = await rpc.rpc('interior_read_boqs', { p_project_id: effectiveProjectId });
    return NextResponse.json({
      success: true,
      data: refreshError || !isInteriorRbacRecord(refreshed) || !Array.isArray(refreshed.boqs)
        ? { refreshRequired: true }
        : { boqs: refreshed.boqs, hasBoq: refreshed.boqs.length > 0 },
    }, { status: 200, headers: noStore });
  } catch (error) {
    if (error instanceof Error && error.message === 'BOQ_ITEM_FIELDS_INVALID') return fail(error.message, 400);
    return fail('BOQ_PERSISTENT_MUTATION_FAILED', 503);
  }
}
