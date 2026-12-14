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
const UNIT_ALIGNMENT_MIGRATION = Object.freeze({
  version: '20261213030000',
  name: 'interior_workshop_release_unit_alignment',
  file: '20261213030000_interior_workshop_release_unit_alignment.sql',
  sha256: 'CA425286EE1DCB68780819F2C5EA50AC2B474684CCFB3628363313D9514E5F02',
});
const BOQ_ONE_TIME_SEAL_MIGRATION = Object.freeze({
  version: '20261213040000',
  name: 'interior_boq_one_time_snapshot_seal',
  file: '20261213040000_interior_boq_one_time_snapshot_seal.sql',
  sha256: 'CE7D97FC1C528A3DA3C6C4BA67A365AB58EC13B545773F5CCBCF79C0220BACD3',
});
const BOQ_RESTORE_APPROVED_SEAL_MIGRATION = Object.freeze({
  version: '20261213050000',
  name: 'interior_restore_approved_boq_snapshot_seal',
  file: '20261213050000_interior_restore_approved_boq_snapshot_seal.sql',
  sha256: '2D236F9A4488B5F4B282DC5999B33E98A79DC792698ABA14C586999B8501D4C2',
});
const FIX_SEALED_SNAPSHOT_CHECK_MIGRATION = Object.freeze({
  version: '20261213060000',
  name: 'interior_fix_sealed_snapshot_check',
  file: '20261213060000_interior_fix_sealed_snapshot_check.sql',
  sha256: '1BBE54A60E9FBD6BCCCF742A0F85A47F72D2742EF72C2250492D349099475051',
});
const PRODUCTION_PROJECT_READBACK_MIGRATION = Object.freeze({
  version: '20261214090000',
  name: 'interior_production_project_readback',
  file: '20261214090000_interior_production_project_readback.sql',
  sha256: 'C2F6F07A9D537C68B03EDE361D644ED3DCBB340B8A41AC3D17130CD7A24B1965',
});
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

async function verifyUnitAlignmentMigration(client) {
  const result = await client.query(`SELECT count(*)::integer AS function_count,
      coalesce(bool_and(p.oid IS NOT NULL AND p.proconfig @> ARRAY['search_path=""']
        AND pg_get_userbyid(p.proowner)=d.owner_name AND p.prosecdef
        AND p.prorettype='jsonb'::regtype
        AND has_function_privilege('authenticated',p.oid,'EXECUTE')
        AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
        AND NOT has_function_privilege('service_role',p.oid,'EXECUTE')
        AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
          WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
        AND position('interior_source_uom' IN pg_get_functiondef(p.oid))>0),false) AS function_secure
    FROM pg_proc p
    CROSS JOIN LATERAL (SELECT pg_get_userbyid(datdba) AS owner_name FROM pg_database WHERE datname=current_database()) d
    WHERE p.oid=to_regprocedure('public.manufacturing_resolve_interior_release(uuid,uuid,uuid,uuid,uuid)')`);
  if (result.rows.length !== 1 || result.rows[0].function_count !== 1 || !result.rows[0].function_secure) {
    throw new Error('UNIT_ALIGNMENT_RPC_READBACK_FAILED');
  }
}

