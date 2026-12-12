'use strict';

const { execFileSync } = require('node:child_process');
const { createHash, X509Certificate } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { rootCertificates } = require('node:tls');
const { assertProductionTarget } = require('./apply-platform-health-probe-migration.cjs');
const { normalizeMigrationSql, normalizeRecordedMigrationStatements } = require('./apply-e2e-pr-migrations.cjs');

const EXPECTED_VERSION = '20261210130000';
const EXPECTED_NAME = 'interior_internal_contract_signoff';
// Pin the canonical LF bytes so Windows CRLF checkouts and Linux CI verify the same reviewed SQL.
const EXPECTED_SHA256 = '12EAC2B8BF02AAD3AE7D879AE9E776AE39816E3B53EB23D774BC7C49192C6416';
const MIGRATION_PATH = join(process.cwd(), 'supabase', 'migrations', EXPECTED_VERSION + '_' + EXPECTED_NAME + '.sql');
const SUPABASE_ROOT_CA_PATH = join(__dirname, 'certificates', 'supabase-root-2021.crt');
const EXPECTED_SUPABASE_ROOT_FINGERPRINT = '807025ad50d4ed219d2c9c7d299c004f824eb00cf7f65afef607d07b72e6cafa';
let executionStage = 'runner';

function safeErrorCode(error) {
  return typeof error?.code === 'string' && /^[A-Z0-9_]{1,48}$/.test(error.code) ? error.code : 'UNCLASSIFIED';
}

function productionClientConfig(databaseUrl) {
  if (!databaseUrl || process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw new Error('Secure Production database configuration is required.');
  }
  assertProductionTarget(databaseUrl);
  const target = new URL(databaseUrl);
  target.searchParams.delete('sslmode');
  const supabaseRootCa = readFileSync(SUPABASE_ROOT_CA_PATH, 'utf8');
  const certificate = new X509Certificate(supabaseRootCa);
  if (certificate.fingerprint256.replaceAll(':', '').toLowerCase() !== EXPECTED_SUPABASE_ROOT_FINGERPRINT) {
    throw new Error('Reviewed Supabase root certificate fingerprint mismatch.');
  }
  return {
    host: target.hostname,
    port: Number(target.port || 5432),
    database: decodeURIComponent(target.pathname.slice(1)),
    user: decodeURIComponent(target.username),
    password: decodeURIComponent(target.password),
    ssl: { ca: [...rootCertificates, supabaseRootCa], rejectUnauthorized: true, servername: target.hostname },
    connectionTimeoutMillis: 10000,
  };
}

