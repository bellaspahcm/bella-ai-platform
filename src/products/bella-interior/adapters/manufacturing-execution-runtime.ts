import { randomUUID } from 'node:crypto';
import { Client, type QueryResult, type QueryResultRow } from 'pg';
import { PostgresManufacturingRepository, type ManufacturingSqlClient } from '@/platform/manufacturing/postgres.repository';
import { ManufacturingSlice1Service } from '@/platform/manufacturing/manufacturing-slice1.service';
import { LogisticsEvidenceBindingAdapter, LogisticsFinishedGoodsReceiptAdapter, LogisticsProductionConsumptionIssueAdapter,
  type ManufacturingAuthorizationPort } from '@/platform/manufacturing/ports';
import type { ManufacturingActor } from '@/platform/manufacturing/domain/types';
import { ManufacturingAuthorizationError } from '@/platform/manufacturing/domain/errors';
import { createWarehousePostgresStockOutPorts } from '@/platform/logistics/warehouse/postgres-stock-out-ports';
import { createWarehousePostgresStockInPorts } from '@/platform/logistics/warehouse/postgres-stock-in-ports';
import { WarehouseStockOutCanonicalFacade } from '@/platform/logistics/warehouse/stock-out-canonical.facade';
import { WarehouseStockInCanonicalFacade } from '@/platform/logistics/warehouse/stock-in-canonical.facade';
import { getManufacturingDatabaseUrl } from '@/platform/manufacturing/operational-runtime';
import type { InventoryBalance } from '@/platform/logistics/contracts/inventory.contract';

interface Scope { userId:string; tenantId:string; projectId:string; orderId:string }

/** Backend-only SQL role. Every transaction carries the verified actor and exact Interior scope. */
export class InteriorManufacturingSqlClient implements ManufacturingSqlClient {
  private transactionOpen=false;
  constructor(private readonly connection:Client,private readonly scope:Scope,private readonly lockOrder=true) {}
  async query<Row extends QueryResultRow=QueryResultRow>(sql:string,values?:readonly unknown[]):Promise<QueryResult<Row>> {
    if(sql.trim().toUpperCase()==='BEGIN') {
      if(this.transactionOpen)throw new Error('INTERIOR_MANUFACTURING_NESTED_TRANSACTION');
      await this.connection.query('BEGIN');
      try {
        await this.connection.query('SET LOCAL ROLE bella_interior_manufacturing_runtime');
        await this.connection.query('SET LOCAL row_security=on');
        await this.connection.query(`SELECT set_config('request.jwt.claims',$1,true),
          set_config('app.interior_project_id',$2,true),set_config('app.interior_order_id',$3,true),
          set_config('app.tenant_id',$4,true)`,
        [JSON.stringify({sub:this.scope.userId,role:'authenticated'}),this.scope.projectId,this.scope.orderId,this.scope.tenantId]);
        if(this.lockOrder) {
          const scoped=await this.connection.query('SELECT id FROM public.manufacturing_production_orders WHERE tenant_id=$1::UUID AND id=$2::UUID FOR UPDATE',[this.scope.tenantId,this.scope.orderId]);
          if(scoped.rows.length!==1)throw new Error('INTERIOR_MANUFACTURING_ORDER_SCOPE_DENIED');
        }
        this.transactionOpen=true;
      } catch(error) { await this.connection.query('ROLLBACK');throw error; }
      return {command:'BEGIN',rowCount:null,oid:0,rows:[],fields:[]};
    }
    if(!this.transactionOpen) {
      if(!sql.trim().toUpperCase().startsWith('SELECT'))throw new Error('INTERIOR_MANUFACTURING_TRANSACTION_REQUIRED');
      await this.query('BEGIN');
      try {const result=await this.query<Row>(sql,values);await this.query('COMMIT');return result;}
      catch(error){await this.query('ROLLBACK').catch(()=>undefined);throw error;}
    }
    const command=sql.trim().toUpperCase();
    try {return await this.connection.query<Row>(sql,values?[...values]:undefined);}
    finally {if(command==='COMMIT'||command==='ROLLBACK')this.transactionOpen=false;}
  }
}