async function verifyBoqOneTimeSealMigration(client) {
  const result = await client.query(`WITH expected(signature,is_definer) AS (VALUES
      ('public.trg_guard_interior_boq_immutability()',false),
      ('public.interior_guard_boq_approval()',true)
    )
    SELECT count(*)::integer AS function_count,
      coalesce(bool_and(p.oid IS NOT NULL AND p.proconfig @> ARRAY['search_path=""']
        AND pg_get_userbyid(p.proowner)=d.owner_name
        AND p.prosecdef=e.is_definer AND p.prorettype='trigger'::regtype
        AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
        AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
        AND NOT has_function_privilege('service_role',p.oid,'EXECUTE')
        AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
          WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
        AND position('snapshot_sealed_at' IN pg_get_functiondef(p.oid))>0),false) AS functions_secure
    FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.signature)
    CROSS JOIN LATERAL (SELECT pg_get_userbyid(datdba) AS owner_name FROM pg_database WHERE datname=current_database()) d`);
  if (result.rows.length !== 1 || result.rows[0].function_count !== 2 || !result.rows[0].functions_secure) {
    throw new Error('BOQ_ONE_TIME_SEAL_READBACK_FAILED');
  }
}
async function verifyBoqRestoreApprovedSealMigration(client) {
  const result = await client.query(`WITH expected(signature,is_definer) AS (VALUES
      ('public.trg_guard_interior_boq_immutability()',false),
      ('public.interior_guard_boq_approval()',true)
    )
    SELECT count(*)::integer AS function_count,
      coalesce(bool_and(p.oid IS NOT NULL AND p.proconfig @> ARRAY['search_path=""']
        AND pg_get_userbyid(p.proowner)=d.owner_name
        AND p.prosecdef=e.is_definer AND p.prorettype='trigger'::regtype
        AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
        AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
        AND NOT has_function_privilege('service_role',p.oid,'EXECUTE')
        AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
          WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
        AND position('snapshot_sealed_at' IN pg_get_functiondef(p.oid))>0
        AND position('IN (''approved'', ''locked_for_contract'')' IN pg_get_functiondef(p.oid))>0),false) AS functions_secure
    FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.signature)
    CROSS JOIN LATERAL (SELECT pg_get_userbyid(datdba) AS owner_name FROM pg_database WHERE datname=current_database()) d`);
  if (result.rows.length !== 1 || result.rows[0].function_count !== 2 || !result.rows[0].functions_secure) {
    throw new Error('BOQ_RESTORE_APPROVED_SEAL_READBACK_FAILED');
  }
}

