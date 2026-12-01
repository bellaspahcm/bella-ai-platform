import { NextRequest, NextResponse } from 'next/server';
import { resolveInteriorContext, requestedProjectScope } from '@/products/bella-interior/lib/server-context';
import { interiorRbacRpcClient, isInteriorRbacRecord, validInteriorUuid } from '@/products/bella-interior/lib/rbac-api';
import { designFileKey, presignPrivateDesignFile, MaterialImageError } from '@/products/bella-interior/lib/material-image-storage';
import { designFileReference, DESIGN_FILENAME, DESIGN_FILE_HEADERS } from '@/products/bella-interior/lib/design-file-storage';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers: DESIGN_FILE_HEADERS });
export async function GET(request: NextRequest, context: { params: Promise<{ blobId: string; filename: string }> }): Promise<NextResponse> {
  try {
    const ctx = await resolveInteriorContext(request);
    if (!ctx.ok) return ctx.response;
    const scope = await requestedProjectScope(request);
    const revisionId = request.nextUrl.searchParams.get('revisionId');
    const { blobId, filename } = await context.params;
    if (scope.status !== 'OK' || !validInteriorUuid(scope.projectId) || !validInteriorUuid(revisionId)) return fail('DESIGN_FILE_SCOPE_REQUIRED', 422);
    if (!validInteriorUuid(blobId) || !DESIGN_FILENAME.test(filename)) return fail('DESIGN_FILE_NOT_FOUND', 404);
    const snapshot = await interiorRbacRpcClient(ctx.supabase).rpc('interior_list_design_revisions', { p_project_id: scope.projectId });
    if (snapshot.error) return fail(snapshot.error.code === '42501' || snapshot.error.message?.includes('AuthorizationViolation') ? 'INTERIOR_PERMISSION_DENIED' : 'INTERIOR_DESIGN_READ_UNAVAILABLE', snapshot.error.code === '42501' || snapshot.error.message?.includes('AuthorizationViolation') ? 403 : 503);
    if (!Array.isArray(snapshot.data)) return fail('INTERIOR_DESIGN_READ_UNAVAILABLE', 503);
    const revision = snapshot.data.filter(isInteriorRbacRecord).find(row => row.id === revisionId && row.projectId === scope.projectId && row.tenantId === ctx.tenantId);
    const reference = designFileReference(scope.projectId, revisionId, blobId, filename);
    if (!revision || !Array.isArray(revision.assets) || !revision.assets.some(asset => isInteriorRbacRecord(asset) && asset.revisionId === revisionId && asset.tenantId === ctx.tenantId && asset.fileUrl === reference)) return fail('DESIGN_FILE_NOT_FOUND', 404);
    const extension = filename.split('.').pop() ?? '';
    const key = designFileKey(ctx.tenantId, scope.projectId, revisionId, blobId, extension);
    const url = presignPrivateDesignFile(key, filename);
    return new NextResponse(null, { status: 302, headers: { ...DESIGN_FILE_HEADERS, Location: url } });
  } catch (error) {
    if (error instanceof MaterialImageError) return fail(error.code === 'R2_PRIVATE_STORAGE_NOT_CONFIGURED' ? 'INTERIOR_PRIVATE_STORAGE_NOT_CONFIGURED' : 'DESIGN_FILE_UNAVAILABLE', error.status);
    return fail('DESIGN_FILE_UNAVAILABLE', 503);
  }
}
