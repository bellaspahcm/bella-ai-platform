'use strict';

const { execFileSync } = require('node:child_process');
const { createHash, X509Certificate } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { rootCertificates } = require('node:tls');
const { normalizeMigrationSql, normalizeRecordedMigrationStatements } = require('./apply-e2e-pr-migrations.cjs');
const { assertProductionTarget } = require('./apply-platform-health-probe-migration.cjs');

const ROOT_CA_PATH = join(__dirname, 'certificates', 'supabase-root-2021.crt');
const ROOT_CA_FINGERPRINT = '807025ad50d4ed219d2c9c7d299c004f824eb00cf7f65afef607d07b72e6cafa';
const IDENTITY_MIGRATION = Object.freeze({
  version: '20261212160000',
  name: 'interior_manufacturing_boq_finished_good_identity',
  file: '20261212160000_interior_manufacturing_boq_finished_good_identity.sql',
  sha256: 'B00B502999797B419BFD10B384F6F1E42DFE8A9BFF5FD9309ABAB90432806A04',
});
// These two migrations are one approved change unit and must commit together.
const PAYMENT_GATE_MIGRATIONS = Object.freeze([
  Object.freeze({
    version: '20261212170000',
    name: 'interior_contract_payment_readback',
    file: '20261212170000_interior_contract_payment_readback.sql',
    sha256: 'E65B530D136E4864BAA3AD3D8B1C2FA5307391D2DCFB05E14714B0147596F977',
  }),
  Object.freeze({
    version: '20261212180000',
    name: 'interior_workshop_payment_gate_exceptions',
    file: '20261212180000_interior_workshop_payment_gate_exceptions.sql',
    sha256: '79A7A24B19397F295439316F99DD0ED4DEE92CEA4F6FF980E5F94075D7D7DE7E',
  }),
]);

function loadReviewedMigration(migration) {
  const bytes = readFileSync(join(process.cwd(), 'supabase', 'migrations', migration.file));
  const actual = createHash('sha256').update(bytes).digest('hex').toUpperCase();
  if (actual !== migration.sha256) throw new Error(`MIGRATION_HASH_MISMATCH:${migration.version}`);
  return bytes.toString('utf8');
}

function assertRunnerContext() {
  if (process.platform !== 'linux' || process.env.GITHUB_ACTIONS !== 'true'
    || process.env.GITHUB_REF !== 'refs/heads/main') {
    throw new Error('PROTECTED_MAIN_WORKFLOW_REQUIRED');
  }
  const releaseSha = process.env.GITHUB_SHA || '';
  if (!/^[a-f0-9]{40}$/.test(releaseSha)) throw new Error('RELEASE_SHA_INVALID');
  const checkoutSha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const remoteMainSha = execFileSync('git', ['ls-remote', 'origin', 'refs/heads/main'], { encoding: 'utf8' })
    .trim().split(/\s+/)[0];
  if (releaseSha !== checkoutSha || releaseSha !== remoteMainSha) throw new Error('MAIN_SHA_CHANGED');
}

