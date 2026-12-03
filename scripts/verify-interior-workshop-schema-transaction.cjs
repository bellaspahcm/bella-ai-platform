'use strict';
// Production-target SQL verification. This command never commits: DDL and the
// operator-approved facility/catalogue operations are always rolled back.
const { Client } = require('pg');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { rootCertificates } = require('node:tls');
const { assertProductionTarget } = require('./apply-platform-health-probe-migration.cjs');

const MIGRATIONS = [
  '20261010010000_create_manufacturing_slice1_foundation.sql',
  '20261202141949_interior_bom_permissions.sql',
  '20261202150828_interior_factory_org_unit_type.sql',
  '20261202152601_interior_manufacturing_bom_scoped_persistence.sql',
  '20261203100000_interior_factory_management.sql',
  '20261203110000_logistics_production_reservations.sql',
  '20261203120000_manufacturing_interior_release_context.sql',
  '20261203120500_logistics_interior_legacy_stock_adapter.sql',
  '20261203121000_manufacturing_interior_atomic_release.sql',
  '20261203121500_logistics_legacy_stock_movements.sql',
  '20261203121600_logistics_interior_setup.sql',
  '20261203122000_manufacturing_interior_order_readback.sql',
  '20261203123000_manufacturing_interior_material_readback.sql',
  '20261203124000_interior_production_invalidation.sql',
];

async function main() {
  const databaseUrl = process.env.PRODUCTION_SUPABASE_DB_URL;
  if (!databaseUrl) throw new Error('PRODUCTION_DATABASE_REQUIRED');
  assertProductionTarget(databaseUrl);
  const url = new URL(databaseUrl);
  url.searchParams.delete('sslmode');
  const client = new Client({ connectionString: url.toString(), connectionTimeoutMillis: 10000,
    ssl: { rejectUnauthorized: true, ca: [...rootCertificates, readFileSync(join(__dirname,'certificates/supabase-root-2021.crt'),'utf8')] } });
  let stage='connect';
  await client.connect();
  const snapshotSql=`SELECT md5(COALESCE(jsonb_agg(jsonb_build_array(id,tenant_id,stock_level,price_per_unit) ORDER BY id)::text,'')) AS hash FROM public.inventory_items`;
  const before=(await client.query(snapshotSql)).rows[0].hash;
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='30s'");
    if ((await client.query("SELECT to_regclass('public.manufacturing_production_orders') IS NOT NULL AS present")).rows[0].present) throw new Error('SCHEMA_ALREADY_PRESENT_USE_READBACK');
    for (const file of MIGRATIONS) {
      stage=file;
      const sql=readFileSync(join(process.cwd(),'supabase/migrations',file),'utf8').replace(/^\s*(?:BEGIN|COMMIT);\s*$/gm,'');
      await client.query(sql);
    }
    stage='anonymous-denial';
    await client.query('SAVEPOINT denied');
    await client.query('SET LOCAL ROLE authenticated');
    let denied=false;
    try { await client.query('SELECT public.interior_list_factories()'); } catch(error) { if(error.code==='42501')denied=true;else throw error; }
    await client.query('ROLLBACK TO SAVEPOINT denied');
    if(!denied)throw new Error('MISSING_ACTOR_NOT_DENIED');
    stage='actor-context';
    const actor=(await client.query(`SELECT u.id,u.tenant_id FROM public.users u JOIN public.tenants t ON t.id=u.tenant_id
      JOIN auth.users a ON a.id=u.id WHERE t.product_key='bella_interior' AND t.status='active' AND u.status='active'
      AND EXISTS(SELECT 1 FROM public.interior_user_roles r WHERE r.user_id=u.id AND r.tenant_id=u.tenant_id AND r.role_key IN ('ADMIN','OWNER') AND r.status='ACTIVE' AND r.scope_type='TENANT') ORDER BY u.id LIMIT 1`)).rows[0];
    if(!actor)throw new Error('NO_EXISTING_TENANT_ADMIN');
    await client.query('SET LOCAL ROLE authenticated');
    await client.query("SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('app.current_user_id',$1,true),set_config('app.current_tenant_id',$2,true)",[actor.id,actor.tenant_id]);
    stage='factory-create-and-read';
    const factory=(await client.query("SELECT public.interior_create_factory('Xưởng chính','FACTORY-MAIN','','','') AS result")).rows[0].result;
    const factories=(await client.query('SELECT public.interior_list_factories() AS result')).rows[0].result;
    if(!factories.factories.some(row=>row.id===factory.id))throw new Error('FACTORY_READBACK_FAILED');
    stage='warehouse-create-and-link';
    const warehouse=(await client.query("SELECT public.logistics_create_interior_warehouse('Kho vật tư','WAREHOUSE-MATERIALS','') AS result")).rows[0].result;
    const stock=(await client.query('SELECT public.logistics_list_interior_legacy_stock() AS result')).rows[0].result;
    if(!stock.items.length)throw new Error('NO_EXISTING_STOCK_ITEMS');
    for(const item of stock.items)await client.query('SELECT public.logistics_link_interior_inventory_item($1,$2)',[item.id,warehouse.id]);
    const linked=(await client.query('SELECT public.logistics_list_interior_legacy_stock() AS result')).rows[0].result;
    if(linked.items.some(row=>row.warehouseId!==warehouse.id))throw new Error('STOCK_LINK_READBACK_FAILED');
    await client.query('RESET ROLE');
    if((await client.query(snapshotSql)).rows[0].hash!==before)throw new Error('STOCK_WAS_MODIFIED');
    console.log(`SQL transaction verified: ${MIGRATIONS.length} migrations; existing actor context; factory/warehouse CRUD and ${linked.items.length} source links; stock unchanged. Rolling back.`);
  } catch(error) {
    console.error(`Verification failed: stage=${stage} code=${/^[A-Z0-9_]+$/.test(error.code||'')?error.code:'CHECK_FAILED'}`);
    throw new Error('INTERIOR_WORKSHOP_SQL_VERIFICATION_FAILED');
  } finally {
    await client.query('ROLLBACK').catch(()=>{});
    if((await client.query(snapshotSql)).rows[0].hash!==before)throw new Error('STOCK_CHANGED_OUTSIDE_VERIFICATION');
    await client.end();
  }
}
if(require.main===module)main().catch(()=>{process.exitCode=1;});
module.exports={main,MIGRATIONS};
