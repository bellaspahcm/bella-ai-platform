'use strict';

const { execFileSync } = require('node:child_process');
const { createHash, X509Certificate } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { rootCertificates } = require('node:tls');
const { assertProductionTarget } = require('./apply-platform-health-probe-migration.cjs');
const { normalizeMigrationSql, normalizeRecordedMigrationStatements } = require('./apply-e2e-pr-migrations.cjs');

const MIGRATIONS = Object.freeze([
  {
    version: '20261211140000',
    name: 'interior_workshop_payment_gate_exceptions',
    sha256: '8B690288F2526610F2DAC905091F7D661B3C0959A015C57D2D8624C272333337',
  },
  {
    version: '20261211141000',
    name: 'interior_tt99_invoice_and_work_evidence',
    sha256: '3C2ACFDA8EE8E9C3B7C6A248344FC12671FE84222D331384DBE2512D8736E494',
  },
]);
const SUPABASE_ROOT_CA_PATH = join(__dirname, 'certificates', 'supabase-root-2021.crt');
const EXPECTED_SUPABASE_ROOT_FINGERPRINT = '807025ad50d4ed219d2c9c7d299c004f824eb00cf7f65afef607d07b72e6cafa';
let executionStage = 'runner';
const REQUIRED_PRODUCTION_READBACK_CHECKS = Object.freeze([
  'exception_table_exists', 'exception_rls_enabled', 'exception_has_no_policy', 'exception_table_closed',
  'legacy_release_gate_enforced', 'unchecked_release_is_private', 'exception_release_rpc_scoped',
  'invoice_table_closed', 'work_table_closed', 'receivables_readable', 'tt99_worker_service_only',
  'journal_sources_allowed', 'tt99_cron_active',
]);