async function verifyFixSealedSnapshotCheckMigration(client) {
  const result = await client.query(`SELECT count(*)::integer AS function_count,
      coalesce(bool_and(p.oid IS NOT NULL AND p.proconfig @> ARRAY['search_path=""']
        AND pg_get_userbyid(p.proowner)=d.owner_name AND p.prosecdef
        AND p.prorettype='jsonb'::regtype
        AND has_function_privilege('authenticated',p.oid,'EXECUTE')
        AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
        AND NOT has_function_privilege('service_role',p.oid,'EXECUTE')
        AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
          WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
        AND position('interior_source_uom' IN pg_get_functiondef(p.oid))>0
        AND position('b.snapshot_sealed_at IS NULL' IN pg_get_functiondef(p.oid))>0),false) AS function_secure
    FROM pg_proc p
    CROSS JOIN LATERAL (SELECT pg_get_userbyid(datdba) AS owner_name FROM pg_database WHERE datname=current_database()) d
    WHERE p.oid=to_regprocedure('public.manufacturing_resolve_interior_release(uuid,uuid,uuid,uuid,uuid)')`);
  if (result.rows.length !== 1 || result.rows[0].function_count !== 1 || !result.rows[0].function_secure) {
    throw new Error('FIX_SEALED_SNAPSHOT_CHECK_READBACK_FAILED');
  }
}
async function verifyProductionProjectReadbackMigration(client) {
  const result = await client.query(`SELECT count(*)::integer AS function_count,
      coalesce(bool_and(p.oid IS NOT NULL AND p.proconfig @> ARRAY['search_path=""']
        AND pg_get_userbyid(p.proowner)=d.owner_name AND p.prosecdef
        AND p.prorettype='jsonb'::regtype
        AND has_function_privilege('authenticated',p.oid,'EXECUTE')
        AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
        AND NOT has_function_privilege('service_role',p.oid,'EXECUTE')
        AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
          WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
        AND position('interior:production:read' IN pg_get_functiondef(p.oid))>0
        AND position('interior_actor_tenant' IN pg_get_functiondef(p.oid))>0),false) AS function_secure
    FROM pg_proc p
    CROSS JOIN LATERAL (SELECT pg_get_userbyid(datdba) AS owner_name FROM pg_database WHERE datname=current_database()) d
    WHERE p.oid=to_regprocedure('public.interior_list_production_projects()')`);
  if (result.rows.length !== 1 || result.rows[0].function_count !== 1 || !result.rows[0].function_secure) {
    throw new Error('PRODUCTION_PROJECT_READBACK_SECURITY_FAILED');
  }
}
async function main() {
  assertRunnerContext();
  const identitySource = loadReviewedMigration(IDENTITY_MIGRATION);
  const unitAlignmentSource = loadReviewedMigration(UNIT_ALIGNMENT_MIGRATION);
  const boqOneTimeSealSource = loadReviewedMigration(BOQ_ONE_TIME_SEAL_MIGRATION);
  const boqRestoreApprovedSealSource = loadReviewedMigration(BOQ_RESTORE_APPROVED_SEAL_MIGRATION);
  const fixSealedSnapshotCheckSource = loadReviewedMigration(FIX_SEALED_SNAPSHOT_CHECK_MIGRATION);
  const productionProjectReadbackSource = loadReviewedMigration(PRODUCTION_PROJECT_READBACK_MIGRATION);
  const databaseUrl = process.env.PRODUCTION_SUPABASE_DB_URL;
  const config = productionClientConfig(databaseUrl);
  const { Client } = require('pg');
  const client = new Client(config);
  await client.connect();
  try {
    await applyGroup(client, [IDENTITY_MIGRATION], new Map([[IDENTITY_MIGRATION.version, identitySource]]), verifyIdentityMigration);
    await applyGroup(client, [UNIT_ALIGNMENT_MIGRATION], new Map([[UNIT_ALIGNMENT_MIGRATION.version, unitAlignmentSource]]), verifyUnitAlignmentMigration);
    await applyGroup(client, [BOQ_ONE_TIME_SEAL_MIGRATION], new Map([[BOQ_ONE_TIME_SEAL_MIGRATION.version, boqOneTimeSealSource]]), verifyBoqOneTimeSealMigration);
    await applyGroup(client, [BOQ_RESTORE_APPROVED_SEAL_MIGRATION], new Map([[BOQ_RESTORE_APPROVED_SEAL_MIGRATION.version, boqRestoreApprovedSealSource]]), verifyBoqRestoreApprovedSealMigration);
    await applyGroup(client, [FIX_SEALED_SNAPSHOT_CHECK_MIGRATION], new Map([[FIX_SEALED_SNAPSHOT_CHECK_MIGRATION.version, fixSealedSnapshotCheckSource]]), verifyFixSealedSnapshotCheckMigration);
    await applyGroup(client, [PRODUCTION_PROJECT_READBACK_MIGRATION], new Map([[PRODUCTION_PROJECT_READBACK_MIGRATION.version, productionProjectReadbackSource]]), verifyProductionProjectReadbackMigration);
  } finally {
    await client.end().catch(() => {});
  }
  console.log('Interior workshop release identity migration applied and read back.');
}

if (require.main === module) {
  main().catch((error) => {
    const safe = typeof error?.message === 'string' && /^[A-Z0-9_:.-]{1,80}$/.test(error.message)
      ? error.message : 'INTERIOR_RELEASE_MIGRATION_FAILED';
    console.error(`Interior workshop migration refused or failed: ${safe}`);
    process.exitCode = 1;
  });
}

module.exports = { IDENTITY_MIGRATION, UNIT_ALIGNMENT_MIGRATION, BOQ_ONE_TIME_SEAL_MIGRATION, BOQ_RESTORE_APPROVED_SEAL_MIGRATION, FIX_SEALED_SNAPSHOT_CHECK_MIGRATION, PRODUCTION_PROJECT_READBACK_MIGRATION, loadReviewedMigration, transactionBody, main };
