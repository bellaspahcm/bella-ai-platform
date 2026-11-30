import { NextRequest, NextResponse } from 'next/server';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { resolveTenantProject } from '@/products/bella-interior/lib/project-resolver';
import {
  computeMaterialsKpiStats,
  encodeMaterialSpecDescription,
  inferMaterialSupplyType,
  parseMaterialSpecDescription,
  type MaterialSupplyType,
} from '@/products/bella-interior/lib/material-spec-metadata';

export const dynamic = 'force-dynamic';

// ─── Types ────────────────────────────────────────────────────────────────────

interface MaterialSpecRow {
  id: string;
  item_category: string;
  brand: string;
  code: string;
  name: string;
  color_tone: string | null;
  spec_description: string;
  approved_for_use: boolean;
  created_at: string;
  image_object_key: string | null;
}

interface GenericDynamicQuery {
  select: (cols?: string) => GenericDynamicQuery;
  eq: (col: string, val: unknown) => GenericDynamicQuery;
  order: (col: string, opts?: { ascending?: boolean }) => GenericDynamicQuery;
  limit: (count: number) => GenericDynamicQuery;
  or: (filters: string) => GenericDynamicQuery;
  maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: unknown }>;
  single: () => Promise<{ data: Record<string, unknown> | null; error: unknown }>;
  then: <TResult1 = { data: unknown; error: unknown }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: unknown }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ) => Promise<TResult1 | TResult2>;
}

interface GenericDynamicInsertQuery {
  select: (cols?: string) => GenericDynamicQuery;
  then: <TResult1 = { data: unknown; error: unknown }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: unknown }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ) => Promise<TResult1 | TResult2>;
}

interface GenericDynamicTable {
  select: (cols?: string) => GenericDynamicQuery;
  insert: (values: Record<string, unknown> | Array<Record<string, unknown>>) => GenericDynamicInsertQuery;
  update: (values: Record<string, unknown>) => GenericDynamicQuery;
}

function getDynamicTable(supabase: unknown, tableName: string): GenericDynamicTable {
  return (supabase as { from: (table: string) => GenericDynamicTable }).from(tableName);
}

// ─── Category mapping ────────────────────────────────────────────────────────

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

function statusFromApproved(approved: boolean): {
  status: string;
  statusLabel: string;
  statusBadgeClass: string;
} {
  if (approved) {
    return {
      status: 'locked',
      statusLabel: 'Đã khóa Spec',
      statusBadgeClass:
        'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-400 dark:border-amber-800',
    };
  }
  return {
    status: 'procuring',
    statusLabel: 'Đang đặt hàng',
    statusBadgeClass:
      'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-400 dark:border-blue-800',
  };
}

function formatDate(iso: string): string {
  try {
    const d = new Date(iso);
    return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  } catch {
    return '';
  }
}

// ─── GET /api/interior/materials ─────────────────────────────────────────────

