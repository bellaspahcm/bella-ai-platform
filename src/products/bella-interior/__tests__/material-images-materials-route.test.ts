import { NextRequest } from 'next/server';
import { GET, POST } from '@/app/api/interior/materials/route';
import { resolveInteriorContext } from '../lib/server-context';
import { resolveTenantProject } from '../lib/project-resolver';
jest.mock('../lib/server-context', () => ({ resolveInteriorContext: jest.fn() }));
jest.mock('../lib/project-resolver', () => ({ resolveTenantProject: jest.fn() }));
const TENANT = '11111111-1111-4111-8111-111111111111';
const PROJECT = '22222222-2222-4222-8222-222222222222';
const ID = '33333333-3333-4333-8333-333333333333';
const REV = '44444444-4444-4444-8444-444444444444';
type QueryResult = { data: unknown; error: unknown };
function query(result: QueryResult) {
  const promise = Promise.resolve(result);
  return { select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), order: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), maybeSingle: jest.fn().mockResolvedValue(result), single: jest.fn().mockResolvedValue(result), then: promise.then.bind(promise) };
}
function setup(inserted: QueryResult = { data: [{ id: ID, code: 'MAT-1' }], error: null }) {
  const insertQuery = query(inserted);
  const revision = query({ data: { id: REV }, error: null });
  const materialRead = query({ data: [{ id: ID, name: 'Real wood', code: 'MAT-1', brand: '', item_category: 'wood', created_at: '2026-11-30', approved_for_use: false, spec_description: '', image_object_key: null }], error: null });
  const insert = jest.fn((_rows: unknown) => insertQuery);
  const from = jest.fn((table: string) => table === 'interior_design_revisions' ? { select: () => revision } : { select: () => materialRead, insert, update: () => query({ data: { id: ID }, error: null }) });
  (resolveInteriorContext as jest.Mock).mockResolvedValue({ ok: true, tenantId: TENANT, actor: { id: ID }, supabase: { from } });
  (resolveTenantProject as jest.Mock).mockResolvedValue({ ok: true, projectId: PROJECT });
  return { from, insert, revision, materialRead };
}
const input = { projectId: PROJECT, revisionId: REV, name: 'Real wood', code: 'MAT-1', itemCategory: 'wood', brand: 'Actual manufacturer' };
const post = (body: unknown) => new NextRequest('http://localhost/api/interior/materials', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
describe('material records for real image linkage', () => {
  beforeEach(() => jest.clearAllMocks());
  it('returns actual persisted IDs required by the subsequent image operation', async () => {
    const { insert, revision } = setup();
    const response = await POST(post(input));
    expect(response.status).toBe(201);
    expect((await response.json()).data).toEqual([{ id: ID, code: 'MAT-1' }]);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(revision.eq).toHaveBeenCalledWith('project_id', PROJECT);
    expect(revision.eq).toHaveBeenCalledWith('tenant_id', TENANT);
  });
  it('does not report persistence success when the insert returns a database error', async () => {
    setup({ data: null, error: { message: 'sensitive database error' } });
    const response = await POST(post(input));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ success: false, error: 'DB_INSERT_ERROR' });
  });
  it('rejects an unreadable supplied project without selecting an alternative', async () => {
    const { from } = setup();
    (resolveTenantProject as jest.Mock).mockResolvedValue({ ok: false });
    expect((await GET(new NextRequest(`http://localhost/api/interior/materials?projectId=${PROJECT}`))).status).toBe(404);
    expect(from).not.toHaveBeenCalled();
  });
  it('does not invent an image for a material with no stored key', async () => {
    const { revision } = setup();
    const revisionRows = query({ data: [{ id: REV, version_number: 1, status: 'draft', approved_by: null, approved_at: null }], error: null });
    revision.then = revisionRows.then;
    const response = await GET(new NextRequest(`http://localhost/api/interior/materials?projectId=${PROJECT}`));
    expect(response.status).toBe(200);
    expect((await response.json()).materials[0].imageUrl).toBe('');
  });
  it('rejects a nonempty malformed sample ID before any material lookup or update', async () => {
    const { from } = setup();
    const response = await POST(post({ projectId: PROJECT, action: 'confirm_sample', id: 'not-a-uuid' }));
    expect(response.status).toBe(400);
    expect(from).not.toHaveBeenCalled();
  });
  it('scopes code-only sample lookup to the project before selecting the first match', async () => {
    const { materialRead } = setup();
    materialRead.maybeSingle.mockResolvedValue({ data: { id: ID, revision_id: REV, brand: '', spec_description: '' }, error: null });
    const response = await POST(post({ projectId: PROJECT, action: 'confirm_sample', code: 'SHARED-CODE' }));
    expect(response.status).toBe(200);
    expect(materialRead.eq).toHaveBeenCalledWith('interior_design_revisions.project_id', PROJECT);
    const scopedIndex = materialRead.eq.mock.calls.findIndex(call => call[0] === 'interior_design_revisions.project_id');
    expect(materialRead.eq.mock.invocationCallOrder[scopedIndex]).toBeLessThan(materialRead.limit.mock.invocationCallOrder[0]);
  });
  it('inserts a batch in one statement and requires every row to be valid', async () => {
    const { insert } = setup({ data: [{ id: ID, code: 'MAT-1' }, { id: PROJECT, code: 'MAT-2' }], error: null });
    expect((await POST(post({ projectId: PROJECT, revisionId: REV, items: [input, { ...input, code: 'MAT-2' }] }))).status).toBe(201);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert.mock.calls[0][0]).toHaveLength(2);
  });
});
