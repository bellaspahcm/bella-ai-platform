import { NextRequest, NextResponse } from 'next/server';
import { resolveInteriorContext, requestedProjectScope } from '@/products/bella-interior/lib/server-context';
import { interiorRbacRpcClient, isInteriorRbacRecord, validInteriorUuid } from '@/products/bella-interior/lib/rbac-api';
import { MaterialImageError } from '@/products/bella-interior/lib/material-image-storage';
import { DESIGN_FILE_BODY_MAX_BYTES, DESIGN_FILE_HEADERS, limitedDesignBody, storeDesignFile } from '@/products/bella-interior/lib/design-file-storage';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers: DESIGN_FILE_HEADERS });

/** Private bucket + authenticated short-lived downloads only; no public URL fallback. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const type = request.headers.get('content-type') ?? '';
    if (!type.toLowerCase().startsWith('multipart/form-data;')) return fail('DESIGN_FILE_REQUIRED', 400);
    if (Number(request.headers.get('content-length')) > DESIGN_FILE_BODY_MAX_BYTES) return fail('DESIGN_FILE_TOO_LARGE', 413);
    const ctx = await resolveInteriorContext(request);
    if (!ctx.ok) return ctx.response;
    const scope = await requestedProjectScope(request);
    const revisionId = request.nextUrl.searchParams.get('revisionId');
    if (scope.status !== 'OK' || !validInteriorUuid(scope.projectId) || !validInteriorUuid(revisionId)) return fail('DESIGN_FILE_SCOPE_REQUIRED', 422);
    const rpc = interiorRbacRpcClient(ctx.supabase);
    const authorization = await rpc.rpc('interior_authorize_action', { p_permission_id: 'interior:design:create', p_tenant_id: ctx.tenantId, p_project_id: scope.projectId, p_branch_id: null });
    if (authorization.error) return fail('INTERIOR_AUTHORIZATION_UNAVAILABLE', 503);
    if (!Array.isArray(authorization.data) || authorization.data.length !== 1 || !isInteriorRbacRecord(authorization.data[0]) || authorization.data[0].status !== 'ALLOW') return fail('INTERIOR_PERMISSION_DENIED', 403);
    const revisions = await rpc.rpc('interior_list_design_revisions', { p_project_id: scope.projectId });
    if (revisions.error) return fail(revisions.error.code === '42501' || revisions.error.message?.includes('AuthorizationViolation') ? 'INTERIOR_PERMISSION_DENIED' : 'INTERIOR_DESIGN_READ_UNAVAILABLE', revisions.error.code === '42501' || revisions.error.message?.includes('AuthorizationViolation') ? 403 : 503);
    if (!Array.isArray(revisions.data)) return fail('INTERIOR_DESIGN_READ_UNAVAILABLE', 503);
    const revision = revisions.data.filter(isInteriorRbacRecord).find(row => row.id === revisionId && row.projectId === scope.projectId && row.tenantId === ctx.tenantId);
    if (!revision) return fail('INTERIOR_DESIGN_REVISION_NOT_FOUND', 404);
    if (revision.status !== 'draft') return fail('INTERIOR_DESIGN_REVISION_LOCKED', 409);
    const bytes = await limitedDesignBody(request.body);
    let form: FormData;
    try { form = await new Response(new Uint8Array(bytes), { headers: { 'Content-Type': type } }).formData(); }
    catch { return fail('DESIGN_FILE_REQUIRED', 400); }
    if (form.get('projectId') !== scope.projectId || form.get('revisionId') !== revisionId || [...form.keys()].some(key => !['file','projectId','revisionId'].includes(key))) return fail('DESIGN_FILE_SCOPE_MISMATCH', 422);
    const file = form.get('file');
    if (!(file instanceof File) || form.getAll('file').length !== 1 || form.getAll('projectId').length !== 1 || form.getAll('revisionId').length !== 1) return fail('DESIGN_FILE_REQUIRED', 400);
    const stored = await storeDesignFile(ctx.tenantId, scope.projectId, revisionId, file);
    // An unlinked private object may remain if the later DB command fails. Do not delete an uncertain commit.
    return NextResponse.json({ success: true, ...stored }, { status: 201, headers: DESIGN_FILE_HEADERS });
  } catch (error) {
    if (error instanceof MaterialImageError) return fail(error.code === 'R2_PRIVATE_STORAGE_NOT_CONFIGURED' ? 'INTERIOR_PRIVATE_STORAGE_NOT_CONFIGURED' : error.code, error.status);
    return fail('INTERIOR_DESIGN_UPLOAD_UNAVAILABLE', 503);
  }
}