export async function GET(request: NextRequest): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;

  const projectIdParam = request.nextUrl.searchParams.get('projectId') || request.nextUrl.searchParams.get('project_id');
  if (!projectIdParam) return NextResponse.json({ success: false, error: 'PROJECT_ID_REQUIRED' }, { status: 400 });
  const projectResult = await resolveTenantProject(ctx.supabase, ctx.tenantId, projectIdParam);
  if (!projectResult.ok) return NextResponse.json({ success: false, error: 'PROJECT_NOT_FOUND' }, { status: 404 });
  const effectiveProjectId = projectResult.projectId;

  try {
    // Find the latest approved design revision for this project
    const revTable = getDynamicTable(ctx.supabase, 'interior_design_revisions');
    const revResult = await revTable
      .select('id, version_number, approved_by, approved_at, status')
      .eq('tenant_id', ctx.tenantId)
      .eq('project_id', effectiveProjectId)
      .order('version_number', { ascending: false })
      .then((r: { data: unknown; error: unknown }) => r);

    if (revResult.error) return NextResponse.json({ success: false, error: 'DB_READ_ERROR' }, { status: 500 });
    const revRows = Array.isArray(revResult.data) ? revResult.data : [];

    // Pick the latest approved revision, fallback to latest any
    type RevRow = { id: string; version_number: number; approved_by: string | null; approved_at: string | null; status: string };
    const approvedRev = (revRows as RevRow[]).find((r) => r.status === 'approved') ??
      (revRows as RevRow[])[0] ?? null;

    if (!approvedRev) {
      return NextResponse.json({ success: true, materials: [], totalCount: 0, revisionId: null });
    }

    // Fetch material specs for this revision
    const matTable = getDynamicTable(ctx.supabase, 'interior_design_material_specs');
    const matResult = await matTable
      .select('id, item_category, brand, code, name, color_tone, spec_description, approved_for_use, created_at, image_object_key')
      .eq('tenant_id', ctx.tenantId)
      .eq('revision_id', approvedRev.id)
      .order('created_at', { ascending: true })
      .then((r: { data: unknown; error: unknown }) => r);

    if (matResult.error) {
      return NextResponse.json({ success: false, error: 'DB_READ_ERROR' }, { status: 500 });
    }

    const rows = (Array.isArray(matResult.data) ? matResult.data : []) as MaterialSpecRow[];

    const materials = rows.map((row) => {
      const catKey = categoryToFrontend(row.item_category);
      const meta = parseMaterialSpecDescription(row.spec_description, row.brand);
      let { status, statusLabel, statusBadgeClass } = statusFromApproved(row.approved_for_use);
      let sampleStatus = row.approved_for_use ? 'Đã ký mẫu thực tế' : 'Đang xác nhận';

      // Check if sample passed workshop quality inspection
      if (
        row.spec_description?.includes('nhập xưởng') ||
        row.spec_description?.includes('kiểm định xưởng')
      ) {
        status = 'in_stock';
        statusLabel = 'Đã nhập xưởng';
        statusBadgeClass = 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-400 dark:border-emerald-800';
        sampleStatus = 'Hàng mẫu đạt kiểm định xưởng';
      }

      return {
        id: row.id,
        code: row.code,
        name: row.name,
        brand: row.brand,
        category: catKey,
        categoryLabel: row.item_category,
        specDetails: meta.cleanSpecDetails,
        roomArea: row.color_tone ?? '',
        status,
        statusLabel,
        statusBadgeClass,
        imageUrl: row.image_object_key ? `/api/interior/materials/${row.id}/image?projectId=${effectiveProjectId}` : '',
        unit: meta.unit,
        standard: meta.standard,
        origin: meta.origin,
        supplyType: meta.supplyType,
        approvedDate: approvedRev.approved_at ? formatDate(approvedRev.approved_at) : formatDate(row.created_at),
        approvedBy: approvedRev.approved_by ?? 'Chưa chỉ định người duyệt',
        sampleStatus,
      };
    });

    const stats = computeMaterialsKpiStats(materials);

    return NextResponse.json({
      success: true,
      materials,
      totalCount: stats.total,
      approvedCount: stats.approved,
      approvalPercent: stats.approvalPercent,
      domesticCount: stats.domestic,
      importCount: stats.imported,
      domesticPercent: stats.domesticPercent,
      importedPercent: stats.importedPercent,
      revisionId: approvedRev.id,
      revisionVersion: approvedRev.version_number,
      revisionStatus: approvedRev.status,
      approvedBy: approvedRev.approved_by ?? null,
      approvedAt: approvedRev.approved_at ?? null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'UNKNOWN';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

// ─── POST /api/interior/materials — add a new material spec or batch ─────────

interface MaterialInputPayload {
  revisionId?: string | null;
  projectId?: string | null;
  itemCategory: string;
  brand: string;
  code: string;
  name: string;
  colorTone?: string | null;
  specDescription: string;
  approvedForUse?: boolean;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;

  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ success: false, error: 'INVALID_JSON' }, { status: 400 }); }

  if (typeof body !== 'object' || body === null) {
    return NextResponse.json({ success: false, error: 'INVALID_BODY' }, { status: 400 });
  }
  const b = body as Record<string, unknown>;
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  const projectIdParam = typeof b['projectId'] === 'string' ? b['projectId'] : typeof b['project_id'] === 'string' ? b['project_id'] : '';
  if (!UUID_RE.test(projectIdParam)) return NextResponse.json({ success: false, error: 'PROJECT_ID_REQUIRED' }, { status: 400 });
  const projectResult = await resolveTenantProject(ctx.supabase, ctx.tenantId, projectIdParam);
  if (!projectResult.ok) return NextResponse.json({ success: false, error: 'PROJECT_NOT_FOUND' }, { status: 404 });
  const effectiveProjectId = projectResult.projectId;

  // Handle action: toggle_spec_lock
  if (b['action'] === 'toggle_spec_lock') {
    const revisionIdParam = typeof b['revisionId'] === 'string' ? b['revisionId'].trim() : '';
    const locked = typeof b['locked'] === 'boolean' ? b['locked'] : true;
    if (!revisionIdParam || !UUID_RE.test(revisionIdParam)) {
      return NextResponse.json({ success: false, error: 'REVISION_ID_REQUIRED' }, { status: 400 });
    }
    try {
      const revTable = getDynamicTable(ctx.supabase, 'interior_design_revisions');
      const saved = await revTable
        .update({
          status: locked ? 'approved' : 'draft',
          approved_at: locked ? new Date().toISOString() : null,
        })
        .eq('tenant_id', ctx.tenantId)
        .eq('id', revisionIdParam).eq('project_id', effectiveProjectId).select('id').maybeSingle();
      if (saved.error || !saved.data) return NextResponse.json({ success: false, error: 'DB_UPDATE_ERROR' }, { status: 500 });
      return NextResponse.json({ success: true, locked });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'DB_UPDATE_ERROR';
      return NextResponse.json({ success: false, error: msg }, { status: 500 });
    }
  }

  // Handle action: confirm_sample
  if (b['action'] === 'confirm_sample') {
    const code = typeof b['code'] === 'string' ? b['code'].trim() : '';
    const id = typeof b['id'] === 'string' ? b['id'].trim() : '';
    if (id && !UUID_RE.test(id)) return NextResponse.json({ success: false, error: 'INVALID_MATERIAL_ID' }, { status: 400 });
    if (!code && !id) {
      return NextResponse.json({ success: false, error: 'CODE_OR_ID_REQUIRED' }, { status: 400 });
    }

    try {
      const matSpecsTable = getDynamicTable(ctx.supabase, 'interior_design_material_specs');
      let existingQuery = matSpecsTable
        .select('id, revision_id, brand, spec_description, interior_design_revisions!inner(project_id)')
        .eq('tenant_id', ctx.tenantId)
        .eq('interior_design_revisions.project_id', effectiveProjectId);
      if (id && UUID_RE.test(id)) {
        existingQuery = existingQuery.eq('id', id);
      } else if (code) {
        existingQuery = existingQuery.eq('code', code);
      }
      const existing = await existingQuery.limit(1).maybeSingle();
      if (existing.error || !existing.data || typeof existing.data['revision_id'] !== 'string') return NextResponse.json({ success: false, error: 'MATERIAL_NOT_FOUND' }, { status: 404 });
      const parent = await getDynamicTable(ctx.supabase, 'interior_design_revisions').select('id').eq('id', existing.data['revision_id']).eq('tenant_id', ctx.tenantId).eq('project_id', effectiveProjectId).maybeSingle();
      if (parent.error || !parent.data) return NextResponse.json({ success: false, error: 'MATERIAL_NOT_FOUND' }, { status: 404 });
      const prevSpec = typeof existing.data?.['spec_description'] === 'string' ? existing.data['spec_description'] : '';
      const prevBrand = typeof existing.data?.['brand'] === 'string' ? existing.data['brand'] : '';
      const parsed = parseMaterialSpecDescription(prevSpec, prevBrand);
      const nextClean = parsed.cleanSpecDetails.includes('kiểm định xưởng')
        ? parsed.cleanSpecDetails
        : `${parsed.cleanSpecDetails} [Hàng mẫu đạt kiểm định xưởng]`.trim();
      const nextSpecDescription = encodeMaterialSpecDescription({
        specDetails: nextClean,
        supplyType: parsed.supplyType,
        origin: parsed.origin,
        unit: parsed.unit,
        standard: parsed.standard,
        brand: prevBrand,
      });

      let query = matSpecsTable
        .update({
          approved_for_use: true,
          spec_description: nextSpecDescription,
        })
        .eq('tenant_id', ctx.tenantId);

      if (id && UUID_RE.test(id)) {
        query = query.eq('id', id);
      } else if (code) {
        query = query.eq('code', code);
      }

      const saved = await query.eq('id', existing.data['id']).select('id').maybeSingle();
      if (saved.error || !saved.data) return NextResponse.json({ success: false, error: 'DB_UPDATE_ERROR' }, { status: 500 });
      return NextResponse.json({
        success: true,
        message: `Đã xác nhận đạt mẫu kiểm định xưởng cho vật tư ${code || id}.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'DB_UPDATE_ERROR';
      return NextResponse.json({ success: false, error: msg }, { status: 500 });
    }
  }

  // Check if batch import or single item
  const rawItems = Array.isArray(b['items']) ? (b['items'] as unknown[]) : [b];
  if (rawItems.length === 0 || rawItems.length > 200 || rawItems.some(item => typeof item !== 'object' || item === null || typeof (item as Record<string, unknown>).name !== 'string' || !(item as Record<string, string>).name.trim() || typeof (item as Record<string, unknown>).code !== 'string' || !(item as Record<string, string>).code.trim())) {
    return NextResponse.json({ success: false, error: 'NO_ITEMS_PROVIDED' }, { status: 400 });
  }

  // Resolve only the supplied project/revision; never silently pick another project.
  let targetRevisionId: string | null = null;
  const directRevId = typeof b['revisionId'] === 'string' ? b['revisionId'] : null;
  if (directRevId) {
    if (!UUID_RE.test(directRevId)) return NextResponse.json({ success: false, error: 'REVISION_NOT_FOUND' }, { status: 404 });
    const revision = await getDynamicTable(ctx.supabase, 'interior_design_revisions').select('id')
      .eq('tenant_id', ctx.tenantId).eq('project_id', effectiveProjectId).eq('id', directRevId).maybeSingle();
    if (revision.error || !revision.data) return NextResponse.json({ success: false, error: 'REVISION_NOT_FOUND' }, { status: 404 });
    targetRevisionId = directRevId;
  } else {
    if (effectiveProjectId) {
      type RevRow = { id: string; version_number: number; status: string };
      const revTable = getDynamicTable(ctx.supabase, 'interior_design_revisions');
      const revResult = await revTable
        .select('id, version_number, status')
        .eq('tenant_id', ctx.tenantId)
        .eq('project_id', effectiveProjectId)
        .order('version_number', { ascending: false })
        .then((r: { data: unknown; error: unknown }) => r);

      if (revResult.error) return NextResponse.json({ success: false, error: 'DB_READ_ERROR' }, { status: 500 });
      const revRows = (Array.isArray(revResult.data) ? revResult.data : []) as RevRow[];
      const latestRev = revRows.find((r) => r.status === 'approved') ?? revRows[0] ?? null;
      if (latestRev) {
        targetRevisionId = latestRev.id;
      } else {
        // Create baseline revision if none exists
        const createdRev = await revTable
          .insert({
            tenant_id: ctx.tenantId,
            project_id: effectiveProjectId,
            version_number: 1,
            title: 'Hồ sơ thiết kế & Bảng Spec vật tư R1.0',
            status: 'draft',
            submitted_by: ctx.actor.id,
            submitted_at: new Date().toISOString(),
          })
          .select('id')
          .single();
        if (createdRev.error) return NextResponse.json({ success: false, error: 'DB_INSERT_ERROR' }, { status: 500 });
        if (createdRev.data && typeof createdRev.data['id'] === 'string') {
          targetRevisionId = createdRev.data['id'];
        }
      }
    }
  }

  // Validate items
  const validRowsToInsert: Array<{
    tenant_id: string;
    revision_id: string;
    item_category: string;
    brand: string;
    code: string;
    name: string;
    color_tone: string | null;
    spec_description: string;
    approved_for_use: boolean;
  }> = [];

  for (const item of rawItems) {
    if (typeof item !== 'object' || item === null) continue;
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
    const approvedForUse = typeof row['approvedForUse'] === 'boolean' ? row['approvedForUse'] : true;

    if (!name || !code) continue;

    if (targetRevisionId) {
      validRowsToInsert.push({
        tenant_id: ctx.tenantId,
        revision_id: targetRevisionId,
        item_category: itemCategory,
        brand,
        code,
        name,
        color_tone: colorTone,
        spec_description: specDescription,
        approved_for_use: approvedForUse,
      });
    }
  }

  if (!targetRevisionId || validRowsToInsert.length !== rawItems.length || rawItems.length > 200) {
    return NextResponse.json({ success: false, error: 'INVALID_MATERIAL_ITEMS' }, { status: 400 });
  }
  try {
    // One insert statement keeps batch imports atomic and returns persisted IDs for image upload.
    const inserted = await getDynamicTable(ctx.supabase, 'interior_design_material_specs')
      .insert(validRowsToInsert).select('id, code');
    if (inserted.error || !Array.isArray(inserted.data) || inserted.data.length !== validRowsToInsert.length) {
      return NextResponse.json({ success: false, error: 'DB_INSERT_ERROR' }, { status: 500 });
    }
    return NextResponse.json({
      success: true, count: inserted.data.length, revisionId: targetRevisionId, data: inserted.data,
    }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'UNKNOWN';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