async function verifyProductionContractSignoff(client) {
  const table = await client.query(`
    SELECT c.oid IS NOT NULL AS table_exists,
      coalesce(c.relrowsecurity, false) AS rls_enabled,
      coalesce(pg_get_userbyid(c.relowner) = pg_get_userbyid(d.datdba), false) AS owner_is_database_owner,
      NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_policies p
        WHERE p.schemaname = 'public' AND p.tablename = 'interior_contract_internal_signoffs'
      ) AS has_no_policies,
      NOT EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE a.grantee = 0 OR r.rolname IN ('anon', 'authenticated', 'service_role')
      ) AS has_no_client_grants,
      NOT coalesce(has_table_privilege('anon', c.oid, 'SELECT'), false)
        AND NOT coalesce(has_table_privilege('anon', c.oid, 'INSERT'), false)
        AND NOT coalesce(has_table_privilege('anon', c.oid, 'UPDATE'), false)
        AND NOT coalesce(has_table_privilege('anon', c.oid, 'DELETE'), false)
        AND NOT coalesce(has_table_privilege('authenticated', c.oid, 'SELECT'), false)
        AND NOT coalesce(has_table_privilege('authenticated', c.oid, 'INSERT'), false)
        AND NOT coalesce(has_table_privilege('authenticated', c.oid, 'UPDATE'), false)
        AND NOT coalesce(has_table_privilege('authenticated', c.oid, 'DELETE'), false)
        AND NOT coalesce(has_table_privilege('service_role', c.oid, 'SELECT'), false)
        AND NOT coalesce(has_table_privilege('service_role', c.oid, 'INSERT'), false)
        AND NOT coalesce(has_table_privilege('service_role', c.oid, 'UPDATE'), false)
        AND NOT coalesce(has_table_privilege('service_role', c.oid, 'DELETE'), false)
        AND NOT coalesce(has_table_privilege('anon', c.oid, 'TRUNCATE'), false)
        AND NOT coalesce(has_table_privilege('authenticated', c.oid, 'TRUNCATE'), false)
        AND NOT coalesce(has_table_privilege('service_role', c.oid, 'TRUNCATE'), false)
        AND NOT coalesce(has_table_privilege('anon', c.oid, 'REFERENCES'), false)
        AND NOT coalesce(has_table_privilege('authenticated', c.oid, 'REFERENCES'), false)
        AND NOT coalesce(has_table_privilege('service_role', c.oid, 'REFERENCES'), false)
        AND NOT coalesce(has_table_privilege('anon', c.oid, 'TRIGGER'), false)
        AND NOT coalesce(has_table_privilege('authenticated', c.oid, 'TRIGGER'), false)
        AND NOT coalesce(has_table_privilege('service_role', c.oid, 'TRIGGER'), false) AS has_no_effective_client_access,
      EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute a
        WHERE a.attrelid = c.oid AND a.attname = 'confirmation_basis'
          AND a.atttypid = 'text'::regtype AND NOT a.attisdropped
      ) AS has_confirmation_basis
    FROM (SELECT to_regclass('public.interior_contract_internal_signoffs') AS oid) expected
    LEFT JOIN pg_catalog.pg_class c ON c.oid = expected.oid
    CROSS JOIN pg_catalog.pg_database d
    WHERE d.datname = current_database()
  `);
  const tableState = table.rows[0];
  if (table.rows.length !== 1 || !tableState.table_exists || !tableState.rls_enabled ||
      !tableState.owner_is_database_owner || !tableState.has_no_policies ||
      !tableState.has_no_client_grants || !tableState.has_no_effective_client_access ||
      !tableState.has_confirmation_basis) {
    throw new Error('Interior sign-off audit table security read-back did not match the reviewed contract.');
  }

  const rpc = await client.query(`
    SELECT p.oid IS NOT NULL AS function_exists,
      p.prosecdef AS security_definer,
      coalesce(p.proconfig, ARRAY[]::text[]) @> ARRAY['search_path=""'] AS pinned_search_path,
      pg_get_userbyid(p.proowner) = pg_get_userbyid(d.datdba) AS owner_is_database_owner,
      coalesce(has_function_privilege('authenticated', p.oid, 'EXECUTE'), false) AS authenticated_can_execute,
      NOT coalesce(has_function_privilege('anon', p.oid, 'EXECUTE'), true)
        AND NOT coalesce(has_function_privilege('service_role', p.oid, 'EXECUTE'), true)
        AND NOT EXISTS (
          SELECT 1
          FROM pg_catalog.aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
          WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
        ) AS privileged_acl_closed,
      position('interior_has_permission' IN p.prosrc) > 0
        AND position('INTERIOR_CONTRACT_SIGN_SEPARATION_OF_DUTIES_REQUIRED' IN p.prosrc) > 0
        AND position('INTERIOR_QUOTATION_APPROVAL_EVIDENCE_REQUIRED' IN p.prosrc) > 0
        AND position('INTERIOR_CONTRACT_CREATOR_UNKNOWN' IN p.prosrc) > 0 AS checks_business_authority
    FROM (SELECT to_regprocedure('public.interior_record_contract_internal_signoff(uuid,uuid,text)') AS oid) expected
    LEFT JOIN pg_catalog.pg_proc p ON p.oid = expected.oid
    CROSS JOIN pg_catalog.pg_database d
    WHERE d.datname = current_database()
  `);
  const rpcState = rpc.rows[0];
  if (rpc.rows.length !== 1 || !rpcState.function_exists || !rpcState.security_definer ||
      !rpcState.pinned_search_path || !rpcState.owner_is_database_owner ||
      !rpcState.authenticated_can_execute || !rpcState.privileged_acl_closed ||
      !rpcState.checks_business_authority) {
    throw new Error('Interior contract sign-off RPC security read-back did not match the reviewed contract.');
  }

  const triggers = await client.query(`
    SELECT
      EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute a
        WHERE a.attrelid = 'public.interior_contracts'::regclass
          AND a.attname = 'created_by_actor_id' AND a.atttypid = 'uuid'::regtype
          AND NOT a.attisdropped
      ) AS creator_column_present,
      EXISTS (
        SELECT 1 FROM pg_catalog.pg_trigger t
        JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
        WHERE t.tgrelid = 'public.interior_contracts'::regclass
          AND t.tgname = 'trg_interior_capture_contract_creator'
          AND NOT t.tgisinternal AND t.tgenabled = 'O'
          AND position('BEFORE INSERT OR UPDATE' IN pg_get_triggerdef(t.oid)) > 0
          AND NOT p.prosecdef
          AND coalesce(p.proconfig, ARRAY[]::text[]) @> ARRAY['search_path=""']
      ) AS creator_capture_enabled,
      EXISTS (
        SELECT 1 FROM pg_catalog.pg_trigger t
        JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
        WHERE t.tgrelid = 'public.interior_contract_internal_signoffs'::regclass
          AND t.tgname = 'trg_advance_interior_contract_internal_signoff'
          AND NOT t.tgisinternal AND t.tgenabled = 'O'
          AND position('AFTER INSERT' IN pg_get_triggerdef(t.oid)) > 0
          AND p.prosecdef
          AND coalesce(p.proconfig, ARRAY[]::text[]) @> ARRAY['search_path=""']
          AND NOT EXISTS (
            SELECT 1
            FROM pg_catalog.aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
            LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
            WHERE a.grantee = 0 OR r.rolname IN ('anon', 'authenticated', 'service_role')
          )
      ) AS signoff_transition_enabled,
      EXISTS (
        SELECT 1 FROM pg_catalog.pg_proc p
        WHERE p.oid = to_regprocedure('public.guard_interior_commercial_customer_evidence()')
          AND position('interior_contract_internal_signoffs' IN p.prosrc) > 0
          AND position('INTERIOR_CONTRACT_SIGNATURE_EVIDENCE_REQUIRED' IN p.prosrc) > 0
      ) AS commercial_guard_preserves_evidence
  `);
  const triggerState = triggers.rows[0];
  if (triggers.rows.length !== 1 || !triggerState.creator_column_present ||
      !triggerState.creator_capture_enabled || !triggerState.signoff_transition_enabled ||
      !triggerState.commercial_guard_preserves_evidence) {
    throw new Error('Interior contract sign-off trigger read-back did not match the reviewed transition contract.');
  }

  const permission = await client.query(`
    SELECT EXISTS (
      SELECT 1 FROM public.interior_role_permissions
      WHERE role_key = 'ADMIN' AND permission_id = 'interior:contract:sign'
    ) AS admin_permission_present
  `);
  if (permission.rows.length !== 1 || !permission.rows[0].admin_permission_present) {
    throw new Error('Interior contract sign-off permission read-back did not match the reviewed role contract.');
  }
}

