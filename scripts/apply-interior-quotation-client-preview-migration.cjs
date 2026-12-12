'use strict';

const { execFileSync } = require('node:child_process');
const { createHash, X509Certificate } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { rootCertificates } = require('node:tls');
const { assertProductionTarget } = require('./apply-platform-health-probe-migration.cjs');
const { normalizeMigrationSql, normalizeRecordedMigrationStatements } = require('./apply-e2e-pr-migrations.cjs');

const EXPECTED_VERSION = '20261209000511';
const EXPECTED_NAME = 'interior_quotation_customer_preview_rpc';
// Pin the SHA-256 of the exact committed Git blob bytes for the migration.
const EXPECTED_SHA256 = 'EC740A27CE631BBAEAE24E430BF8E775FBE6A4D8C59DA36716E7166FBCF57086';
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

async function verifyProductionFunction(client) {
  const result = await client.query([
    'SELECT p.oid IS NOT NULL AS function_exists,',
    "      p.prosecdef AS security_definer, p.prorettype = 'jsonb'::regtype AS returns_jsonb,",
    "      coalesce(p.proconfig, ARRAY[]::text[]) @> ARRAY['search_path=\"\"'] AS pinned_search_path,",
    '      pg_get_userbyid(p.proowner) = pg_get_userbyid(d.datdba) AS owner_is_database_owner,',
    "      NOT has_function_privilege('anon', p.oid, 'EXECUTE')",
    "        AND has_function_privilege('authenticated', p.oid, 'EXECUTE')",
    "        AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')",
    "        AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a",
    "          WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS authenticated_only,",
    "      position('auth.uid()' IN p.prosrc) > 0",
    "        AND position('interior_actor_tenant' IN p.prosrc) > 0",
    "        AND position('interior_has_permission' IN p.prosrc) > 0",
    "        AND position('interior:contract:read' IN p.prosrc) > 0",
    "        AND position('q.id = p_quotation_id' IN p.prosrc) > 0",
    "        AND position('q.tenant_id = v_tenant_id' IN p.prosrc) > 0",
    "        AND position('v_quote.project_id' IN p.prosrc) > 0",
    "        AND position('qi.tenant_id = v_tenant_id' IN p.prosrc) > 0",
    "        AND position('qi.quotation_id = v_quote.id' IN p.prosrc) > 0",
    "        AND position('interior_quotation_items' IN p.prosrc) > 0",
    "        AND position('internal_unit_cost' IN p.prosrc) = 0",
    "        AND position('gross_margin' IN p.prosrc) = 0",
    "        AND position('cost_breakdown' IN p.prosrc) = 0 AS reviewed_source",
    "    FROM (SELECT to_regprocedure('public.interior_read_quotation_client_preview(uuid)') AS oid) expected",
    '    LEFT JOIN pg_proc p ON p.oid = expected.oid',
    '    CROSS JOIN pg_database d WHERE d.datname = current_database()',
  ].join('\n'));
  const row = result.rows[0];
  if (result.rows.length !== 1 || !row.function_exists || !row.security_definer ||
      !row.returns_jsonb || !row.pinned_search_path || !row.owner_is_database_owner ||
      !row.authenticated_only || !row.reviewed_source) {
    throw new Error('Interior quotation client preview RPC read-back did not match the reviewed security contract.');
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
      throw new Error('Interior quotation client preview migration name, version or recorded SQL did not match Git.');
    }
    await verifyProductionFunction(client);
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

async function applyReviewedMigration(client, migrationText) {
  let commitSent = false;
  let action = 'applied';
  await client.query('BEGIN');
  try {
    await client.query("SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '60s'");
    const identity = await client.query([
      'SELECT current_user AS executor, session_user AS session,',
      '      pg_get_userbyid(datdba) AS database_owner,',
      "      has_schema_privilege(current_user, 'public', 'CREATE') AS schema_create,",
      "      has_table_privilege(current_user, 'supabase_migrations.schema_migrations', 'SELECT') AS ledger_read,",
      "      has_table_privilege(current_user, 'supabase_migrations.schema_migrations', 'INSERT') AS ledger_insert",
      '      FROM pg_database WHERE datname = current_database()',
    ].join('\n'));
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
        throw new Error('Interior quotation client preview migration version exists with a different ledger record.');
      }
      await verifyProductionFunction(client);
      action = 'already present';
    } else {
      const history = await client.query(
        'SELECT version, statements FROM supabase_migrations.schema_migrations WHERE statements IS NOT NULL AND version <> $1',
        [EXPECTED_VERSION],
      );
      if (history.rows.some(row => normalizeRecordedMigrationStatements(row.statements) === normalizeMigrationSql(migrationText))) {
        throw new Error('Interior quotation client preview migration SQL is already recorded under another version.');
      }

      await client.query(migrationText);
      await verifyProductionFunction(client);
      await client.query(
        'INSERT INTO supabase_migrations.schema_migrations (version, name, statements, created_by) VALUES ($1, $2, $3, current_user)',
        [EXPECTED_VERSION, EXPECTED_NAME, [migrationText]],
      );
      const readback = await client.query(
        'SELECT name, statements FROM supabase_migrations.schema_migrations WHERE version = $1',
        [EXPECTED_VERSION],
      );
      if (readback.rows.length !== 1 || readback.rows[0].name !== EXPECTED_NAME ||
          normalizeRecordedMigrationStatements(readback.rows[0].statements) !== normalizeMigrationSql(migrationText)) {
        throw new Error('Interior quotation client preview migration ledger transaction read-back failed.');
      }
    }

    commitSent = true;
    await client.query('COMMIT');
  } catch (error) {
    if (commitSent) throw new Error('COMMIT outcome unknown; inspect Production ledger before retry.');
    try { await client.query('ROLLBACK'); } catch { /* Preserve the original failure. */ }
    throw error;
  }

  return action;
}

