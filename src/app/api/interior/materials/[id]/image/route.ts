import { NextResponse } from 'next/server';
import { interiorRbacRpcClient, isInteriorRbacRecord, type InteriorRbacRpcError, type InteriorRbacRpcResponse } from '@/products/bella-interior/lib/rbac-api';
import { resolveInteriorContext, requestedProjectScope } from '@/products/bella-interior/lib/server-context';
import {
  MaterialImageError, MATERIAL_IMAGE_MAX_BYTES, normalizeMaterialImage,
  materialImageKey, isMaterialImageKey, uploadMaterialImage, readMaterialImage, deleteMaterialImage,
} from '@/products/bella-interior/lib/material-image-storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Cookie, Authorization' };
type RouteParams = { params: Promise<{ id: string }> };

function databaseError(error: InteriorRbacRpcError): MaterialImageError {
  if (error.code === '42501' || error.message?.includes('AuthorizationViolation')) return new MaterialImageError('INTERIOR_PERMISSION_DENIED', 403);
  if (error.code === 'P0002') return new MaterialImageError('MATERIAL_NOT_FOUND', 404);
  if (error.code === '23514') return new MaterialImageError('MATERIAL_IMAGE_REVISION_LOCKED', 409);
  if (error.code === '23505' || error.code === '40001' || error.code === '40P01') return new MaterialImageError('IMAGE_SAVE_CONFLICT', 409);
  if (error.code?.startsWith('22')) return new MaterialImageError('INVALID_MATERIAL_IMAGE_INPUT', 422);
  return new MaterialImageError('MATERIAL_IMAGE_UNAVAILABLE', 503);
}

function failure(error: unknown) {
  const known = error instanceof MaterialImageError;
  return NextResponse.json({ success: false, error: known ? error.code : 'MATERIAL_IMAGE_FAILED' }, { status: known ? error.status : 500, headers: PRIVATE_HEADERS });
}

async function resolveMaterial(request: Request, params: RouteParams) {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) {
    for (const [name, value] of Object.entries(PRIVATE_HEADERS)) ctx.response.headers.set(name, value);
    return { response: ctx.response };
  }
  const scope = await requestedProjectScope(request);
  if (scope.status !== 'OK' || !scope.projectId) throw new MaterialImageError('PROJECT_ID_REQUIRED', 400);
  const { id } = await params.params;
  if (!UUID.test(id)) throw new MaterialImageError('MATERIAL_NOT_FOUND', 404);
  const db = interiorRbacRpcClient(ctx.supabase);
  let material: InteriorRbacRpcResponse;
  try { material = await db.rpc('interior_read_material_spec', { p_project_id: scope.projectId, p_material_id: id, p_code: null, p_for_write: request.method === 'POST' }); }
  catch { throw new MaterialImageError('MATERIAL_READ_FAILED', 503); }
  if (material.error) throw databaseError(material.error);
  if (material.data === null) throw new MaterialImageError('MATERIAL_NOT_FOUND', 404);
  if (!isInteriorRbacRecord(material.data) || material.data.id !== id || typeof material.data.revision_id !== 'string' || material.data.project_id !== scope.projectId) throw new MaterialImageError('MATERIAL_READ_FAILED', 503);
  return { ctx, db, id, material: material.data, projectId: scope.projectId };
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
    const { ctx, db, material, projectId, id } = resolved;
    if (material.status !== 'draft') throw new MaterialImageError('MATERIAL_IMAGE_REVISION_LOCKED', 409);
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
    // Only a definite SQL rollback or explicit CAS conflict permits deleting this upload.
    let saved: InteriorRbacRpcResponse;
    try {
      saved = await db.rpc('interior_set_material_image', { p_project_id: projectId, p_material_id: id, p_expected_key: material.image_object_key ?? null, p_new_key: key });
    } catch { throw new MaterialImageError('IMAGE_SAVE_UNCERTAIN', 503); }
    if (saved.error) {
      cleanupSafe = /^(22|23|42)[0-9A-Z]{3}$/.test(saved.error.code ?? '') || ['P0002', '40001', '40P01'].includes(saved.error.code ?? '');
      if (!cleanupSafe) throw new MaterialImageError('IMAGE_SAVE_UNCERTAIN', 503);
      throw databaseError(saved.error);
    }
    if (!isInteriorRbacRecord(saved.data) || saved.data.status !== 'COMMITTED') {
      cleanupSafe = isInteriorRbacRecord(saved.data) && saved.data.status === 'CONFLICT';
      throw new MaterialImageError(cleanupSafe ? 'IMAGE_SAVE_CONFLICT' : 'IMAGE_SAVE_UNCERTAIN', cleanupSafe ? 409 : 503);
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