async function verifyProductionReadback(databaseUrl, migrationText) {
  const { Client } = require('pg');
  const client = new Client(productionClientConfig(databaseUrl));
  try {
    await client.connect();
    const result = await client.query(
      'SELECT name, statements FROM supabase_migrations.schema_migrations WHERE version = $1',
      [EXPECTED_VERSION],
    );
    if (result.rows.length !== 1 || result.rows[0].name !== EXPECTED_NAME ||
        normalizeRecordedMigrationStatements(result.rows[0].statements) !== normalizeMigrationSql(migrationText)) {
      throw new Error('Interior sign-off migration name, version or recorded SQL did not match Git.');
    }
    await verifyProductionContractSignoff(client);
  } finally {
    await client.end().catch(() => {});
  }
}

function assertRunnerContext() {
  if (process.platform !== 'linux' || process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_REF !== 'refs/heads/main') {
    throw new Error('Production migration can run only from the protected main release workflow.');
  }
  const sha = process.env.GITHUB_SHA || '';
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Invalid GitHub release SHA.');
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const remote = execFileSync('git', ['ls-remote', 'origin', 'refs/heads/main'], { encoding: 'utf8' }).trim().split(/\s+/)[0];
  if (sha !== head || sha !== remote) throw new Error('Main changed; refusing Production migration.');
}

