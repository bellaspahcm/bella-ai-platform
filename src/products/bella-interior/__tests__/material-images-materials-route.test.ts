import { NextRequest } from 'next/server';
import { GET, POST } from '@/app/api/interior/materials/route';
import { resolveInteriorContext } from '../lib/server-context';
import { resolveTenantProject } from '../lib/project-resolver';
import { materialImageKey } from '../lib/material-image-storage';
jest.mock('../lib/server-context', () => ({ resolveInteriorContext: jest.fn() }));
jest.mock('../lib/project-resolver', () => ({ resolveTenantProject: jest.fn() }));
const TENANT = '11111111-1111-4111-8111-111111111111';
const PROJECT = '22222222-2222-4222-8222-222222222222';
const ID = '33333333-3333-4333-8333-333333333333';
const REV = '44444444-4444-4444-8444-444444444444';
const DRAFT = '55555555-5555-4555-8555-555555555555';
type Result = { data: unknown; error: { code?: string; message?: string } | null };
const material = { id: ID, code: 'MAT-1', name: 'Real wood', brand: 'Actual manufacturer', itemCategory: 'wood', specDescription: '', approvedForUse: true, imageObjectKey: null };
const revision = { id: REV, projectId: PROJECT, versionNumber: 1, status: 'draft', approvedBy: null, approvedAt: null, materialSpecs: [material] };
function setup(overrides: Record<string, Result> = {}) {
  const results: Record<string, Result> = {
    interior_list_design_revisions: { data: [revision], error: null },
    interior_insert_material_specs: { data: { revisionId: REV, items: [{ id: ID, code: 'MAT-1' }], count: 1 }, error: null },
    interior_read_material_spec: { data: { id: ID, revision_id: REV, project_id: PROJECT, status: 'draft', brand: 'Actual manufacturer', spec_description: '18mm' }, error: null },
    interior_confirm_material_sample: { data: { status: 'COMMITTED' }, error: null },
    interior_approve_design_revision: { data: [{ status: 'COMMITTED', approved_at: '2026-12-01T00:00:00Z' }], error: null },
    ...overrides,
  };
  const rpc = jest.fn(async (name: string) => { if (!results[name]) throw new Error('Unexpected RPC'); return results[name]; });
  const from = jest.fn(() => { throw new Error('Direct tables are closed'); });
  (resolveInteriorContext as jest.Mock).mockResolvedValue({ ok: true, tenantId: TENANT, actor: { id: ID }, supabase: { rpc, from } });
  (resolveTenantProject as jest.Mock).mockResolvedValue({ ok: true, projectId: PROJECT });
  return { rpc, from };
}
const input = { projectId: PROJECT, revisionId: REV, name: 'Real wood', code: 'MAT-1', itemCategory: 'wood', brand: 'Actual manufacturer' };
const post = (body: unknown) => new NextRequest('http://localhost/api/interior/materials', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const get = () => GET(new NextRequest(`http://localhost/api/interior/materials?projectId=${PROJECT}`));

describe('material API authorized RPC boundary', () => {
  beforeEach(() => jest.clearAllMocks());
  it('uses the latest empty draft instead of an older approved material list', async () => {
    const { rpc, from } = setup({ interior_list_design_revisions: { data: [{ ...revision, status: 'approved' }, { ...revision, id: DRAFT, versionNumber: 2, materialSpecs: [] }], error: null } });
    const response = await get();
    expect(await response.json()).toMatchObject({ materials: [], revisionId: DRAFT, revisionStatus: 'draft', totalCount: 0 });
    expect(rpc).toHaveBeenCalledWith('interior_list_design_revisions', { p_project_id: PROJECT });
    expect(from).not.toHaveBeenCalled();
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });
  it('does not invent image or physical sample confirmation from approvedForUse', async () => {
    setup();
    expect(await (await get()).json()).toMatchObject({ approvedCount: 0, materials: [{ imageUrl: '', sampleStatus: 'Chưa xác nhận mẫu thực tế' }] });
  });
  it('returns a private proxy only for an actual key in the material scope', async () => {
    setup({ interior_list_design_revisions: { data: [{ ...revision, materialSpecs: [{ ...material, imageObjectKey: materialImageKey(TENANT, PROJECT, ID) }] }], error: null } });
    expect((await (await get()).json()).materials[0].imageUrl).toBe(`/api/interior/materials/${ID}/image?projectId=${PROJECT}`);
    setup({ interior_list_design_revisions: { data: [{ ...revision, materialSpecs: [{ ...material, imageObjectKey: materialImageKey(PROJECT, PROJECT, ID) }] }], error: null } });
    expect((await (await get()).json()).materials[0].imageUrl).toBe('');
  });
  it('keeps neutral empty data separate from unavailable or denied reads', async () => {
    setup({ interior_list_design_revisions: { data: [], error: null } });
    expect(await (await get()).json()).toMatchObject({ success: true, materials: [], revisionId: null });
    setup({ interior_list_design_revisions: { data: null, error: { code: '42501', message: 'private DB details' } } });
    const response = await get();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ success: false, error: 'INTERIOR_PERMISSION_DENIED' });
    setup({ interior_list_design_revisions: { data: null, error: null } });
    expect((await get()).status).toBe(503);
  });
  it('inserts the entire normalized batch through one atomic command and returns persisted IDs', async () => {
    const { rpc, from } = setup({ interior_insert_material_specs: { data: { revisionId: REV, count: 2, items: [{ id: ID, code: 'MAT-1' }, { id: DRAFT, code: 'MAT-2' }] }, error: null } });
    const response = await POST(post({ projectId: PROJECT, revisionId: REV, items: [input, { ...input, code: 'MAT-2' }] }));
    expect(response.status).toBe(201);
    expect((await response.json()).data).toEqual([{ id: ID, code: 'MAT-1' }, { id: DRAFT, code: 'MAT-2' }]);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('interior_insert_material_specs', { p_project_id: PROJECT, p_revision_id: REV, p_items: expect.arrayContaining([expect.objectContaining({ code: 'MAT-1', approved_for_use: false })]) });
    const rows = rpc.mock.calls[0] as unknown as [string, { p_items: unknown[] }];
    expect(rows[1].p_items).toHaveLength(2);
    expect(from).not.toHaveBeenCalled();
  });
  it('delegates missing revision selection to the same transaction without creating rows in the API', async () => {
    const { rpc } = setup();
    expect((await POST(post({ ...input, revisionId: null }))).status).toBe(201);
    expect(rpc).toHaveBeenCalledWith('interior_insert_material_specs', expect.objectContaining({ p_revision_id: null }));
  });
  it.each([
    { ...input, revisionId: '' },
    { ...input, items: [] },
    { ...input, items: {} },
    { ...input, items: Array.from({ length: 201 }, () => input) },
    { ...input, items: [input, { code: 'BAD' }] },
    { ...input, approvedForUse: 'true' },
  ])('rejects malformed batch/revision before RPC mutation', async body => {
    const { rpc } = setup();
    expect((await POST(post(body))).status).toBe(422);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('requires an explicit project and does not pick another project on denial', async () => {
    const { rpc, from } = setup();
    expect((await POST(post({ name: 'wood', code: 'W' }))).status).toBe(400);
    (resolveTenantProject as jest.Mock).mockResolvedValue({ ok: false });
    expect((await get()).status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });
  it.each([['42501', 403], ['P0002', 404], ['23514', 409], ['23505', 409], ['22023', 422], ['PGRST202', 503], [undefined, 503]])('maps database code %s to %s without raw messages', async (code, status) => {
    setup({ interior_insert_material_specs: { data: null, error: { code, message: 'private database text' } } });
    const response = await POST(post(input));
    expect(response.status).toBe(status);
    expect(JSON.stringify(await response.json())).not.toContain('private database text');
  });
  it('rejects a supplied malformed ID instead of silently confirming another code match', async () => {
    const { rpc } = setup();
    expect((await POST(post({ projectId: PROJECT, action: 'confirm_sample', id: 123, code: 'SHARED-CODE' }))).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('uses project-scoped write-authorized read and description CAS for sample confirmation', async () => {
    const { rpc, from } = setup();
    expect((await POST(post({ projectId: PROJECT, action: 'confirm_sample', code: 'SHARED-CODE' }))).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('interior_read_material_spec', { p_project_id: PROJECT, p_material_id: null, p_code: 'SHARED-CODE', p_for_write: true });
    expect(rpc).toHaveBeenCalledWith('interior_confirm_material_sample', { p_project_id: PROJECT, p_material_id: ID, p_expected_description: '18mm', p_description: expect.stringContaining('[Hàng mẫu đạt kiểm định xưởng]') });
    expect(from).not.toHaveBeenCalled();
  });
  it.each([
    { data: { status: 'CONFLICT' }, error: null },
    { data: null, error: { code: '23514' } },
  ])('does not claim sample success on CAS or approval race', async result => {
    setup({ interior_confirm_material_sample: result });
    expect((await POST(post({ projectId: PROJECT, action: 'confirm_sample', id: ID }))).status).toBe(409);
  });
  it('refuses a locked sample before sending its mutation', async () => {
    const { rpc } = setup({ interior_read_material_spec: { data: { id: ID, project_id: PROJECT, status: 'approved', spec_description: '' }, error: null } });
    expect((await POST(post({ projectId: PROJECT, action: 'confirm_sample', id: ID }))).status).toBe(409);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it('binds revision to the authorized supplied project before canonical approval', async () => {
    const { rpc } = setup();
    expect((await POST(post({ projectId: PROJECT, action: 'toggle_spec_lock', revisionId: REV, locked: true }))).status).toBe(200);
    expect(rpc).toHaveBeenNthCalledWith(1, 'interior_list_design_revisions', { p_project_id: PROJECT });
    expect(rpc).toHaveBeenNthCalledWith(2, 'interior_approve_design_revision', { p_revision_id: REV, p_approval_notes: null });
    const { rpc: denied } = setup({ interior_list_design_revisions: { data: [{ ...revision, projectId: ID }], error: null } });
    expect((await POST(post({ projectId: PROJECT, action: 'toggle_spec_lock', revisionId: REV, locked: true }))).status).toBe(404);
    expect(denied).toHaveBeenCalledTimes(1);
  });
  it('retains the canonical technical drawing prerequisite', async () => {
    setup({ interior_approve_design_revision: { data: [{ status: 'DENIED', reason: 'TECHNICAL_DRAWING_REQUIRED' }], error: null } });
    const response = await POST(post({ projectId: PROJECT, action: 'toggle_spec_lock', revisionId: REV, locked: true }));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: 'TECHNICAL_DRAWING_REQUIRED', message: expect.stringContaining('bản vẽ kỹ thuật') });
  });
  it('never downgrades an approved revision to draft', async () => {
    const { rpc } = setup();
    const response = await POST(post({ projectId: PROJECT, action: 'toggle_spec_lock', revisionId: REV, locked: false }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: 'APPROVED_REVISION_IMMUTABLE' });
    expect(rpc).not.toHaveBeenCalled();
  });
  it('displays human approver names instead of leaking raw UUID strings', async () => {
    (resolveInteriorContext as jest.Mock).mockResolvedValue({
      ok: true,
      tenantId: TENANT,
      actor: { id: ID, full_name: 'Bella Interior Demo Manager' },
      supabase: {
        rpc: jest.fn(async () => ({
          data: [{ ...revision, status: 'approved', approvedBy: 'Bella Interior Demo Manager', approvedAt: '2026-12-04T08:00:00Z' }],
          error: null,
        })),
        from: jest.fn(),
      },
    });
    const namedRes = await (await get()).json();
    expect(namedRes.approvedBy).toBe('Bella Interior Demo Manager');
    expect(namedRes.materials[0].approvedBy).toBe('Bella Interior Demo Manager');

    (resolveInteriorContext as jest.Mock).mockResolvedValue({
      ok: true,
      tenantId: TENANT,
      actor: { id: ID, full_name: 'Bella Interior Demo Manager' },
      supabase: {
        rpc: jest.fn(async () => ({
          data: [{ ...revision, status: 'approved', approvedBy: '9077b10b-ee20-4058-907b-7a3e918b84c3', approvedAt: '2026-12-04T08:00:00Z' }],
          error: null,
        })),
        from: jest.fn(),
      },
    });
    const foreignUidRes = await (await get()).json();
    expect(foreignUidRes.approvedBy).toBeNull();
    expect(foreignUidRes.materials[0].approvedBy).toBe('');
  });
});