async function main() {
  assertRunnerContext();
  executionStage = 'migration-integrity';
  const bytes = readFileSync(MIGRATION_PATH);
  if (createHash('sha256').update(bytes).digest('hex').toUpperCase() !== EXPECTED_SHA256) {
    throw new Error('Interior quotation client preview migration content does not match the reviewed SHA-256.');
  }
  const migrationText = bytes.toString('utf8');

  executionStage = 'target-config';
  const databaseUrl = process.env.PRODUCTION_SUPABASE_DB_URL;
  const { Client } = require('pg');
  const client = new Client(productionClientConfig(databaseUrl));
  let action;
  try {
    executionStage = 'database-connect';
    await client.connect();
    executionStage = 'database-transaction';
    action = await applyReviewedMigration(client, migrationText);
  } finally {
    await client.end().catch(() => {});
  }
  executionStage = 'read-back';
  await verifyProductionReadback(databaseUrl, migrationText);
  console.log('Interior quotation client preview migration ' + EXPECTED_VERSION + ': ' + action + '.');
}

if (require.main === module) {
  main().catch(error => {
    const known = /^(Production migration can run only from the protected main release workflow\.|Invalid GitHub release SHA\.|Main changed; refusing Production migration\.|Interior quotation client preview migration content does not match the reviewed SHA-256\.|Secure Production database configuration is required\.|Production database target does not match the approved Supabase project\.|Reviewed Supabase root certificate fingerprint mismatch\.|Production database executor identity or privileges rejected\.|Interior quotation client preview migration version exists with a different ledger record\.|Interior quotation client preview migration SQL is already recorded under another version\.|Interior quotation client preview RPC read-back did not match the reviewed security contract\.|Interior quotation client preview migration ledger transaction read-back failed\.|Interior quotation client preview migration name, version or recorded SQL did not match Git\.|COMMIT outcome unknown; inspect Production ledger before retry\.)/;
    const message = known.test(error.message) ? error.message : 'Interior quotation client preview migration runner failed; inspect Production ledger before retry.';
    console.error(message + ' stage=' + executionStage + ' code=' + safeErrorCode(error));
    process.exitCode = 1;
  });
}

module.exports = { EXPECTED_VERSION, EXPECTED_NAME, EXPECTED_SHA256, applyReviewedMigration, verifyProductionFunction };