function productionClientConfig(databaseUrl) {
  if (!databaseUrl || process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw new Error('PRODUCTION_DB_CONFIG_REQUIRED');
  assertProductionTarget(databaseUrl);
  const target = new URL(databaseUrl);
  target.searchParams.delete('sslmode');
  const rootCa = readFileSync(ROOT_CA_PATH, 'utf8');
  if (new X509Certificate(rootCa).fingerprint256.replaceAll(':', '').toLowerCase() !== ROOT_CA_FINGERPRINT) {
    throw new Error('SUPABASE_ROOT_CA_MISMATCH');
  }
  return {
    host: target.hostname,
    port: Number(target.port || 5432),
    database: decodeURIComponent(target.pathname.slice(1)),
    user: decodeURIComponent(target.username),
    password: decodeURIComponent(target.password),
    ssl: { ca: [...rootCertificates, rootCa], rejectUnauthorized: true, servername: target.hostname },
    connectionTimeoutMillis: 10000,
  };
}

function transactionBody(source) {
  return source.replace(/(^|\n)BEGIN;\s*/i, '$1').replace(/\s*COMMIT;\s*$/i, '');
}

async function assertDatabaseOwner(client) {
  const result = await client.query(`SELECT current_user AS executor, session_user AS session,
      pg_get_userbyid(datdba) AS database_owner,
      has_schema_privilege(current_user,'public','CREATE') AS schema_create,
      has_table_privilege(current_user,'supabase_migrations.schema_migrations','SELECT') AS ledger_read,
      has_table_privilege(current_user,'supabase_migrations.schema_migrations','INSERT') AS ledger_insert
    FROM pg_database WHERE datname=current_database()`);
  const row = result.rows[0];
  if (result.rows.length !== 1 || row.executor !== row.session || row.executor !== row.database_owner
    || !row.schema_create || !row.ledger_read || !row.ledger_insert) {
    throw new Error('PRODUCTION_DATABASE_OWNER_REQUIRED');
  }
}

async function checkLedgerRows(client, migrations, sources) {
  const result = await client.query(
    'SELECT version,name,statements FROM supabase_migrations.schema_migrations WHERE version = ANY($1::text[])',
    [migrations.map((migration) => migration.version)],
  );
  for (const migration of migrations) {
    const rows = result.rows.filter((row) => row.version === migration.version);
    const source = sources.get(migration.version);
    if (rows.length !== 1 || rows[0].name !== migration.name
      || normalizeRecordedMigrationStatements(rows[0].statements) !== normalizeMigrationSql(source)) {
      throw new Error(`MIGRATION_LEDGER_READBACK_MISMATCH:${migration.version}`);
    }
  }
}

async function applyGroup(client, migrations, sources, verify) {
  await client.query('BEGIN');
  let commitSent = false;
  try {
    await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='60s'");
    await assertDatabaseOwner(client);
    await client.query('LOCK TABLE supabase_migrations.schema_migrations IN SHARE ROW EXCLUSIVE MODE');
    const current = await client.query(
      'SELECT version,name,statements FROM supabase_migrations.schema_migrations WHERE version = ANY($1::text[])',
      [migrations.map((migration) => migration.version)],
    );
    if (current.rows.length !== 0 && current.rows.length !== migrations.length) {
      throw new Error('PARTIAL_APPROVED_MIGRATION_GROUP');
    }
    if (current.rows.length === migrations.length) {
      await checkLedgerRows(client, migrations, sources);
    } else {
      const history = await client.query(
        'SELECT version,statements FROM supabase_migrations.schema_migrations WHERE statements IS NOT NULL',
      );
      for (const migration of migrations) {
        const source = sources.get(migration.version);
        const duplicate = history.rows.some((row) =>
          normalizeRecordedMigrationStatements(row.statements) === normalizeMigrationSql(source));
        if (duplicate) throw new Error(`MIGRATION_SQL_RECORDED_UNDER_OTHER_VERSION:${migration.version}`);
        await client.query(transactionBody(source));
        await client.query(
          'INSERT INTO supabase_migrations.schema_migrations(version,name,statements,created_by) VALUES($1,$2,$3,current_user)',
          [migration.version, migration.name, [source]],
        );
      }
      await checkLedgerRows(client, migrations, sources);
    }
    await verify(client);
    commitSent = true;
    await client.query('COMMIT');
  } catch (error) {
    if (commitSent) throw new Error('MIGRATION_COMMIT_OUTCOME_UNKNOWN');
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
  await checkLedgerRows(client, migrations, sources);
  await verify(client);
}

async function verifyIdentityMigration(client) {
  const result = await client.query(`WITH expected(signature,is_trigger) AS (VALUES
      ('public.interior_bom_finished_good_matches_source(uuid,uuid,uuid,uuid)',false),
      ('public.interior_guard_bom_finished_good_identity()',true),
      ('public.interior_guard_manufacturing_release_identity()',true)
    )
    SELECT count(*)::integer AS function_count,
      coalesce(bool_and(p.oid IS NOT NULL AND p.proconfig @> ARRAY['search_path=""']
        AND pg_get_userbyid(p.proowner)=d.owner_name
        AND (e.is_trigger OR p.prosecdef)
        AND (NOT e.is_trigger OR p.prorettype='trigger'::regtype)
        AND (e.is_trigger OR p.prorettype='boolean'::regtype)
        AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
        AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
        AND NOT has_function_privilege('service_role',p.oid,'EXECUTE')
        AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
          WHERE a.grantee=0 AND a.privilege_type='EXECUTE')),false) AS functions_secure
    FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.signature)
    CROSS JOIN LATERAL (SELECT pg_get_userbyid(datdba) AS owner_name FROM pg_database WHERE datname=current_database()) d`);
  if (result.rows.length !== 1 || result.rows[0].function_count !== 3 || !result.rows[0].functions_secure) {
    throw new Error('IDENTITY_RPC_SECURITY_READBACK_FAILED');
  }
  const triggers = await client.query(`SELECT count(*)::integer AS trigger_count,
      coalesce(bool_and(t.tgenabled='O'
        AND position('BEFORE INSERT' IN pg_get_triggerdef(t.oid))>0),false) AS all_enabled
    FROM pg_trigger t JOIN pg_class r ON r.oid=t.tgrelid
    WHERE NOT t.tgisinternal AND ((r.oid='public.interior_manufacturing_bom_links'::regclass
      AND t.tgname='trg_interior_bom_finished_good_identity')
      OR (r.oid='public.manufacturing_interior_releases'::regclass
      AND t.tgname='trg_manufacturing_interior_release_identity'))`);
  if (triggers.rows.length !== 1 || triggers.rows[0].trigger_count !== 2 || !triggers.rows[0].all_enabled) {
    throw new Error('IDENTITY_TRIGGER_READBACK_FAILED');
  }
}

async function verifyPaymentGateMigrations(client) {
  const table = await client.query(`SELECT c.oid IS NOT NULL AS exists,
      coalesce(c.relrowsecurity,false) AS rls,
      pg_get_userbyid(c.relowner)=d.owner_name AS owner_matches,
      NOT has_table_privilege('anon',c.oid,'SELECT')
        AND NOT has_table_privilege('authenticated',c.oid,'SELECT')
        AND NOT has_table_privilege('service_role',c.oid,'SELECT') AS client_table_closed,
      NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
        WHERE a.grantee=0 AND a.privilege_type IN('SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER')) AS public_table_closed
    FROM (SELECT to_regclass('public.interior_workshop_payment_exceptions') AS oid) expected
    LEFT JOIN pg_class c ON c.oid=expected.oid
    CROSS JOIN LATERAL (SELECT pg_get_userbyid(datdba) AS owner_name FROM pg_database WHERE datname=current_database()) d`);
  const tableRow = table.rows[0];
  if (table.rows.length !== 1 || !tableRow.exists || !tableRow.rls || !tableRow.owner_matches
    || !tableRow.client_table_closed || !tableRow.public_table_closed) {
    throw new Error('PAYMENT_EXCEPTION_TABLE_SECURITY_READBACK_FAILED');
  }

  const expectedFunctions = [
    ['public.interior_read_contract_project(uuid)', true],
    ['public.interior_workshop_payment_gate_snapshot(uuid,uuid,uuid,uuid,uuid)', false],
    ['public.interior_read_workshop_payment_gate(uuid,uuid,uuid,uuid,uuid)', true],
    ['public.interior_request_workshop_payment_exception(uuid,uuid,uuid,uuid,uuid,text)', true],
    ['public.interior_decide_workshop_payment_exception(uuid,text,text)', true],
    ['public.manufacturing_release_interior_item_with_payment_exception(uuid,uuid,uuid,uuid,uuid,text,uuid)', true],
    ['public.manufacturing_release_interior_item(uuid,uuid,uuid,uuid,uuid,text)', true],
    ['public.manufacturing_release_interior_item_unchecked(uuid,uuid,uuid,uuid,uuid,text)', false],
  ];
  const functionValues = expectedFunctions.map((entry) => `('${entry[0]}',${entry[1]})`).join(',');
  const functions = await client.query(`WITH expected(signature,client_execute) AS (VALUES ${functionValues})
    SELECT count(*)::integer AS function_count,
      coalesce(bool_and(p.oid IS NOT NULL AND p.prosecdef
        AND p.proconfig @> ARRAY['search_path=""']
        AND pg_get_userbyid(p.proowner)=d.owner_name
        AND has_function_privilege('authenticated',p.oid,'EXECUTE')=e.client_execute
        AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
        AND NOT has_function_privilege('service_role',p.oid,'EXECUTE')
        AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
          WHERE a.grantee=0 AND a.privilege_type='EXECUTE')),false) AS all_secure
    FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.signature)
    CROSS JOIN LATERAL (SELECT pg_get_userbyid(datdba) AS owner_name FROM pg_database WHERE datname=current_database()) d`);
  if (functions.rows.length !== 1 || functions.rows[0].function_count !== expectedFunctions.length
    || !functions.rows[0].all_secure) throw new Error('PAYMENT_GATE_RPC_SECURITY_READBACK_FAILED');
}

async function main() {
  assertRunnerContext();
  const identitySource = loadReviewedMigration(IDENTITY_MIGRATION);
  const paymentSources = new Map(PAYMENT_GATE_MIGRATIONS.map((migration) => [migration.version, loadReviewedMigration(migration)]));
  const databaseUrl = process.env.PRODUCTION_SUPABASE_DB_URL;
  const config = productionClientConfig(databaseUrl);
  const { Client } = require('pg');
  const client = new Client(config);
  await client.connect();
  try {
    await applyGroup(client, [IDENTITY_MIGRATION], new Map([[IDENTITY_MIGRATION.version, identitySource]]), verifyIdentityMigration);
    await applyGroup(client, PAYMENT_GATE_MIGRATIONS, paymentSources, verifyPaymentGateMigrations);
  } finally {
    await client.end().catch(() => {});
  }
  console.log('Interior workshop release migrations: reviewed identity migration and atomic payment-gate pair verified.');
}

if (require.main === module) {
  main().catch((error) => {
    const safe = typeof error?.message === 'string' && /^[A-Z0-9_:.-]{1,80}$/.test(error.message)
      ? error.message : 'INTERIOR_RELEASE_MIGRATION_FAILED';
    console.error(`Interior workshop migration refused or failed: ${safe}`);
    process.exitCode = 1;
  });
}

module.exports = { IDENTITY_MIGRATION, PAYMENT_GATE_MIGRATIONS, loadReviewedMigration, transactionBody, main };