function transactionalMigrationBody(migrationText) {
  const prefix = /^BEGIN;\s*/i.exec(migrationText);
  const suffix = /\s*COMMIT;\s*$/i.exec(migrationText);
  if (!prefix || !suffix || prefix[0].length + suffix[0].length >= migrationText.length) {
    throw new Error('Interior sign-off migration transaction wrapper is invalid.');
  }
  const body = migrationText.slice(prefix[0].length, migrationText.length - suffix[0].length);
  if (/^\s*(?:BEGIN|COMMIT);/im.test(body)) {
    throw new Error('Interior sign-off migration transaction wrapper is invalid.');
  }
  return body;
}
async function applyReviewedMigration(client, migrationText, databaseUrl) {
  let commitSent = false;
  let action = 'apply';
  await client.query('BEGIN');
  try {
    await client.query("SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '60s'");
    const identity = await client.query(`SELECT current_user AS executor, session_user AS session,
      pg_get_userbyid(datdba) AS database_owner,
      has_schema_privilege(current_user, 'public', 'CREATE') AS schema_create,
      has_table_privilege(current_user, 'supabase_migrations.schema_migrations', 'SELECT') AS ledger_read,
      has_table_privilege(current_user, 'supabase_migrations.schema_migrations', 'INSERT') AS ledger_insert
      FROM pg_catalog.pg_database WHERE datname = current_database()`);
    const principal = identity.rows[0];
    if (identity.rows.length !== 1 || principal.executor !== principal.session ||
        principal.executor !== principal.database_owner || !principal.schema_create ||
        !principal.ledger_read || !principal.ledger_insert) {
      throw new Error('Production database executor identity or privileges rejected.');
    }

    await client.query('LOCK TABLE supabase_migrations.schema_migrations IN SHARE ROW EXCLUSIVE MODE');
    const recorded = await client.query(
      'SELECT name, statements FROM supabase_migrations.schema_migrations WHERE version = $1',
      [EXPECTED_VERSION],
    );
    if (recorded.rows.length > 0) {
      if (recorded.rows.length !== 1 || recorded.rows[0].name !== EXPECTED_NAME ||
          normalizeRecordedMigrationStatements(recorded.rows[0].statements) !== normalizeMigrationSql(migrationText)) {
        throw new Error('Interior sign-off migration version exists with a different ledger record.');
      }
      await verifyProductionContractSignoff(client);
      action = 'already-applied';
    } else {
      const history = await client.query(
        'SELECT version, statements FROM supabase_migrations.schema_migrations WHERE statements IS NOT NULL AND version <> $1',
        [EXPECTED_VERSION],
      );
      if (history.rows.some(row =>
        normalizeRecordedMigrationStatements(row.statements) === normalizeMigrationSql(migrationText))) {
        throw new Error('Interior sign-off migration SQL is already recorded under another version.');
      }

      await client.query(transactionalMigrationBody(migrationText));
      await verifyProductionContractSignoff(client);
      await client.query(
        'INSERT INTO supabase_migrations.schema_migrations (version,name,statements,created_by) VALUES ($1,$2,$3,current_user)',
        [EXPECTED_VERSION, EXPECTED_NAME, [migrationText]],
      );
      const readback = await client.query(
        'SELECT name, statements FROM supabase_migrations.schema_migrations WHERE version = $1',
        [EXPECTED_VERSION],
      );
      if (readback.rows.length !== 1 || readback.rows[0].name !== EXPECTED_NAME ||
          normalizeRecordedMigrationStatements(readback.rows[0].statements) !== normalizeMigrationSql(migrationText)) {
        throw new Error('Interior sign-off migration ledger transaction read-back failed.');
      }
    }

    commitSent = true;
    await client.query('COMMIT');
  } catch (error) {
    if (commitSent) throw new Error('COMMIT outcome unknown; inspect Production ledger before retry.');
    try { await client.query('ROLLBACK'); } catch { /* Preserve the original failure. */ }
    throw error;
  }

  await verifyProductionReadback(databaseUrl, migrationText).catch(() => {
    throw new Error('COMMIT acknowledged but Production sign-off migration read-back failed; inspect before retry.');
  });
  return action;
}

