import { NextRequest, NextResponse } from 'next/server';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { resolveTenantProject } from '@/products/bella-interior/lib/project-resolver';
import { interiorRbacRpcClient, interiorMutationRow, isInteriorRbacRecord, validInteriorUuid, type InteriorRbacRpcError } from '@/products/bella-interior/lib/rbac-api';
import { isMaterialImageKey } from '@/products/bella-interior/lib/material-image-storage';
import { computeMaterialsKpiStats, encodeMaterialSpecDescription, inferMaterialSupplyType, parseMaterialSpecDescription, type MaterialSupplyType } from '@/products/bella-interior/lib/material-spec-metadata';

export const dynamic = 'force-dynamic';
const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization' };
const fail = (error: string, status: number, message?: string) => NextResponse.json({ success: false, error, ...(message ? { message } : {}) }, { status, headers: PRIVATE_HEADERS });
function databaseFailure(error: InteriorRbacRpcError) {
  if (error.code === '42501' || error.message?.includes('AuthorizationViolation')) return fail('INTERIOR_PERMISSION_DENIED', 403);
  if (error.code === 'P0002') return fail('MATERIAL_OR_REVISION_NOT_FOUND', 404);
  if (error.code === '23514' || error.code === '23505' || error.code === '40001' || error.code === '40P01') return fail('MATERIAL_REVISION_CONFLICT', 409);
  if (error.code?.startsWith('22')) return fail('INVALID_MATERIAL_INPUT', 422);
  return fail('MATERIAL_SERVICE_UNAVAILABLE', 503);
}
const text = (value: unknown) => typeof value === 'string' ? value : '';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function displayApproverName(
  value: unknown,
  actor: { id: string; full_name?: string | null; email?: string | null },
): string {
  const raw = text(value).trim();
  if (!raw) return '';
  if (!UUID_PATTERN.test(raw)) return raw;
  if (raw.toLowerCase() === actor.id.toLowerCase()) {
    return actor.full_name?.trim() || actor.email?.trim() || '';
  }
  return '';
}
function categoryToFrontend(cat: string): string {
  const map: Record<string, string> = {
    'Gỗ & Bề mặt': 'wood',
    wood: 'wood',
    'Đá & Bề mặt': 'stone',
    stone: 'stone',
    'Kim khí & Phụ kiện': 'hardware',
    hardware: 'hardware',
    'Thiết bị bếp': 'appliances',
    appliances: 'appliances',
    'Chiếu sáng': 'lighting',
    lighting: 'lighting',
    'Sơn & Hoàn thiện': 'finishes',
    finishes: 'finishes',
  };
  return map[cat] ?? 'wood';
}