export async function createInteriorManufacturingRuntime(scope:Scope,factoryId:string,stockMutation=false) {
  const databaseUrl=process.env.BELLA_INTERIOR_MANUFACTURING_DATABASE_URL||getManufacturingDatabaseUrl();
  if(!databaseUrl)throw new Error('INTERIOR_MANUFACTURING_DATABASE_NOT_CONFIGURED');
  const database=new URL(databaseUrl);
  const api=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL||process.env.SUPABASE_URL||'');
  const ref=api.hostname.split('.')[0];
  if(!['postgres:','postgresql:'].includes(database.protocol)
    ||!(database.hostname===`db.${ref}.supabase.co`
      ||(database.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(database.username).endsWith(`.${ref}`)))) {
    throw new Error('INTERIOR_MANUFACTURING_DATABASE_TARGET_MISMATCH');
  }
  const ca=(process.env.BELLA_INTERIOR_MANUFACTURING_DB_CA||process.env.SUPABASE_DB_SSL_CA)?.replace(/\\n/g,'\n');
  for(const key of ['ssl','sslmode','sslrootcert','sslcert','sslkey','sslnegotiation'])database.searchParams.delete(key);
  const sqlConnection=new Client({connectionString:database.toString(),ssl:{rejectUnauthorized:true,...(ca?{ca}:{})},connectionTimeoutMillis:10000});
  const stockConnection=new Client({connectionString:database.toString(),ssl:{rejectUnauthorized:true,...(ca?{ca}:{})},connectionTimeoutMillis:10000});
  try {await sqlConnection.connect();await stockConnection.connect();}
  catch(error) {await Promise.allSettled([sqlConnection.end(),stockConnection.end()]);throw error;}
  const db=new InteriorManufacturingSqlClient(sqlConnection,scope);
  const stockDb=new InteriorManufacturingSqlClient(stockConnection,scope,stockMutation);
  const repository=new PostgresManufacturingRepository(db);
  const actor:ManufacturingActor={tenantId:scope.tenantId,userId:scope.userId,factoryOrgUnitId:factoryId,roles:[]};
  const authorization:ManufacturingAuthorizationPort={async ensureAllowed(params) {
    if(params.actor.userId!==scope.userId||params.tenantId!==scope.tenantId||params.factoryOrgUnitId!==factoryId)throw new ManufacturingAuthorizationError();
    const approval=params.permission.includes(':approve')||params.permission==='manufacturing:production_order:complete';
    const {rows}=await db.query<{allowed:boolean}>(`SELECT public.interior_manufacturing_runtime_factory_allowed($1::UUID,$2::UUID)
      AND public.interior_has_permission($3,$1::UUID,$4::UUID,NULL) AS allowed`,
    [scope.tenantId,factoryId,params.permission==='manufacturing:quality_disposition:record'?'interior:qc:approve':approval?'interior:production_order:release':'interior:production:update',scope.projectId]);
    if(rows[0]?.allowed!==true)throw new ManufacturingAuthorizationError();
  }};
  const out=createWarehousePostgresStockOutPorts(stockDb,{idFactory:randomUUID,requireProductionReservation:true});
  const input=createWarehousePostgresStockInPorts(stockDb,{idFactory:randomUUID});
  const originalBalance=out.balance;
  async function legacyBalance(params:{tenant_id:string;item_id:string;location_id:string}) {
    const {rows}=await stockDb.query<{balance:{legacyItemId:string;unit:string;onHand:number;allocated:number;available:number}|null}>(
      'SELECT public.logistics_read_interior_production_stock_balance($1::UUID,$2::UUID,$3::UUID) AS balance',
      [params.tenant_id,params.item_id,params.location_id]);
    return rows[0]?.balance??null;
  }
  function toBalance(params:{tenant_id:string;item_id:string;location_id:string},value:{onHand:number;allocated:number;available:number}):InventoryBalance {
    return {...params,on_hand:value.onHand,allocated:value.allocated,available:value.available,updated_at:new Date()};
  }
  out.balance={
    async getSourceBalance(params){const balance=await legacyBalance(params);return balance?toBalance(params,balance):originalBalance.getSourceBalance(params);},
    async applyStockOut(mutation){
      const balance=await legacyBalance(mutation);
      if(!balance)return originalBalance.applyStockOut(mutation);
      if(mutation.reason!=='production_consumption'||mutation.metadata.production_order_id!==scope.orderId
        ||mutation.metadata.lot_number||mutation.metadata.serial_numbers)throw new Error('INTERIOR_LEGACY_ISSUE_SCOPE_INVALID');
      await stockDb.query('SELECT public.logistics_change_interior_legacy_stock($1::UUID,$2::NUMERIC,NULL,$3,$4,$5::UUID)',
        [balance.legacyItemId,-mutation.quantity,'Manufacturing material issue',`canonical-issue:${mutation.reference_id}:${mutation.item_id}`,scope.orderId]);
      const after=await legacyBalance(mutation);if(!after)throw new Error('INTERIOR_LEGACY_BALANCE_UNCONFIRMED');return toBalance(mutation,after);
    },
  };
  const originalReadBack=out.readBack;
  out.readBack={async getStockOutEvidence(params){
    const evidence=await originalReadBack.getStockOutEvidence(params);const balance=await legacyBalance(params);
    if(!balance)return evidence;
    return {...evidence,balance:toBalance(params,balance),ledgerEntry:{...evidence.ledgerEntry,balance_after:balance.onHand}};
  }};
  // Untracked legacy source stock has no supplier lot. Give the custody record an
  // internal movement identity; this must never be presented as a supplier batch.
  const originalTraceability=out.traceability;
  out.traceability={recordEvent:event=>originalTraceability.recordEvent({
    ...event,lot_number:event.lot_number??(!event.serial_numbers?.length?`INTERNAL-ISSUE-${event.transaction_id}`:undefined),
    metadata:{...event.metadata,source_lot_verified:!!event.lot_number},
  })};
  const service=new ManufacturingSlice1Service(repository,authorization,{
    async getAvailable(params) {return (await out.balance.getSourceBalance({tenant_id:params.tenantId,item_id:params.itemId,location_id:params.locationId})).available;},
  },new LogisticsEvidenceBindingAdapter(out,input),{next:()=>randomUUID()},{now:()=>new Date().toISOString()},true);
  return {scope,actor,service,repository,db,stockDb,out,input,
    issue:new LogisticsProductionConsumptionIssueAdapter(new WarehouseStockOutCanonicalFacade(out)),
    receipt:new LogisticsFinishedGoodsReceiptAdapter(new WarehouseStockInCanonicalFacade(input)),
    async close(){await Promise.allSettled([sqlConnection.end(),stockConnection.end()]);},
  };
}
