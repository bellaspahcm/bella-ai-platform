import { NextResponse } from 'next/server';
import { resolveInteriorContext, requestedProjectScope } from '@/products/bella-interior/lib/server-context';
import {
  MaterialImageError, MATERIAL_IMAGE_MAX_BYTES, normalizeMaterialImage,
  materialImageKey, isMaterialImageKey, uploadMaterialImage, readMaterialImage, deleteMaterialImage,
} from '@/products/bella-interior/lib/material-image-storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Cookie, Authorization' };
type Row = Record<string, unknown>;
type Result = { data: Row | null; error: { code?: string } | null };
interface Query {
  eq(column: string, value: unknown): Query;
  is(column: string, value: null): Query;
  select(columns: string): Query;
  maybeSingle(): Promise<Result>;
}
interface Table { select(columns: string): Query; update(values: Row): Query }
interface ImageDatabase { from(name: string): Table }
type RouteParams = { params: Promise<{ id: string }> };

function failure(error: unknown) {
  const known = error instanceof MaterialImageError;
  return NextResponse.json({ success: false, error: known ? error.code : 'MATERIAL_IMAGE_FAILED' }, { status: known ? error.status : 500, headers: PRIVATE_HEADERS });
}

async function resolveMaterial(request: Request, params: RouteParams) {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return { response: ctx.response };
  const scope = await requestedProjectScope(request);
  if (scope.status !== 'OK' || !scope.projectId) throw new MaterialImageError('PROJECT_ID_REQUIRED', 400);
  const { id } = await params.params;
  if (!UUID.test(id)) throw new MaterialImageError('MATERIAL_NOT_FOUND', 404);
  const db = ctx.supabase as unknown as ImageDatabase;
  const material = await db.from('interior_design_material_specs').select('id, revision_id, image_object_key')
    .eq('tenant_id', ctx.tenantId).eq('id', id).maybeSingle();
  if (material.error) throw new MaterialImageError('MATERIAL_READ_FAILED', 500);
  if (!material.data || typeof material.data.revision_id !== 'string') throw new MaterialImageError('MATERIAL_NOT_FOUND', 404);
  const revision = await db.from('interior_design_revisions').select('id, project_id, status')
    .eq('tenant_id', ctx.tenantId).eq('id', material.data.revision_id).maybeSingle();
  if (revision.error) throw new MaterialImageError('MATERIAL_READ_FAILED', 500);
  if (!revision.data || typeof revision.data.project_id !== 'string') throw new MaterialImageError('MATERIAL_NOT_FOUND', 404);
  if (scope.projectId !== revision.data.project_id) throw new MaterialImageError('MATERIAL_NOT_FOUND', 404);
  return { ctx, db, id, material: material.data, revision: revision.data, projectId: revision.data.project_id };
}

async function limitedBody(stream: ReadableStream<Uint8Array> | null, limit: number): Promise<Buffer> {
  if (!stream) throw new MaterialImageError('IMAGE_CONTENT_INVALID', 400);
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      length += next.value.byteLength;
      if (length > limit) { await reader.cancel(); throw new MaterialImageError('IMAGE_SIZE_INVALID', 413); }
      chunks.push(next.value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks);
}

export async function GET(request: Request, params: RouteParams): Promise<Response> {
  try {
    const resolved = await resolveMaterial(request, params);
    if (resolved.response) return resolved.response;
    const { ctx, material, projectId, id } = resolved;
    const key = material.image_object_key;
    if (typeof key !== 'string' || !isMaterialImageKey(key, ctx.tenantId, projectId, id)) throw new MaterialImageError('IMAGE_NOT_FOUND', 404);
    const object = await readMaterialImage(key);
    const bytes = await limitedBody(object.body, MATERIAL_IMAGE_MAX_BYTES);
    return new Response(new Uint8Array(bytes), { headers: { ...PRIVATE_HEADERS, 'Content-Type': 'image/webp', 'Content-Disposition': 'inline; filename="material.webp"' } });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request, params: RouteParams): Promise<Response> {
  let uploadedKey: string | null = null;
  let persisted = false;
  let cleanupSafe = false;
  try {
    // Reject JSON before the generic context parser can clone/read an unbounded body.
    const contentType = request.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().startsWith('multipart/form-data;')) throw new MaterialImageError('IMAGE_FILE_REQUIRED', 400);
    const resolved = await resolveMaterial(request, params);
    if (resolved.response) return resolved.response;
    const { ctx, db, material, revision, projectId, id } = resolved;
    if (revision.status !== 'draft') throw new MaterialImageError('MATERIAL_IMAGE_REVISION_LOCKED', 409);
    const maxBody = MATERIAL_IMAGE_MAX_BYTES + 64 * 1024;
    const declaredLength = Number(request.headers.get('content-length'));
    if (declaredLength > maxBody) throw new MaterialImageError('IMAGE_SIZE_INVALID', 413);
    const body = await limitedBody(request.body, maxBody);
    let form: FormData;
    try { form = await new Response(new Uint8Array(body), { headers: { 'Content-Type': contentType } }).formData(); }
    catch { throw new MaterialImageError('IMAGE_FILE_REQUIRED', 400); }
    const file = form.get('file');
    if (!(file instanceof File) || form.getAll('file').length !== 1 || [...form.keys()].some(key => key !== 'file')) throw new MaterialImageError('IMAGE_FILE_REQUIRED', 400);
    const normalized = await normalizeMaterialImage(Buffer.from(await file.arrayBuffer()), file.type);
    const key = materialImageKey(ctx.tenantId, projectId, id);
    await uploadMaterialImage(key, normalized);
    uploadedKey = key;
    let update = db.from('interior_design_material_specs').update({ image_object_key: key })
      .eq('tenant_id', ctx.tenantId).eq('id', id).eq('revision_id', material.revision_id);
    update = typeof material.image_object_key === 'string' ? update.eq('image_object_key', material.image_object_key) : update.is('image_object_key', null);
    const saved = await update.select('id').maybeSingle();
    if (saved.error || !saved.data) {
      // A transport failure may hide a committed DB update: never delete its object.
      cleanupSafe = !saved.error || /^(22|23|42)[0-9A-Z]{3}$/.test(saved.error.code ?? '');
      if (!cleanupSafe) throw new MaterialImageError('IMAGE_SAVE_UNCERTAIN', 503);
      throw new MaterialImageError(saved.error?.code === '23514' ? 'MATERIAL_IMAGE_REVISION_LOCKED' : 'IMAGE_SAVE_CONFLICT', 409);
    }
    persisted = true;
    if (typeof material.image_object_key === 'string' && isMaterialImageKey(material.image_object_key, ctx.tenantId, projectId, id)) {
      // Replaced objects are no longer referenced. Cleanup failure cannot undo the committed image.
      try { await deleteMaterialImage(material.image_object_key); } catch { /* retain inaccessible orphan for operational cleanup */ }
    }
    return NextResponse.json({ success: true, imageUrl: `/api/interior/materials/${id}/image?projectId=${projectId}` }, { headers: PRIVATE_HEADERS });
  } catch (error) {
    if (uploadedKey && !persisted && cleanupSafe) { try { await deleteMaterialImage(uploadedKey); } catch { /* retry leaves the existing DB image intact */ } }
    return failure(error);
  }
}
