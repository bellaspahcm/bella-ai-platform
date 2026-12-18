import {NextResponse} from 'next/server';
import {GET,POST} from './route';
import {resolveInteriorContext} from '@/products/bella-interior/lib/server-context';
import {interiorRbacRpcClient} from '@/products/bella-interior/lib/rbac-api';
import {createInteriorManufacturingRuntime} from '@/products/bella-interior/adapters/manufacturing-execution-runtime';
jest.mock('@/products/bella-interior/lib/server-context',()=>({resolveInteriorContext:jest.fn()}));
jest.mock('@/products/bella-interior/lib/rbac-api',()=>({...jest.requireActual('@/products/bella-interior/lib/rbac-api'),interiorRbacRpcClient:jest.fn()}));
jest.mock('@/products/bella-interior/adapters/manufacturing-execution-runtime',()=>({createInteriorManufacturingRuntime:jest.fn()}));
const projectId='123e4567-e89b-42d3-a456-426614174001';
const orderId='123e4567-e89b-42d3-a456-426614174002';
const factoryId='123e4567-e89b-42d3-a456-426614174003';
const commandId='123e4567-e89b-42d3-a456-426614174004';
const tenantId='trusted-tenant';
const resolve=jest.mocked(resolveInteriorContext),runtime=jest.mocked(createInteriorManufacturingRuntime);
const request=(body:Record<string,unknown>)=>new Request('https://bella.example/api/interior/production/execution',{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({projectId,orderId,commandId,...body}),
});
function setup() {
  resolve.mockResolvedValue({ok:true,tenantId,actor:{id:'trusted-actor'},supabase:{}} as never);
  const rpc=jest.fn().mockResolvedValue({data:{orders:[{id:orderId,project_id:projectId,tenant_id:tenantId,factory_id:factoryId}]},error:null});
  jest.mocked(interiorRbacRpcClient).mockReturnValue({rpc} as never);
  const repo={getProductionOrder:jest.fn().mockResolvedValue({id:orderId,lines:[{id:'line-1'}]}),
    getOperationProgress:jest.fn().mockResolvedValue([]),getProductionExecutions:jest.fn().mockResolvedValue([]),
    getQualityDispositions:jest.fn().mockResolvedValue([]),listRoutingRevisions:jest.fn().mockResolvedValue([]),getProductionCompletion:jest.fn().mockResolvedValue(null)};
  const db={query:jest.fn().mockResolvedValue({rows:[]})};
  const execution={scope:{projectId},actor:{tenantId,userId:'trusted-actor'},db,repository:{...repo,withTransaction:async<T>(callback:(value:typeof repo)=>Promise<T>)=>callback(repo)},close:jest.fn(),service:{recordProductionExecution:jest.fn(),completeProductionOrder:jest.fn(),updateOperationProgress:jest.fn()},receipt:{receive:jest.fn()}};
  runtime.mockResolvedValue(execution as never);return {rpc,execution,repo};
}
describe('Interior production execution boundary',()=>{
  beforeEach(()=>jest.resetAllMocks());
  it('stops before the DB runtime on denied authentication',async()=>{
    resolve.mockResolvedValue({ok:false,response:NextResponse.json({error:'DENIED'},{status:403})} as never);
    expect((await POST(request({action:'complete'}))).status).toBe(403);expect(runtime).not.toHaveBeenCalled();
  });
  it('rejects malformed scopes and orders not returned in the actor tenant',async()=>{
    const {rpc}=setup();expect((await GET(new Request('https://bella.example/api/interior/production/execution?projectId=invalid'))).status).toBe(400);
    rpc.mockResolvedValue({data:{orders:[{id:orderId,project_id:projectId,tenant_id:'other-tenant',factory_id:factoryId}]},error:null});
    expect((await POST(request({action:'complete'}))).status).toBe(404);expect(runtime).not.toHaveBeenCalled();
  });
  it('binds verified actor/tenant/factory instead of client-supplied identities and closes connections',async()=>{
    const {execution}=setup();const response=await POST(request({action:'unknown',tenantId:'forged',actorId:'forged',factoryId:'forged'}));
    expect(response.status).toBe(422);expect(runtime).toHaveBeenCalledWith({tenantId,userId:'trusted-actor',projectId,orderId},factoryId,false);
    expect(execution.close).toHaveBeenCalledTimes(1);
  });
  it('denies forged material evidence before recording output',async()=>{
    const {execution}=setup();const response=await POST(request({action:'record_output',movementId:commandId,actual:1,accepted:1,rejected:0,scrap:0}));
    expect(response.status).toBe(422);expect(execution.service.recordProductionExecution).not.toHaveBeenCalled();
    expect(execution.close).toHaveBeenCalled();
  });
  it('denies receipt without completed routing and QC and does not call stock mutation',async()=>{
    const {execution}=setup();const response=await POST(request({action:'receive',accepted:1,rejected:0,lotNumber:'L1'}));
    expect(response.status).toBe(422);expect(execution.receipt.receive).not.toHaveBeenCalled();
  });
  it('denies marking a later stage ready before prior required stages complete',async()=>{
    const {execution,repo}=setup();
    const revId='123e4567-e89b-42d3-a456-426614174010';
    const op1Id='123e4567-e89b-42d3-a456-426614174011';
    const op2Id='123e4567-e89b-42d3-a456-426614174012';
    const prog1Id='123e4567-e89b-42d3-a456-426614174013';
    const prog2Id='123e4567-e89b-42d3-a456-426614174014';
    repo.getProductionOrder.mockResolvedValue({id:orderId,finishedGoodItemId:'fg-1',factoryOrgUnitId:factoryId,lines:[{id:'line-1'}]});
    repo.listRoutingRevisions.mockResolvedValue([{id:revId,finishedGoodItemId:'fg-1',operations:[
      {id:op1Id,sequence:1,operationCode:'cutting_cnc',operationName:'Gia công',required:true},
      {id:op2Id,sequence:2,operationCode:'workshop_qc',operationName:'KCS',required:true},
    ]}]);
    repo.getOperationProgress.mockResolvedValue([
      {id:prog1Id,productionOrderLineId:'line-1',routingRevisionId:revId,routingOperationId:op1Id,status:'planned'},
      {id:prog2Id,productionOrderLineId:'line-1',routingRevisionId:revId,routingOperationId:op2Id,status:'planned'},
    ]);
    const response=await POST(request({action:'stage',operationId:prog2Id,status:'ready'}));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({success:false,error:'PRIOR_STAGE_REQUIRED'});
    expect(execution.service.updateOperationProgress).not.toHaveBeenCalled();
  });
  it('returns safe unavailable errors and closes connections when DB readback fails',async()=>{
    const {execution,repo}=setup();repo.getProductionOrder.mockRejectedValue(new Error('password=do-not-expose'));
    const response=await GET(new Request(`https://bella.example/api/interior/production/execution?projectId=${projectId}&orderId=${orderId}`));
    expect(response.status).toBe(503);expect(JSON.stringify(await response.json())).not.toContain('do-not-expose');expect(execution.close).toHaveBeenCalled();
  });
});

describe('execution original Request authorization integration',()=>{
  beforeEach(()=>jest.clearAllMocks());
  it.each([['quality','interior:qc:approve'],['approve_routing','interior:production_order:release'],['complete','interior:production_order:release'],['stage','interior:production:update']])('preserves project and action for %s',async(action,permission)=>{
    setup();
    const actual=jest.requireActual('@/products/bella-interior/lib/server-context');
    resolve.mockImplementationOnce(async(req:Request)=>{
      const scope=await actual.requestedProjectScope(req);
      expect(scope.projectId).toBe(projectId);
      expect(actual.requiredInteriorPermission(req,scope.body)).toBe(permission);
      return {ok:false,response:NextResponse.json({success:false},{status:403})};
    });
    const response=await POST(request({action}));
    expect(response.status).toBe(403);
    expect(runtime).not.toHaveBeenCalled();
  });
});