async function main() {
  assertRunnerContext();
  executionStage = 'migration-integrity';
  const bytes = readFileSync(MIGRATION_PATH);
  const canonicalSql = bytes.toString('utf8').replace(/\r\n/g, '\n');
  if (createHash('sha256').update(canonicalSql).digest('hex').toUpperCase() !== EXPECTED_SHA256) {
    throw new Error('Interior sign-off migration content does not match the reviewed SHA-256.');
  }
  const migrationText = bytes.toString('utf8');

  executionStage = 'target-config';
  const databaseUrl = process.env.PRODUCTION_SUPABASE_DB_URL;
  const client = new (require('pg').Client)(productionClientConfig(databaseUrl));
  let action;
  try {
    executionStage = 'database-connect';
    await client.connect();
    executionStage = 'database-transaction';
    action = await applyReviewedMigration(client, migrationText, databaseUrl);
  } finally {
    await client.end().catch(() => {});
  }
  console.log('Interior contract sign-off migration ' + EXPECTED_VERSION + ': ' +
    (action === 'apply' ? 'applied' : 'already present') + '.');
}

if (require.main === module) {
  main().catch(error => {
    const known = /^(Production migration can run only from the protected main release workflow\.|Invalid GitHub release SHA\.|Main changed; refusing Production migration\.|Secure Production database configuration is required\.|Production database target does not match the approved Supabase project\.|Reviewed Supabase root certificate fingerprint mismatch\.|Production database executor identity or privileges rejected\.|Interior sign-off migration content does not match the reviewed SHA-256\.|Interior sign-off migration version exists with a different ledger record\.|Interior sign-off migration SQL is already recorded under another version\.|Interior sign-off audit table security read-back did not match the reviewed contract\.|Interior contract sign-off RPC security read-back did not match the reviewed contract\.|Interior contract sign-off trigger read-back did not match the reviewed transition contract\.|Interior contract sign-off permission read-back did not match the reviewed role contract\.|Interior sign-off migration ledger transaction read-back failed\.|Interior sign-off migration name, version or recorded SQL did not match Git\.|COMMIT outcome unknown; inspect Production ledger before retry\.|COMMIT acknowledged but Production sign-off migration read-back failed; inspect before retry\.)/;
    const message = known.test(error.message)
      ? error.message
      : 'Interior contract sign-off migration runner failed; inspect Production ledger before retry.';
    console.error(message + ' stage=' + executionStage + ' code=' + safeErrorCode(error));
    process.exitCode = 1;
  });
}

module.exports = {
  EXPECTED_VERSION,
  EXPECTED_NAME,
  EXPECTED_SHA256,
  applyReviewedMigration,
  verifyProductionContractSignoff,
};
