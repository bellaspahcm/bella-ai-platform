import { createClient } from '@/lib/supabase-server';
import { requiredInteriorPermission, resolveInteriorContext } from '../lib/server-context';
jest.mock('@/lib/supabase-server', () => ({ createClient: jest.fn() }));

const TENANT = '11111111-1111-4111-8111-111111111111';
const PROJECT = '22222222-2222-4222-8222-222222222222';
const MATERIAL = '33333333-3333-4333-8333-333333333333';
const ACTOR = '44444444-4444-4444-8444-444444444444';
function authenticatedClient(allow = true) {
  const rpc = jest.fn(async (name: string) => {
    if (name === 'platform_current_actor_profile') return { data: [{ id: ACTOR, tenant_id: TENANT, status: 'active', tenant_status: 'active', email: 'actor@example.test', role: 'designer', full_name: null, avatar_url: null }], error: null };
    if (name === 'interior_resolve_project_id') return { data: PROJECT, error: null };
    return { data: [{ status: allow ? 'ALLOW' : 'DENY', reason: allow ? 'AUTHORIZED' : 'NO_GRANT' }], error: null };
  });
  (createClient as jest.Mock).mockReturnValue({ auth: { getUser: async () => ({ data: { user: { id: ACTOR } }, error: null }) }, rpc });
  return rpc;
}
describe('material image action authorization', () => {
  afterEach(() => jest.clearAllMocks());
  it('maps collection actions and image operations to the existing design permissions', () => {
    const collection = 'http://localhost/api/interior/materials';
    expect(requiredInteriorPermission(new Request(`http://localhost/api/interior/design/files/${MATERIAL}/file.pdf`), null)).toBe('interior:design:read');
    expect(requiredInteriorPermission(new Request('http://localhost/api/interior/design', { method: 'DELETE' }), { action: 'delete_visual' })).toBe('interior:design:update');
    expect(requiredInteriorPermission(new Request(collection), null)).toBe('interior:design:read');
    expect(requiredInteriorPermission(new Request(collection, { method: 'POST' }), {})).toBe('interior:design:create');
    expect(requiredInteriorPermission(new Request(collection, { method: 'POST' }), { action: 'toggle_spec_lock' })).toBe('interior:design:approve');
    expect(requiredInteriorPermission(new Request(collection, { method: 'POST' }), { action: 'confirm_sample' })).toBe('interior:design:update');
    expect(requiredInteriorPermission(new Request(`${collection}/${MATERIAL}/image`, { method: 'POST' }), null)).toBe('interior:design:update');
    expect(requiredInteriorPermission(new Request(`${collection}/${MATERIAL}/image`), null)).toBe('interior:design:read');
  });
  it('authorizes an explicitly scoped image request with the design update permission', async () => {
    const rpc = authenticatedClient();
    const result = await resolveInteriorContext(new Request(`http://localhost/api/interior/materials/${MATERIAL}/image?projectId=${PROJECT}`, { method: 'POST' }));
    expect(result.ok).toBe(true);
    expect(rpc).not.toHaveBeenCalledWith('interior_resolve_project_id', expect.anything());
    expect(rpc).toHaveBeenCalledWith('interior_authorize_action', expect.objectContaining({ p_tenant_id: TENANT, p_permission_id: 'interior:design:update', p_project_id: PROJECT }));
  });
  it('fails a real context authorization denial rather than trusting a material ID', async () => {
    authenticatedClient(false);
    const result = await resolveInteriorContext(new Request(`http://localhost/api/interior/materials/${MATERIAL}/image`));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(403);
  });
  it('rejects contradictory project aliases before authorizing the image operation', async () => {
    const rpc = authenticatedClient();
    const result = await resolveInteriorContext(new Request(`http://localhost/api/interior/materials/${MATERIAL}/image?projectId=${PROJECT}&project_id=${MATERIAL}`));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(403);
    expect(rpc).not.toHaveBeenCalledWith('interior_authorize_action', expect.anything());
  });
});
