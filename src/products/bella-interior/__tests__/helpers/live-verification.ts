/** Deliberate opt-in for legacy live suites; never infer authority from a key. */
export function liveVerificationEnabled(env: NodeJS.ProcessEnv, mutations = false): boolean {
  if (env.ENABLE_PROD_LIVE_VERIFICATION !== 'true' || env.CI || env.GITHUB_ACTIONS) return false;
  const expectedRef = 'lvnvkpyxtuilhrabtlwv';
  let url: URL;
  try { url = new URL(env.NEXT_PUBLIC_SUPABASE_URL || ''); }
  catch { throw new Error('INTERIOR_LIVE_TARGET_REQUIRED'); }
  if (env.INTERIOR_LIVE_PROJECT_REF !== expectedRef || url.href !== `https://${expectedRef}.supabase.co/`) {
    throw new Error('INTERIOR_LIVE_TARGET_REJECTED');
  }
  if (!env.SUPABASE_SERVICE_ROLE_KEY) throw new Error('INTERIOR_LIVE_CREDENTIAL_REQUIRED');
  if (mutations && (env.INTERIOR_LIVE_ALLOW_MUTATIONS !== 'true'
    || env.INTERIOR_LIVE_TEST_TENANT_ID !== '686884d2-6a4a-4581-ac8f-6ae69666b31d')) {
    throw new Error('INTERIOR_LIVE_MUTATION_SCOPE_REQUIRED');
  }
  return true;
}