export async function GET(request: NextRequest): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;
  const projectParam = request.nextUrl.searchParams.get('projectId') || request.nextUrl.searchParams.get('project_id');
  if (!projectParam) return fail('PROJECT_ID_REQUIRED', 400);
  try {
    const project = await resolveTenantProject(ctx.supabase, ctx.tenantId, projectParam);
    if (!project.ok) return fail('PROJECT_NOT_FOUND', 404);
    const { data, error } = await interiorRbacRpcClient(ctx.supabase).rpc('interior_list_design_revisions', { p_project_id: project.projectId });
    if (error) return databaseFailure(error);
    if (!Array.isArray(data) || data.some(row => !isInteriorRbacRecord(row) || typeof row.versionNumber !== 'number' || typeof row.id !== 'string' || row.projectId !== project.projectId || !Array.isArray(row.materialSpecs))) return fail('MATERIAL_SERVICE_UNAVAILABLE', 503);
    // Editing always follows the latest revision, including an empty draft after approval.
    const revision = data.filter(isInteriorRbacRecord).sort((a, b) => Number(b.versionNumber) - Number(a.versionNumber))[0];
    const rows = revision ? revision.materialSpecs as unknown[] : [];
    const resolvedApprover = displayApproverName(revision?.approvedBy, ctx.actor);
    if (rows.some(row => !isInteriorRbacRecord(row) || typeof row.id !== 'string' || typeof row.code !== 'string' || typeof row.name !== 'string')) return fail('MATERIAL_SERVICE_UNAVAILABLE', 503);
    const materials = rows.filter(isInteriorRbacRecord).map(row => {
      const meta = parseMaterialSpecDescription(text(row.specDescription), text(row.brand));
      const confirmed = meta.cleanSpecDetails.includes('[Hàng mẫu đạt kiểm định xưởng]');
      const locked = revision?.status === 'approved';
      const status = confirmed ? 'in_stock' : locked ? 'locked' : row.approvedForUse === true ? 'approved' : 'procuring';
      return {
        id: row.id, code: row.code, name: row.name, brand: text(row.brand),
        category: categoryToFrontend(text(row.itemCategory)), categoryLabel: text(row.itemCategory),
        specDetails: meta.cleanSpecDetails, roomArea: text(row.colorTone), status,
        statusLabel: confirmed ? 'Đã xác nhận mẫu' : locked ? 'Revision đã duyệt' : row.approvedForUse === true ? 'Được chỉ định sử dụng' : 'Chưa xác nhận mẫu',
        statusBadgeClass: confirmed ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-50 text-slate-700 border-slate-200',
        imageUrl: typeof row.imageObjectKey === 'string' && isMaterialImageKey(row.imageObjectKey, ctx.tenantId, project.projectId, text(row.id)) ? `/api/interior/materials/${row.id}/image?projectId=${project.projectId}` : '',
        unit: meta.unit, standard: meta.standard, origin: meta.origin, supplyType: meta.supplyType,
        approvedDate: typeof revision?.approvedAt === 'string' ? new Date(revision.approvedAt).toLocaleDateString('vi-VN') : '',
        approvedBy: resolvedApprover, sampleStatus: confirmed ? 'Hàng mẫu đạt kiểm định xưởng' : 'Chưa xác nhận mẫu thực tế',
      };
    });
    const base = computeMaterialsKpiStats(materials);
    const approved = materials.filter(item => item.sampleStatus === 'Hàng mẫu đạt kiểm định xưởng').length;
    const stats = { ...base, approved, approvalPercent: base.total ? Math.round(approved * 100 / base.total) : 0 };
    return NextResponse.json({ success: true, materials, totalCount: stats.total, approvedCount: stats.approved, approvalPercent: stats.approvalPercent, domesticCount: stats.domestic, importCount: stats.imported, domesticPercent: stats.domesticPercent, importedPercent: stats.importedPercent, revisionId: revision?.id ?? null, revisionVersion: revision?.versionNumber ?? null, revisionStatus: revision?.status ?? null, approvedBy: resolvedApprover || null, approvedAt: revision?.approvedAt ?? null }, { headers: PRIVATE_HEADERS });
  } catch { return fail('MATERIAL_SERVICE_UNAVAILABLE', 503); }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;
  let body: unknown;
  try { body = await request.json(); } catch { return fail('INVALID_JSON', 400); }
  if (!isInteriorRbacRecord(body)) return fail('INVALID_BODY', 400);
  const b = body;
  const projectParam = b.projectId ?? b.project_id;
  if (!validInteriorUuid(projectParam)) return fail('PROJECT_ID_REQUIRED', 400);
  if (b.revisionId !== undefined && b.revisionId !== null && !validInteriorUuid(b.revisionId)) return fail('INVALID_REVISION_ID', 422);
  try {
    const project = await resolveTenantProject(ctx.supabase, ctx.tenantId, projectParam);
    if (!project.ok) return fail('PROJECT_NOT_FOUND', 404);
    const projectId = project.projectId;
    const rpc = interiorRbacRpcClient(ctx.supabase);
    if (b.action === 'toggle_spec_lock') {
      if (!validInteriorUuid(b.revisionId)) return fail('REVISION_ID_REQUIRED', 400);
      if (b.locked === false) return fail('APPROVED_REVISION_IMMUTABLE', 409, 'Revision đã duyệt được giữ nguyên. Hãy tạo revision nháp mới.');
      if (b.locked !== true) return fail('LOCK_STATE_REQUIRED', 422);
      const revisions = await rpc.rpc('interior_list_design_revisions', { p_project_id: projectId });
      if (revisions.error) return databaseFailure(revisions.error);
      if (!Array.isArray(revisions.data)) return fail('MATERIAL_SERVICE_UNAVAILABLE', 503);
      const revision = revisions.data.filter(isInteriorRbacRecord).find(row => row.id === b.revisionId && row.projectId === projectId);
      if (!revision) return fail('REVISION_NOT_FOUND', 404);
      if (revision.status !== 'draft') return fail('MATERIAL_REVISION_CONFLICT', 409);
      const saved = await rpc.rpc('interior_approve_design_revision', { p_revision_id: b.revisionId, p_approval_notes: null });
      if (saved.error) return databaseFailure(saved.error);
      const outcome = interiorMutationRow(saved.data);
      if (!outcome) return fail('MATERIAL_SERVICE_UNAVAILABLE', 503);
      if (outcome.status !== 'COMMITTED') {
        if (outcome.reason === 'TECHNICAL_DRAWING_REQUIRED') return fail('TECHNICAL_DRAWING_REQUIRED', 422, 'Cần tải lên ít nhất một bản vẽ kỹ thuật cho revision trước khi duyệt.');
        if (outcome.reason === 'DESIGNER_CANNOT_APPROVE_OWN_REVISION') return fail('DESIGNER_CANNOT_APPROVE_OWN_REVISION', 403, 'Tài khoản này không thể tự duyệt revision đã tạo. Hãy nhờ người khác có quyền duyệt thiết kế của dự án.');
        if (outcome.reason === 'REVISION_ALREADY_APPROVED' || outcome.reason === 'REVISION_STATE_NOT_APPROVABLE') return fail('MATERIAL_REVISION_CONFLICT', 409);
        if (outcome.reason === 'REVISION_NOT_FOUND' || outcome.reason === 'PROJECT_NOT_FOUND') return fail('REVISION_NOT_FOUND', 404);
        if (outcome.reason === 'INVALID_APPROVAL_INPUT') return fail('INVALID_APPROVAL_INPUT', 422);
        return fail('INTERIOR_PERMISSION_DENIED', 403);
      }
      if (typeof outcome.approved_at !== 'string') return fail('MATERIAL_SERVICE_UNAVAILABLE', 503);
      return NextResponse.json({ success: true, locked: true }, { headers: PRIVATE_HEADERS });
    }
    if (b.action === 'confirm_sample') {
      if (b.id !== undefined && b.id !== null && !validInteriorUuid(b.id)) return fail('INVALID_MATERIAL_ID', 400);
      if (b.code !== undefined && typeof b.code !== 'string') return fail('INVALID_MATERIAL_CODE', 422);
      const id = text(b.id).trim();
      const code = text(b.code).trim();
      if (id && !validInteriorUuid(id)) return fail('INVALID_MATERIAL_ID', 400);
      if (!code && !id) return fail('CODE_OR_ID_REQUIRED', 400);
      const existing = await rpc.rpc('interior_read_material_spec', { p_project_id: projectId, p_material_id: id || null, p_code: code || null, p_for_write: true });
      if (existing.error) return databaseFailure(existing.error);
      if (existing.data === null) return fail('MATERIAL_NOT_FOUND', 404);
      if (!isInteriorRbacRecord(existing.data) || typeof existing.data.id !== 'string' || existing.data.project_id !== projectId || typeof existing.data.spec_description !== 'string') return fail('MATERIAL_SERVICE_UNAVAILABLE', 503);
      if (existing.data.status !== 'draft') return fail('MATERIAL_REVISION_CONFLICT', 409);
      const previous = existing.data.spec_description;
      const brand = text(existing.data.brand);
      const parsed = parseMaterialSpecDescription(previous, brand);
      const next = encodeMaterialSpecDescription({ specDetails: parsed.cleanSpecDetails.includes('[Hàng mẫu đạt kiểm định xưởng]') ? parsed.cleanSpecDetails : `${parsed.cleanSpecDetails} [Hàng mẫu đạt kiểm định xưởng]`.trim(), supplyType: parsed.supplyType, origin: parsed.origin, unit: parsed.unit, standard: parsed.standard, brand });
      const saved = await rpc.rpc('interior_confirm_material_sample', { p_project_id: projectId, p_material_id: existing.data.id, p_expected_description: previous, p_description: next });
      if (saved.error) return databaseFailure(saved.error);
      if (!isInteriorRbacRecord(saved.data)) return fail('MATERIAL_SERVICE_UNAVAILABLE', 503);
      if (saved.data.status === 'CONFLICT') return fail('MATERIAL_SAMPLE_CONFLICT', 409);
      if (saved.data.status !== 'COMMITTED') return fail('MATERIAL_SERVICE_UNAVAILABLE', 503);
      return NextResponse.json({ success: true }, { headers: PRIVATE_HEADERS });
    }
    if (b.action !== undefined) return fail('UNKNOWN_MATERIAL_ACTION', 422);
    if (b.items !== undefined && !Array.isArray(b.items)) return fail('INVALID_MATERIAL_ITEMS', 422);
    const rawItems = Array.isArray(b.items) ? b.items : [b];
    if (rawItems.length < 1 || rawItems.length > 200 || rawItems.some(item => !isInteriorRbacRecord(item) || !text(item.name).trim() || text(item.name).trim().length > 300 || !text(item.code).trim() || text(item.code).trim().length > 100 || (item.approvedForUse !== undefined && typeof item.approvedForUse !== 'boolean'))) return fail('INVALID_MATERIAL_ITEMS', 422);
    const validRowsToInsert: Array<Record<string, unknown>> = [];
    for (const item of rawItems) {
      const row = item as Record<string, unknown>;
      const name = typeof row['name'] === 'string' ? row['name'].trim() : '';
      const code = typeof row['code'] === 'string' ? row['code'].trim() : '';
      const brand = typeof row['brand'] === 'string' ? row['brand'].trim() : 'N/A';
      const itemCategory = typeof row['itemCategory'] === 'string' ? row['itemCategory'].trim() : 'Gỗ & Bề mặt';
      const rawSpecDescription = typeof row['specDescription'] === 'string' ? row['specDescription'].trim() : (name || 'Chỉ định kỹ thuật chuẩn');
      const origin = typeof row['origin'] === 'string' ? row['origin'].trim() : '';
      const unit = typeof row['unit'] === 'string' ? row['unit'].trim() : '';
      const standard = typeof row['standard'] === 'string' ? row['standard'].trim() : '';
      const rawSupply = typeof row['supplyType'] === 'string' ? row['supplyType'].trim().toLowerCase() : '';
      const supplyType: MaterialSupplyType =
        rawSupply === 'domestic' || rawSupply === 'nội địa'
          ? 'domestic'
          : rawSupply === 'imported' || rawSupply === 'nhập khẩu'
          ? 'imported'
          : inferMaterialSupplyType(brand, origin);
      const specDescription = encodeMaterialSpecDescription({
        specDetails: rawSpecDescription,
        supplyType,
        origin,
        unit,
        standard,
        brand,
      });
      const colorTone = typeof row['colorTone'] === 'string' ? row['colorTone'].trim() : (typeof row['roomArea'] === 'string' ? row['roomArea'].trim() : null);
      const approvedForUse = typeof row['approvedForUse'] === 'boolean' ? row['approvedForUse'] : false;

      validRowsToInsert.push({
        item_category: itemCategory,
        brand,
        code,
        name,
        color_tone: colorTone,
        spec_description: specDescription,
        approved_for_use: approvedForUse,
      });
    }


    const saved = await rpc.rpc('interior_insert_material_specs', { p_project_id: projectId, p_revision_id: b.revisionId ?? null, p_items: validRowsToInsert });
    if (saved.error) return databaseFailure(saved.error);
    if (!isInteriorRbacRecord(saved.data) || typeof saved.data.revisionId !== 'string' || !Array.isArray(saved.data.items) || saved.data.items.length !== rawItems.length || saved.data.count !== rawItems.length || saved.data.items.some(row => !isInteriorRbacRecord(row) || !validInteriorUuid(row.id) || typeof row.code !== 'string')) return fail('MATERIAL_SERVICE_UNAVAILABLE', 503);
    return NextResponse.json({ success: true, count: saved.data.count, revisionId: saved.data.revisionId, data: saved.data.items }, { status: 201, headers: PRIVATE_HEADERS });
  } catch { return fail('MATERIAL_SERVICE_UNAVAILABLE', 503); }
}
