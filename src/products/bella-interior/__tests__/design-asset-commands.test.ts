import { NextRequest } from 'next/server';
import { POST, DELETE } from '@/app/api/interior/design/route';
import { resolveInteriorContext } from '../lib/server-context';
import { resolveTenantProject } from '../lib/project-resolver';
jest.mock('../lib/server-context', () => ({ resolveInteriorContext: jest.fn() }));
jest.mock('../lib/project-resolver', () => ({ resolveTenantProject: jest.fn() }));
const project = '10000000-0000-4000-8000-000000000001';
const revision = '20000000-0000-4000-8000-000000000001';
const asset = '30000000-0000-4000-8000-000000000001';
const input = { action: 'add_visual', projectId: project, revisionId: revision, visual: { title: 'Actual render', imageUrl: '/api/interior/design/files/blob/render.webp' } };
const request = (body: unknown, method = 'POST') => new NextRequest('http://localhost/api/interior/design', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
function setup(result = { data: { status: 'COMMITTED', id: asset, projectId: project, revisionId: revision } as unknown, error: null as null | { code?: string; message?: string } }) {
  const rpc = jest.fn(async (name: string) => name === 'interior_list_design_revisions' ? { data: [{ id: revision, projectId: project }], error: null } : result);
  const from = jest.fn(() => { throw new Error('CLOSED_TABLE'); });
  (resolveInteriorContext as jest.Mock).mockResolvedValue({ ok: true, tenantId: project, supabase: { rpc, from } });
  (resolveTenantProject as jest.Mock).mockResolvedValue({ ok: true, projectId: project });
  return { rpc, from };
}
describe('Design asset command persistence', () => {
  beforeEach(() => jest.clearAllMocks());
  it.each([
    [input, 'concept_3d'],
    [{ ...input, action: 'add_drawing', visual: undefined, drawing: { title: 'Actual drawing', fileUrl: '/drawings/real.pdf' } }, 'pdf_drawing'],
    [{ ...input, action: 'add_document', visual: undefined, document: { title: 'Actual document', fileUrl: '/docs/real.pdf' } }, 'document'],
  ])('persists asset through one atomic actor-bound RPC', async (body, type) => {
    const { rpc, from } = setup();
    const response = await POST(request(body));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ success: true, data: { id: asset, revisionId: revision } });
    expect(rpc).toHaveBeenCalledWith('interior_create_design_asset', expect.objectContaining({ p_project_id: project, p_revision_id: revision, p_asset_type: type, p_notes: '{}' }));
    expect(from).not.toHaveBeenCalled();
  });
  it.each([['42501', 403], ['P0002', 404], ['23514', 409], ['22023', 422], [undefined, 503]])('sanitizes DB failure %s without in-memory success', async (code, status) => {
    setup({ data: null, error: { code, message: 'private error detail' } });
    const response = await POST(request(input));
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ success: false });
  });
  it('refuses success when the command has no committed persisted identity', async () => {
    setup({ data: { status: 'COMMITTED' }, error: null });
    expect((await POST(request(input))).status).toBe(503);
  });
  it('requires project and revision explicitly before a mutation', async () => {
    const { rpc } = setup();
    expect((await POST(request({ ...input, projectId: undefined }))).status).toBe(422);
    expect((await POST(request({ ...input, revisionId: undefined }))).status).toBe(422);
    expect((await POST(request({ ...input, visual: { title: 'Injected', imageUrl: 'javascript:alert(1)' } }))).status).toBe(422);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('scopes deletion to persisted asset and revision and rejects approved immutability', async () => {
    const { rpc } = setup();
    const body = { action: 'delete_visual', projectId: project, revisionId: revision, id: asset };
    expect((await DELETE(request(body, 'DELETE'))).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('interior_delete_design_asset', { p_project_id: project, p_revision_id: revision, p_asset_id: asset });
    setup({ data: null, error: { code: '23514' } });
    expect((await DELETE(request(body, 'DELETE'))).status).toBe(409);
  });
  it('deletes only after the project-scoped draft command confirms the same revision', async () => {
    const { rpc } = setup({ data: [{ status: 'COMMITTED', revision_id: revision }], error: null });
    const body = { action: 'delete_empty_revision', projectId: project, revisionId: revision };
    expect((await DELETE(request(body, 'DELETE'))).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('interior_delete_empty_design_revision', { p_project_id: project, p_revision_id: revision });
    setup({ data: [{ status: 'DENIED', reason: 'REVISION_HAS_CONTENT_OR_LINKS', revision_id: revision }], error: null });
    expect((await DELETE(request(body, 'DELETE'))).status).toBe(409);
    setup({ data: [{ status: 'COMMITTED', revision_id: asset }], error: null });
    expect((await DELETE(request(body, 'DELETE'))).status).toBe(503);
  });
  it('does not approve a revision bound to another supplied project', async () => {
    const { rpc } = setup();
    rpc.mockResolvedValue({ data: [{ id: revision, projectId: asset }], error: null });
    expect((await POST(request({ action: 'toggle_lock', projectId: project, revisionId: revision, versionId: revision, targetState: true }))).status).toBe(404);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it('preserves canonical technical drawing approval denial', async () => {
    const { rpc } = setup({ data: [{ status: 'DENIED', reason: 'TECHNICAL_DRAWING_REQUIRED' }], error: null });
    const response = await POST(request({ action: 'toggle_lock', projectId: project, revisionId: revision, versionId: revision, targetState: true }));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ success: false, reason: 'TECHNICAL_DRAWING_REQUIRED' });
    expect(rpc).toHaveBeenCalledWith('interior_approve_design_revision', { p_revision_id: revision, p_approval_notes: null });
  });
});
