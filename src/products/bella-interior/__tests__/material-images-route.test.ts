import { NextResponse } from 'next/server';
import { GET, POST } from '@/app/api/interior/materials/[id]/image/route';
import { resolveInteriorContext, requestedProjectScope } from '../lib/server-context';
import { normalizeMaterialImage, uploadMaterialImage, deleteMaterialImage, readMaterialImage } from '../lib/material-image-storage';
import { materialImageKey } from '../lib/material-image-storage';

jest.mock('../lib/server-context', () => ({ resolveInteriorContext: jest.fn(), requestedProjectScope: jest.fn() }));
jest.mock('../lib/material-image-storage', () => ({
  ...jest.requireActual('../lib/material-image-storage'),
  normalizeMaterialImage: jest.fn(), uploadMaterialImage: jest.fn(), deleteMaterialImage: jest.fn(), readMaterialImage: jest.fn(),
}));

const TENANT = '11111111-1111-4111-8111-111111111111';
const PROJECT = '22222222-2222-4222-8222-222222222222';
const ID = '33333333-3333-4333-8333-333333333333';
const REV = '44444444-4444-4444-8444-444444444444';
const params = () => ({ params: Promise.resolve({ id: ID }) });
function setup({ key = null, status = 'draft', saved = { data: { status: 'COMMITTED', id: ID }, error: null }, missing = false }: { key?: string | null; status?: string; saved?: { data: Record<string, unknown> | null; error: { code?: string } | null }; missing?: boolean } = {}) {
  const rpc = jest.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === 'interior_read_material_spec') return { data: missing || args.p_project_id !== PROJECT ? null : { id: ID, revision_id: REV, project_id: PROJECT, image_object_key: key, status }, error: null };
    if (name === 'interior_set_material_image') return saved;
    throw new Error(`Unexpected RPC ${name}`);
  });
  const from = jest.fn(() => { throw new Error('Direct table access is forbidden'); });
  (resolveInteriorContext as jest.Mock).mockResolvedValue({ ok: true, tenantId: TENANT, supabase: { rpc, from } });
  (requestedProjectScope as jest.Mock).mockResolvedValue({ status: 'OK', projectId: PROJECT });
  (normalizeMaterialImage as jest.Mock).mockResolvedValue(Buffer.from('normalized image'));
  (uploadMaterialImage as jest.Mock).mockResolvedValue(undefined);
  (deleteMaterialImage as jest.Mock).mockResolvedValue(undefined);
  return { from, rpc };
}
function uploadRequest() {
  const body = new FormData();
  body.set('file', new File([new Uint8Array([1, 2, 3])], 'photo.png', { type: 'image/png' }));
  return new Request(`http://localhost/api/interior/materials/${ID}/image?projectId=${PROJECT}`, { method: 'POST', body });
}

