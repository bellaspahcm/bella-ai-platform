import { NextRequest, NextResponse } from 'next/server';
import { POST } from '@/app/api/interior/upload/route';
import { GET } from '@/app/api/interior/design/files/[blobId]/[filename]/route';
import { resolveInteriorContext, requestedProjectScope } from '../lib/server-context';
import { uploadPrivateDesignFile, presignPrivateDesignFile, MaterialImageError } from '../lib/material-image-storage';
import { designFileReference } from '../lib/design-file-storage';
jest.mock('../lib/server-context', () => ({ resolveInteriorContext: jest.fn(), requestedProjectScope: jest.fn() }));
jest.mock('../lib/material-image-storage', () => ({ ...jest.requireActual('../lib/material-image-storage'), uploadPrivateDesignFile: jest.fn(), presignPrivateDesignFile: jest.fn() }));
const tenant = '10000000-0000-4000-8000-000000000001';
const project = '20000000-0000-4000-8000-000000000001';
const revision = '30000000-0000-4000-8000-000000000001';
const blob = '40000000-0000-4000-8000-000000000001';
const reference = designFileReference(project, revision, blob, 'file.pdf');
const params = () => ({ params: Promise.resolve({ blobId: blob, filename: 'file.pdf' }) });
const download = () => new NextRequest(`http://localhost${reference}`);
function setup({ status = 'draft', allow = true, refs = [reference], rowTenant = tenant, rowProject = project }: { status?: string; allow?: boolean; refs?: string[]; rowTenant?: string; rowProject?: string } = {}) {
  const rpc = jest.fn(async (name: string) => ({ data: name === 'interior_authorize_action' ? [{ status: allow ? 'ALLOW' : 'DENY' }] : [{ id: revision, projectId: rowProject, tenantId: rowTenant, status, assets: refs.map(fileUrl => ({ id: blob, revisionId: revision, tenantId: rowTenant, fileUrl })) }], error: null }));
  (resolveInteriorContext as jest.Mock).mockResolvedValue({ ok: true, tenantId: tenant, supabase: { rpc } });
  (requestedProjectScope as jest.Mock).mockResolvedValue({ status: 'OK', projectId: project });
  (uploadPrivateDesignFile as jest.Mock).mockResolvedValue(undefined);
  (presignPrivateDesignFile as jest.Mock).mockReturnValue('https://private.example/signed');
  return rpc;
}
function upload(file = new File(['%PDF-1.7\n%%EOF'], 'file.pdf', { type: 'application/pdf' }), formProject = project) {
  const body = new FormData(); body.set('file', file); body.set('projectId', formProject); body.set('revisionId', revision);
  return new NextRequest(`http://localhost/api/interior/upload?projectId=${project}&revisionId=${revision}`, { method: 'POST', body });
}
describe('private design upload and persisted-reference gateway', () => {
  beforeEach(() => jest.clearAllMocks());
  it('checks upload context, create permission and exact draft before private PUT, returning a permanent app reference', async () => {
    const rpc = setup();
    const response = await POST(upload());
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body).toMatchObject({ success: true, contentType: 'application/pdf', size: 14 });
    expect(body.url).toMatch(new RegExp(`^/api/interior/design/files/[a-f0-9-]+/file.pdf\\?projectId=${project}&revisionId=${revision}$`));
    expect(body.url).not.toContain('Signature');
    expect(rpc).toHaveBeenCalledWith('interior_authorize_action', expect.objectContaining({ p_permission_id: 'interior:design:create', p_project_id: project, p_tenant_id: tenant }));
    expect(rpc).toHaveBeenCalledWith('interior_list_design_revisions', { p_project_id: project });
    expect(uploadPrivateDesignFile).toHaveBeenCalledWith(expect.stringContaining(`interior/design-files/${tenant}/${project}/${revision}/`), expect.any(Buffer), 'application/pdf');
  });
  it('preserves context denial before storage', async () => {
    setup(); (resolveInteriorContext as jest.Mock).mockResolvedValue({ ok: false, response: NextResponse.json({}, { status: 403 }) });
    expect((await POST(upload())).status).toBe(403);
    expect(uploadPrivateDesignFile).not.toHaveBeenCalled();
  });
  it.each([{ allow: false }, { status: 'approved' }, { rowTenant: project }, { rowProject: blob }])('refuses unauthorized, locked, cross-tenant or foreign revision before PUT: %j', async options => {
    setup(options);
    expect([403,404,409]).toContain((await POST(upload())).status);
    expect(uploadPrivateDesignFile).not.toHaveBeenCalled();
  });
  it('rejects mismatched form scope and unsupported active content', async () => {
    setup();
    expect((await POST(upload(undefined, blob))).status).toBe(422);
    expect((await POST(upload(new File(['<svg/>'], 'file.svg', { type: 'image/svg+xml' })))).status).toBe(415);
    expect((await POST(upload(new File(['<html/>'], 'file.pdf', { type: 'application/pdf' })))).status).toBe(415);
    expect(uploadPrivateDesignFile).not.toHaveBeenCalled();
  });
  it('retains the private-storage guard and does not report success on R2 errors', async () => {
    setup(); (uploadPrivateDesignFile as jest.Mock).mockRejectedValue(new MaterialImageError('R2_PRIVATE_STORAGE_NOT_CONFIGURED', 503));
    const response = await POST(upload());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ success: false, error: 'INTERIOR_PRIVATE_STORAGE_NOT_CONFIGURED' });
    (uploadPrivateDesignFile as jest.Mock).mockRejectedValue(new MaterialImageError('R2_IMAGE_REQUEST_FAILED', 502));
    expect((await POST(upload())).status).toBe(502);
  });
  it('bounds declared and streamed body size before storing', async () => {
    setup();
    const declared = new NextRequest('http://localhost/api/interior/upload', { method: 'POST', headers: { 'Content-Type': 'multipart/form-data; boundary=x', 'Content-Length': '9999999' }, body: 'x' });
    expect((await POST(declared)).status).toBe(413);
    const streamed = new NextRequest(`http://localhost/api/interior/upload?projectId=${project}&revisionId=${revision}`, { method: 'POST', headers: { 'Content-Type': 'multipart/form-data; boundary=x' }, body: new Uint8Array(4 * 1024 * 1024 + 64 * 1024 + 1) });
    expect((await POST(streamed)).status).toBe(413);
    expect(uploadPrivateDesignFile).not.toHaveBeenCalled();
  });
  it('presigns only an exact persisted reference in the authorized tenant/project/revision', async () => {
    const rpc = setup();
    const response = await GET(download(), params());
    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe('https://private.example/signed');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(rpc).toHaveBeenCalledWith('interior_list_design_revisions', { p_project_id: project });
    expect(presignPrivateDesignFile).toHaveBeenCalledWith(`interior/design-files/${tenant}/${project}/${revision}/${blob}.pdf`, 'file.pdf');
  });
  it.each([{ refs: [] }, { refs: [reference.replace(project, blob)] }, { rowTenant: project }, { rowProject: blob }])('denies unlinked/foreign stored references: %j', async options => {
    setup(options);
    expect((await GET(download(), params())).status).toBe(404);
    expect(presignPrivateDesignFile).not.toHaveBeenCalled();
  });
  it('requires explicit scope and refuses traversal/CRLF filenames before signing', async () => {
    setup(); (requestedProjectScope as jest.Mock).mockResolvedValue({ status: 'OK' });
    expect((await GET(download(), params())).status).toBe(422);
    setup();
    expect((await GET(download(), { params: Promise.resolve({ blobId: blob, filename: '../bad.pdf' }) })).status).toBe(404);
    expect((await GET(download(), { params: Promise.resolve({ blobId: blob, filename: 'bad\r\nfile.pdf' }) })).status).toBe(404);
    expect(presignPrivateDesignFile).not.toHaveBeenCalled();
  });
});
