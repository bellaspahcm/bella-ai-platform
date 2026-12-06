import { liveVerificationEnabled } from './helpers/live-verification';

describe('Interior live verification target authority', () => {
  const env: NodeJS.ProcessEnv = { NEXT_PUBLIC_SUPABASE_URL: 'https://lvnvkpyxtuilhrabtlwv.supabase.co',
    INTERIOR_LIVE_PROJECT_REF: 'lvnvkpyxtuilhrabtlwv', SUPABASE_SERVICE_ROLE_KEY: 'fixture-only' };
  it('does not opt into live tests merely because credentials exist', () => {
    expect(liveVerificationEnabled(env)).toBe(false);
    expect(liveVerificationEnabled({ ...env, ENABLE_PROD_LIVE_VERIFICATION: 'false' }, true)).toBe(false);
  });
  it('requires a matching exact target for explicit live reads', () => {
    expect(liveVerificationEnabled({ ...env, ENABLE_PROD_LIVE_VERIFICATION: 'true' })).toBe(true);
    expect(() => liveVerificationEnabled({ ...env, ENABLE_PROD_LIVE_VERIFICATION: 'true', NEXT_PUBLIC_SUPABASE_URL: 'https://other.supabase.co' })).toThrow('TARGET_REJECTED');
  });
  it('requires explicit mutations and the approved test tenant', () => {
    const opted = { ...env, ENABLE_PROD_LIVE_VERIFICATION: 'true' };
    expect(() => liveVerificationEnabled(opted, true)).toThrow('MUTATION_SCOPE_REQUIRED');
    expect(() => liveVerificationEnabled({ ...opted, INTERIOR_LIVE_ALLOW_MUTATIONS: 'true', INTERIOR_LIVE_TEST_TENANT_ID: 'wrong' }, true)).toThrow('MUTATION_SCOPE_REQUIRED');
    expect(liveVerificationEnabled({ ...opted, INTERIOR_LIVE_ALLOW_MUTATIONS: 'true', INTERIOR_LIVE_TEST_TENANT_ID: '686884d2-6a4a-4581-ac8f-6ae69666b31d' }, true)).toBe(true);
    expect(liveVerificationEnabled({ ...opted, CI: 'true' }, true)).toBe(false);
  });
});
