import {InteriorManufacturingSqlClient} from './manufacturing-execution-runtime';
import type {Client} from 'pg';

const scope={userId:'verified-actor',tenantId:'verified-tenant',projectId:'verified-project',orderId:'verified-order'};
function setup() {
  const query=jest.fn(async(sql:string)=>({rows:sql.includes('FOR UPDATE')?[{id:scope.orderId}]:[],rowCount:0}));
  return {query,db:new InteriorManufacturingSqlClient({query} as unknown as Client,scope)};
}
describe('Interior backend transaction boundary',()=>{
  it('binds trusted actor, tenant, project and exact order before executing SQL',async()=>{
    const {db,query}=setup();await db.query('BEGIN');
    expect(query.mock.calls[1][0]).toBe('SET LOCAL ROLE bella_interior_manufacturing_runtime');
    const config=jest.mocked(query).mock.calls.find(call=>call[0].includes('set_config'));
    expect(config).toEqual([expect.stringContaining("set_config('app.tenant_id',$4,true)"),[
      JSON.stringify({sub:scope.userId,role:'authenticated'}),scope.projectId,scope.orderId,scope.tenantId,
    ]]);
    await expect(db.query('BEGIN')).rejects.toThrow('NESTED_TRANSACTION');
    await db.query('ROLLBACK');
    await expect(db.query('UPDATE public.manufacturing_production_orders SET status=$1',['completed'])).rejects.toThrow('TRANSACTION_REQUIRED');
  });
  it('rolls back and denies SQL when the selected order is invisible',async()=>{
    const {db,query}=setup();query.mockResolvedValue({rows:[],rowCount:0});
    await expect(db.query('BEGIN')).rejects.toThrow('ORDER_SCOPE_DENIED');
    expect(query.mock.calls.at(-1)).toEqual(['ROLLBACK']);
  });
  it('wraps readback in scoped transactions and clears state after commit',async()=>{
    const {db,query}=setup();await db.query('SELECT status FROM public.manufacturing_production_orders');
    expect(query.mock.calls.at(-1)).toEqual(['COMMIT']);
    await expect(db.query('DELETE FROM public.manufacturing_production_orders')).rejects.toThrow('TRANSACTION_REQUIRED');
  });
  it('rolls back failed reads and allows a new scoped transaction',async()=>{
    const {db,query}=setup();query.mockImplementation(async(sql:string)=>{
      if(sql==='SELECT broken')throw new Error('SQL_FAILURE');
      return {rows:sql.includes('FOR UPDATE')?[{id:scope.orderId}]:[],rowCount:0};
    });
    await expect(db.query('SELECT broken')).rejects.toThrow('SQL_FAILURE');
    expect(query.mock.calls.at(-1)).toEqual(['ROLLBACK']);
    await db.query('BEGIN');await db.query('ROLLBACK');
  });
});