function safeErrorCode(error) {
  if (typeof error?.code === 'string' && /^[A-Z0-9_]{1,48}$/.test(error.code)) return error.code;
  const message = error?.message;
  if (message === 'Production Interior payment/TT99 read-back did not match the reviewed contracts.') {
    return 'INTERIOR_READBACK_CONTRACT_FAILED';
  }

  const safeMigrationFailures = [
    [' transaction wrapper is invalid.', 'MIGRATION_TRANSACTION_WRAPPER_INVALID'],
    [' version exists with a different ledger record.', 'MIGRATION_VERSION_LEDGER_MISMATCH'],
    [' SQL is already recorded under another version.', 'MIGRATION_SQL_DUPLICATE_LEDGER'],
    [' migration ledger transaction read-back failed.', 'MIGRATION_LEDGER_TRANSACTION_READBACK_FAILED'],
    [' migration name, version or recorded SQL did not match Git.', 'MIGRATION_LEDGER_READBACK_FAILED'],
    [' migration content does not match the reviewed SHA-256.', 'MIGRATION_CONTENT_HASH_MISMATCH'],
  ];
  for (const [suffix, code] of safeMigrationFailures) {
    if (MIGRATIONS.some(({ name }) => message === name + suffix)) return code;
  }
  return 'UNCLASSIFIED';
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

function skipSqlWhitespace(text, index) {
  while (index < text.length) {
    const code = text.charCodeAt(index);
    if (code !== 9 && code !== 10 && code !== 11 && code !== 12 && code !== 13 && code !== 32) break;
    index += 1;
  }
  return index;
}

function transactionPrefixEnd(migrationText) {
  let index = 0;
  while (index < migrationText.length) {
    index = skipSqlWhitespace(migrationText, index);
    if (migrationText.startsWith('--', index)) {
      let lineEnd = index + 2;
      while (lineEnd < migrationText.length && migrationText[lineEnd] !== '\r' && migrationText[lineEnd] !== '\n') {
        lineEnd += 1;
      }
      if (lineEnd === migrationText.length) return -1;
      index = lineEnd + (migrationText[lineEnd] === '\r' && migrationText[lineEnd + 1] === '\n' ? 2 : 1);
      continue;
    }
    if (migrationText.startsWith('/*', index)) {
      index += 2;
      let depth = 1;
      while (index < migrationText.length && depth > 0) {
        if (migrationText.startsWith('/*', index)) {
          depth += 1;
          index += 2;
        } else if (migrationText.startsWith('*/', index)) {
          depth -= 1;
          index += 2;
        } else {
          index += 1;
        }
      }
      if (depth > 0) return -1;
      continue;
    }
    break;
  }
  if (migrationText.slice(index, index + 6).toUpperCase() !== 'BEGIN;') return -1;
  return skipSqlWhitespace(migrationText, index + 6);
}

function transactionalBody(migrationText, name) {
  const prefixEnd = transactionPrefixEnd(migrationText);
  const suffix = /\s*COMMIT;\s*$/i.exec(migrationText);
  if (prefixEnd < 0 || !suffix || prefixEnd + suffix[0].length >= migrationText.length) {
    throw new Error(name + ' transaction wrapper is invalid.');
  }
  const body = migrationText.slice(prefixEnd, migrationText.length - suffix[0].length);
  if (/^\s*(?:BEGIN|COMMIT);/im.test(body)) throw new Error(name + ' transaction wrapper is invalid.');
  return body;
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

async function verifyProductionState(client) {
  const result = await client.query(`
    SELECT
      e.oid IS NOT NULL AS exception_table_exists,
      coalesce(e.relrowsecurity, false) AS exception_rls_enabled,
      NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policies p WHERE p.schemaname='public' AND p.tablename='interior_workshop_payment_exceptions') AS exception_has_no_policy,
      NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(coalesce(e.relacl,acldefault('r',e.relowner))) a
        LEFT JOIN pg_catalog.pg_roles r ON r.oid=a.grantee
        WHERE a.grantee=0 OR r.rolname IN ('anon','authenticated','service_role'))
        AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) role_name
          CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) privilege_name
          WHERE coalesce(has_table_privilege(role_name,e.oid,privilege_name),false)) AS exception_table_closed,
      canonical.oid IS NOT NULL AND canonical.prosecdef
        AND coalesce(canonical.proconfig,ARRAY[]::text[]) @> ARRAY['search_path=""']
        AND position('interior_workshop_payment_gate_snapshot' IN canonical.prosrc)>0
        AND has_function_privilege('authenticated',canonical.oid,'EXECUTE')
        AND NOT has_function_privilege('anon',canonical.oid,'EXECUTE')
        AND NOT has_function_privilege('service_role',canonical.oid,'EXECUTE')
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(coalesce(canonical.proacl,acldefault('f',canonical.proowner))) a
          WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS legacy_release_gate_enforced,
      unchecked.oid IS NOT NULL
        AND NOT has_function_privilege('authenticated',unchecked.oid,'EXECUTE')
        AND NOT has_function_privilege('anon',unchecked.oid,'EXECUTE')
        AND NOT has_function_privilege('service_role',unchecked.oid,'EXECUTE') AS unchecked_release_is_private,
      exception_rpc.oid IS NOT NULL AND exception_rpc.prosecdef
        AND has_function_privilege('authenticated',exception_rpc.oid,'EXECUTE')
        AND NOT has_function_privilege('anon',exception_rpc.oid,'EXECUTE') AS exception_release_rpc_scoped,
      invoice_table.oid IS NOT NULL AND coalesce(invoice_table.relrowsecurity,false)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(coalesce(invoice_table.relacl,acldefault('r',invoice_table.relowner))) a
          LEFT JOIN pg_catalog.pg_roles r ON r.oid=a.grantee
          WHERE a.grantee=0 OR r.rolname IN ('anon','authenticated','service_role'))
        AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) role_name
          CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) privilege_name
          WHERE coalesce(has_table_privilege(role_name,invoice_table.oid,privilege_name),false)) AS invoice_table_closed,
      work_table.oid IS NOT NULL AND coalesce(work_table.relrowsecurity,false)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(coalesce(work_table.relacl,acldefault('r',work_table.relowner))) a
          LEFT JOIN pg_catalog.pg_roles r ON r.oid=a.grantee
          WHERE a.grantee=0 OR r.rolname IN ('anon','authenticated','service_role'))
        AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) role_name
          CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) privilege_name
          WHERE coalesce(has_table_privilege(role_name,work_table.oid,privilege_name),false)) AS work_table_closed,
      receivables.oid IS NOT NULL AND receivables.prosecdef
        AND has_function_privilege('authenticated',receivables.oid,'EXECUTE') AS receivables_readable,
      worker.oid IS NOT NULL AND worker.prosecdef
        AND has_function_privilege('service_role',worker.oid,'EXECUTE')
        AND NOT has_function_privilege('authenticated',worker.oid,'EXECUTE')
        AND NOT has_function_privilege('anon',worker.oid,'EXECUTE') AS tt99_worker_service_only,
      position('INTERIOR_INVOICE' IN posting.prosrc)>0
        AND position('INTERIOR_WORK_MEASUREMENT' IN posting.prosrc)>0 AS journal_sources_allowed,
      EXISTS(SELECT 1 FROM cron.job WHERE jobname='interior-tt99-source-worker' AND active) AS tt99_cron_active
    FROM (SELECT to_regclass('public.interior_workshop_payment_exceptions') AS oid) e
    CROSS JOIN (SELECT to_regclass('public.interior_accounting_invoices') AS oid) invoice_table
    CROSS JOIN (SELECT to_regclass('public.interior_contract_work_measurements') AS oid) work_table
    CROSS JOIN (SELECT to_regprocedure('public.manufacturing_release_interior_item(uuid,uuid,uuid,uuid,uuid,text)') AS oid) canonical
    CROSS JOIN (SELECT to_regprocedure('public.manufacturing_release_interior_item_unchecked(uuid,uuid,uuid,uuid,uuid,text)') AS oid) unchecked
    CROSS JOIN (SELECT to_regprocedure('public.manufacturing_release_interior_item_with_payment_exception(uuid,uuid,uuid,uuid,uuid,text,uuid)') AS oid) exception_rpc
    CROSS JOIN (SELECT to_regprocedure('public.interior_read_finance_receivables(uuid)') AS oid) receivables
    CROSS JOIN (SELECT to_regprocedure('public.interior_process_tt99_source_queue(integer)') AS oid) worker
    CROSS JOIN (SELECT to_regprocedure('public.accounting_post_idempotent_journal(uuid,text,text,text,uuid,date,jsonb,uuid)') AS oid) posting
  `);
  const row = result.rows[0];
  if (result.rows.length !== 1 || REQUIRED_PRODUCTION_READBACK_CHECKS.some((key) => row?.[key] !== true)) {
    throw new Error('Production Interior payment/TT99 read-back did not match the reviewed contracts.');
  }
}

async function applyReviewedMigrations(client, migrations) {
  let commitSent = false;
  await client.query('BEGIN');
  try {
    await client.query("SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '60s'");
    const identity = await client.query(`SELECT current_user AS executor, session_user AS session,
      pg_get_userbyid(datdba) AS database_owner,
      has_schema_privilege(current_user,'public','CREATE') AS schema_create,
      has_table_privilege(current_user,'supabase_migrations.schema_migrations','SELECT') AS ledger_read,
      has_table_privilege(current_user,'supabase_migrations.schema_migrations','INSERT') AS ledger_insert
      FROM pg_catalog.pg_database WHERE datname=current_database()`);
    const principal = identity.rows[0];
    if (identity.rows.length !== 1 || principal.executor !== principal.session ||
        principal.executor !== principal.database_owner || !principal.schema_create ||
        !principal.ledger_read || !principal.ledger_insert) {
      throw new Error('Production database executor identity or privileges rejected.');
    }
    await client.query('LOCK TABLE supabase_migrations.schema_migrations IN SHARE ROW EXCLUSIVE MODE');

    for (let index = 0; index < migrations.length; index += 1) {
      const migration = migrations[index];
      const recorded = await client.query(
        'SELECT name,statements FROM supabase_migrations.schema_migrations WHERE version=$1', [migration.version],
      );
      if (recorded.rows.length > 1 || (recorded.rows.length === 1 &&
          (recorded.rows[0].name !== migration.name ||
           normalizeRecordedMigrationStatements(recorded.rows[0].statements) !== normalizeMigrationSql(migration.text)))) {
        throw new Error(migration.name + ' version exists with a different ledger record.');
      }
      if (recorded.rows.length === 1) continue;

      const history = await client.query(
        'SELECT version,statements FROM supabase_migrations.schema_migrations WHERE statements IS NOT NULL AND version<>$1',
        [migration.version],
      );
      if (history.rows.some((row) => normalizeRecordedMigrationStatements(row.statements) === normalizeMigrationSql(migration.text))) {
        throw new Error(migration.name + ' SQL is already recorded under another version.');
      }
      await client.query(transactionalBody(migration.text, migration.name));
      await client.query(
        'INSERT INTO supabase_migrations.schema_migrations (version,name,statements,created_by) VALUES ($1,$2,$3,current_user)',
        [migration.version, migration.name, [migration.text]],
      );
    }

    await verifyProductionState(client);
    for (const migration of migrations) {
      const readback = await client.query(
        'SELECT name,statements FROM supabase_migrations.schema_migrations WHERE version=$1', [migration.version],
      );
      if (readback.rows.length !== 1 || readback.rows[0].name !== migration.name ||
          normalizeRecordedMigrationStatements(readback.rows[0].statements) !== normalizeMigrationSql(migration.text)) {
        throw new Error(migration.name + ' migration ledger transaction read-back failed.');
      }
    }
    commitSent = true;
    await client.query('COMMIT');
  } catch (error) {
    if (commitSent) throw new Error('COMMIT outcome unknown; inspect Production ledger before retry.');
    try { await client.query('ROLLBACK'); } catch { /* Preserve the original failure. */ }
    throw error;
  }
}

async function main() {
  assertRunnerContext();
  executionStage = 'migration-integrity';
  const migrations = MIGRATIONS.map((migration) => {
    const path = join(process.cwd(), 'supabase', 'migrations', migration.version + '_' + migration.name + '.sql');
    const text = readFileSync(path, 'utf8');
    const canonical = text.replace(/\r\n/g, '\n');
    if (createHash('sha256').update(canonical).digest('hex').toUpperCase() !== migration.sha256) {
      throw new Error(migration.name + ' migration content does not match the reviewed SHA-256.');
    }
    return { ...migration, text };
  });

  executionStage = 'target-config';
  const databaseUrl = process.env.PRODUCTION_SUPABASE_DB_URL;
  const client = new (require('pg').Client)(productionClientConfig(databaseUrl));
  try {
    executionStage = 'database-connect';
    await client.connect();
    executionStage = 'database-transaction';
    await applyReviewedMigrations(client, migrations);
  } finally {
    await client.end().catch(() => {});
  }
  executionStage = 'read-back';
  const readClient = new (require('pg').Client)(productionClientConfig(databaseUrl));
  try {
    await readClient.connect();
    await verifyProductionState(readClient);
    for (const migration of migrations) {
      const result = await readClient.query(
        'SELECT name,statements FROM supabase_migrations.schema_migrations WHERE version=$1', [migration.version],
      );
      if (result.rows.length !== 1 || result.rows[0].name !== migration.name ||
          normalizeRecordedMigrationStatements(result.rows[0].statements) !== normalizeMigrationSql(migration.text)) {
        throw new Error(migration.name + ' migration name, version or recorded SQL did not match Git.');
      }
    }
  } finally {
    await readClient.end().catch(() => {});
  }
  console.log('Interior payment-gate and TT99 migrations applied and independently read back.');
}

if (require.main === module) {
  main().catch((error) => {
    const knownMessages = new Set([
      'Production migration can run only from the protected main release workflow.',
      'Invalid GitHub release SHA.',
      'Main changed; refusing Production migration.',
      'Secure Production database configuration is required.',
      'Production database target does not match the approved Supabase project.',
      'Reviewed Supabase root certificate fingerprint mismatch.',
      'Production database executor identity or privileges rejected.',
      'Production Interior payment/TT99 read-back did not match the reviewed contracts.',
      'COMMIT outcome unknown; inspect Production ledger before retry.',
    ]);
    const errorMessage = typeof error?.message === 'string' ? error.message : '';
    const message = knownMessages.has(errorMessage)
      ? errorMessage
      : 'Interior payment/TT99 migration runner failed; inspect Production ledger before retry.';
    console.error(message + ' stage=' + executionStage + ' code=' + safeErrorCode(error));
    process.exitCode = 1;
  });
}

module.exports = { MIGRATIONS, applyReviewedMigrations, verifyProductionState };