describe('material image authorization, persistence and failure paths', () => {
  beforeEach(() => jest.clearAllMocks());
  it('preserves authorization denial without touching storage or material tables', async () => {
    (resolveInteriorContext as jest.Mock).mockResolvedValue({ ok: false, response: NextResponse.json({}, { status: 403 }) });
    expect((await POST(uploadRequest(), params())).status).toBe(403);
    expect(uploadMaterialImage).not.toHaveBeenCalled();
  });
  it('returns missing-row/project scope errors without writing storage', async () => {
    setup({ missing: true });
    expect((await POST(uploadRequest(), params())).status).toBe(404);
    setup();
    (requestedProjectScope as jest.Mock).mockResolvedValue({ status: 'OK', projectId: ID });
    expect((await POST(uploadRequest(), params())).status).toBe(404);
    expect(uploadMaterialImage).not.toHaveBeenCalled();
  });
  it('requires explicit project scope before reading the material record', async () => {
    const { from } = setup();
    (requestedProjectScope as jest.Mock).mockResolvedValue({ status: 'OK' });
    expect((await POST(uploadRequest(), params())).status).toBe(400);
    expect(from).not.toHaveBeenCalled();
  });
  it('rejects locked revisions before parsing or uploading image data', async () => {
    setup({ status: 'approved' });
    expect((await POST(uploadRequest(), params())).status).toBe(409);
    expect(normalizeMaterialImage).not.toHaveBeenCalled();
    expect(uploadMaterialImage).not.toHaveBeenCalled();
  });
  it('commits a new R2 key under the original-null condition before reporting success', async () => {
    const { rpc, from } = setup();
    const response = await POST(uploadRequest(), params());
    expect(response.status).toBe(200);
    const uploadedKey = (uploadMaterialImage as jest.Mock).mock.calls[0][0];
    expect(rpc).toHaveBeenCalledWith('interior_read_material_spec', { p_project_id: PROJECT, p_material_id: ID, p_code: null, p_for_write: true });
    expect(rpc).toHaveBeenCalledWith('interior_set_material_image', { p_project_id: PROJECT, p_material_id: ID, p_expected_key: null, p_new_key: uploadedKey });
    expect(from).not.toHaveBeenCalled();
    expect(await response.json()).toEqual({ success: true, imageUrl: `/api/interior/materials/${ID}/image?projectId=${PROJECT}` });
  });
  it('cleans only the new upload after a DB/CAS or lock conflict, retaining the old image', async () => {
    const old = materialImageKey(TENANT, PROJECT, ID);
    const { rpc } = setup({ key: old, saved: { data: null, error: { code: '23514' } } });
    expect((await POST(uploadRequest(), params())).status).toBe(409);
    expect(rpc).toHaveBeenCalledWith('interior_set_material_image', expect.objectContaining({ p_expected_key: old }));
    expect(deleteMaterialImage).toHaveBeenCalledWith((uploadMaterialImage as jest.Mock).mock.calls[0][0]);
    expect(deleteMaterialImage).not.toHaveBeenCalledWith(old);
  });
  it('deletes only the uncommitted upload when the RPC explicitly returns CAS CONFLICT', async () => {
    const old = materialImageKey(TENANT, PROJECT, ID);
    setup({ key: old, saved: { data: { status: 'CONFLICT' }, error: null } });
    expect((await POST(uploadRequest(), params())).status).toBe(409);
    expect(deleteMaterialImage).toHaveBeenCalledTimes(1);
    expect(deleteMaterialImage).toHaveBeenCalledWith((uploadMaterialImage as jest.Mock).mock.calls[0][0]);
    expect(deleteMaterialImage).not.toHaveBeenCalledWith(old);
  });
  it.each([['42501', 403], ['P0002', 404], ['22023', 422]])('sanitizes write denial %s and cleans a rolled-back upload', async (code, status) => {
    setup({ saved: { data: null, error: { code } } });
    const response = await POST(uploadRequest(), params());
    expect(response.status).toBe(status);
    expect(deleteMaterialImage).toHaveBeenCalledTimes(1);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });
  it('retains a new object on an unrecognized success payload rather than guessing its commit state', async () => {
    setup({ saved: { data: { status: 'UNKNOWN' }, error: null } });
    expect((await POST(uploadRequest(), params())).status).toBe(503);
    expect(deleteMaterialImage).not.toHaveBeenCalled();
  });
  it('retains the old DB image when upload fails and never writes a guessed URL', async () => {
    const { rpc } = setup();
    (uploadMaterialImage as jest.Mock).mockRejectedValue(new Error('R2 failed'));
    expect((await POST(uploadRequest(), params())).status).toBe(500);
    expect(rpc).not.toHaveBeenCalledWith('interior_set_material_image', expect.anything());
    expect(deleteMaterialImage).not.toHaveBeenCalled();
  });
  it('retains the uploaded object when a transport failure might hide a committed DB update', async () => {
    setup({ saved: { data: null, error: {} } });
    const response = await POST(uploadRequest(), params());
    expect(response.status).toBe(503);
    expect(deleteMaterialImage).not.toHaveBeenCalled();
    const { rpc } = setup();
    rpc.mockImplementation(async (name: string) => {
      if (name === 'interior_set_material_image') throw new Error('response lost after commit');
      return { data: { id: ID, revision_id: REV, project_id: PROJECT, image_object_key: null, status: 'draft' }, error: null };
    });
    expect((await POST(uploadRequest(), params())).status).toBe(503);
    expect(deleteMaterialImage).not.toHaveBeenCalled();
  });
  it('rejects JSON without invoking the generic body/context parser', async () => {
    setup();
    expect((await POST(new Request('http://localhost/image', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"file":"not multipart"}' }), params())).status).toBe(400);
    expect(resolveInteriorContext).not.toHaveBeenCalled();
  });
  it('deletes replaced objects only after a successful conditional commit', async () => {
    const old = materialImageKey(TENANT, PROJECT, ID);
    const { rpc } = setup({ key: old });
    expect((await POST(uploadRequest(), params())).status).toBe(200);
    expect(deleteMaterialImage).toHaveBeenCalledWith(old);
    expect(rpc.mock.invocationCallOrder[1]).toBeLessThan((deleteMaterialImage as jest.Mock).mock.invocationCallOrder[0]);
  });
  it('serves authorized bytes privately and refuses foreign keys', async () => {
    const { rpc } = setup({ key: materialImageKey(TENANT, PROJECT, ID) });
    (readMaterialImage as jest.Mock).mockResolvedValue(new Response('webp bytes'));
    const response = await GET(new Request('http://localhost/image'), params());
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('interior_read_material_spec', expect.objectContaining({ p_for_write: false }));
    expect(await response.text()).toBe('webp bytes');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('Content-Type')).toBe('image/webp');
    setup({ key: materialImageKey(PROJECT, PROJECT, ID) });
    expect((await GET(new Request('http://localhost/image'), params())).status).toBe(404);
    expect(readMaterialImage).toHaveBeenCalledTimes(1);
  });
  it('bounds upload body before reading a declared oversized payload', async () => {
    setup();
    const request = new Request('http://localhost/image', { method: 'POST', headers: { 'Content-Type': 'multipart/form-data; boundary=test', 'Content-Length': '999999999' }, body: 'oversized' });
    expect((await POST(request, params())).status).toBe(413);
    expect(normalizeMaterialImage).not.toHaveBeenCalled();
  });
  it('also bounds body reads when the caller omits the Content-Length header', async () => {
    setup();
    const request = new Request('http://localhost/image', { method: 'POST', headers: { 'Content-Type': 'multipart/form-data; boundary=test' }, body: new Uint8Array(4 * 1024 * 1024 + 64 * 1024 + 1) });
    expect((await POST(request, params())).status).toBe(413);
    expect(normalizeMaterialImage).not.toHaveBeenCalled();
  });
  it('does not proxy oversized R2 objects into browser memory', async () => {
    setup({ key: materialImageKey(TENANT, PROJECT, ID) });
    (readMaterialImage as jest.Mock).mockResolvedValue(new Response(new Uint8Array(4 * 1024 * 1024 + 1)));
    expect((await GET(new Request('http://localhost/image'), params())).status).toBe(413);
  });
});
