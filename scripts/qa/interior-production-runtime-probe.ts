/** Explicit, opt-in probe for the user-authorized Interior test tenant. Never runs in CI. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createInteriorManufacturingRuntime} from '../../src/products/bella-interior/adapters/manufacturing-execution-runtime';
import type {FinishedGoodsReceiptEvidence,MaterialIssueLogisticsEvidence} from '../../src/platform/manufacturing/domain/types';

const tenantId=process.env.INTERIOR_RUNTIME_PROBE_TENANT_ID;
const projectId=process.env.INTERIOR_RUNTIME_PROBE_PROJECT_ID;
const orderId=process.env.INTERIOR_RUNTIME_PROBE_ORDER_ID;
const userId=process.env.INTERIOR_RUNTIME_PROBE_ACTOR_ID;
const factoryId=process.env.INTERIOR_RUNTIME_PROBE_FACTORY_ID;
if(process.env.INTERIOR_RUNTIME_PROBE_WRITE!=='APPROVED_TEST_TENANT'
  ||tenantId!=='686884d2-6a4a-4581-ac8f-6ae69666b31d'||!projectId||!orderId||!userId||!factoryId)throw new Error('EXPLICIT_TEST_TENANT_APPROVAL_REQUIRED');
const scope={tenantId,projectId,orderId,userId};
process.env.BELLA_INTERIOR_MANUFACTURING_DB_CA??=readFileSync('scripts/certificates/supabase-root-2021.crt','utf8');
const key=(step:string)=>`${orderId}:seed-runtime-probe:${step}`;
function id(step:string) {const hash=createHash('sha256').update(key(step)).digest('hex').slice(0,32);return `${hash.slice(0,8)}-${hash.slice(8,12)}-4${hash.slice(13,16)}-a${hash.slice(17,20)}-${hash.slice(20)}`;}
const operations=[['cutting_cnc','Cắt CNC'],['edge_banding','Dán cạnh'],['drilling','Khoan liên kết'],['pre_assembly','Lắp ráp'],['finishing','Hoàn thiện'],['workshop_qc','KCS xưởng'],['packed','Đóng gói']];

async function main() {
  const execution=await createInteriorManufacturingRuntime(scope,factoryId!);
  const stock=await createInteriorManufacturingRuntime(scope,factoryId!,true);
  try {
    const {service,actor,repository}=execution;
    const order=await repository.withTransaction(repo=>repo.getProductionOrder(tenantId!,orderId!));assert(order&&order.bomRevisionId&&order.lines.length===1);
    const line=order.lines[0];
    await repository.withTransaction(()=>execution.db.query('SELECT public.manufacturing_prepare_interior_execution_catalog($1::UUID)',[orderId]));
    const routingOperations=[];
    for(const [index,[operationCode,operationName]] of operations.entries()) {
      const work=await service.createWorkCenter(actor,{idempotencyKey:key(`wc-${index}`),code:`SEED-${orderId}-${index}`,name:`SEED · ${operationName}`});
      routingOperations.push({sequence:index+1,operationCode,operationName,workCenterId:work.value.id,required:true});
    }
    const routing=await service.createRoutingRevision(actor,{idempotencyKey:key('routing'),finishedGoodItemId:order.finishedGoodItemId,revisionCode:`SEED-${orderId}`,operations:routingOperations});
    await service.approveRoutingRevision(actor,{idempotencyKey:key('approve-routing'),routingRevisionId:routing.value.id});
    await service.applyRoutingRevision(actor,{idempotencyKey:key('apply-routing'),productionOrderId:orderId!,productionOrderLineId:line.id,routingRevisionId:routing.value.id});
    console.log(JSON.stringify({step:'routing',stages:routingOperations.length}));
    const progress=await repository.withTransaction(repo=>repo.getOperationProgress({tenantId:tenantId!,productionOrderId:orderId!}));
    const ordered=routing.value.operations.map(operation=>progress.find(item=>item.routingOperationId===operation.id)!);assert(ordered.every(Boolean));
    if(ordered[0].status==='planned')await service.updateOperationProgress(actor,{idempotencyKey:key('stage-0-ready'),operationProgressId:ordered[0].id,status:'ready'});
    if(['planned','ready'].includes(ordered[0].status))await service.updateOperationProgress(actor,{idempotencyKey:key('stage-0-start'),operationProgressId:ordered[0].id,status:'in_progress'});
    if(order.status!=='completed') {
      await assert.rejects(()=>service.completeProductionOrder(actor,{idempotencyKey:key('deny-without-receipt'),productionOrderId:orderId!,receiptEvidence:[]}));
      if(ordered[1].status==='planned')await assert.rejects(()=>service.updateOperationProgress(actor,{idempotencyKey:key('deny-skip-stage'),operationProgressId:ordered[1].id,status:'in_progress'}));
    }
    const requirements=await repository.withTransaction(repo=>repo.getMaterialRequirements({tenantId:tenantId!,productionOrderId:orderId!,bomRevisionId:order.bomRevisionId!}));
    const materialEvidence:Array<{evidence:MaterialIssueLogisticsEvidence}> = [];
    for(const requirement of requirements) {
      const sku=await stock.repository.withTransaction(()=>stock.db.query<{uom:string}>('SELECT uom FROM public.logistics_warehouse_skus WHERE tenant_id=$1 AND id=$2',[tenantId,requirement.componentItemId]));
      const result=await stock.issue.issue({tenantId:tenantId!,actorId:userId!,productionOrderId:orderId!,productionOrderLineId:line.id,
        idempotencyKey:key(`issue-${requirement.id}`),issueDocumentId:id(`issue-${requirement.id}`),warehouseSkuId:requirement.componentItemId,
        warehouseBinId:requirement.sourceLocationId,itemId:requirement.componentItemId,locationId:requirement.sourceLocationId,
        quantity:requirement.requiredQuantity,unitOfMeasure:sku.rows[0].uom,materialRequirementId:requirement.id});
      assert(result.ok,result.ok?'':JSON.stringify(result.error));const issued=result.value.lines[0];
      materialEvidence.push({evidence:{issueDocumentId:result.value.issueDocumentId,movementId:issued.movement.id,traceabilityEventId:issued.traceabilityEvent.id,
        itemId:issued.itemId,locationId:issued.locationId,quantity:issued.quantity,productionOrderId:orderId!,productionOrderLineId:line.id,materialRequirementId:requirement.id}});
    }
    console.log(JSON.stringify({step:'materials',movements:materialEvidence.length}));
    const issue=materialEvidence[0].evidence;
    const command={idempotencyKey:key('output'),productionOrderId:orderId!,productionOrderLineId:line.id,
      materialIssueDocumentId:issue.issueDocumentId,materialIssueMovementId:issue.movementId,materialIssueEvidence:issue,
      materialRequirementId:issue.materialRequirementId,actualQuantity:line.targetQuantity,acceptedQuantity:line.targetQuantity,rejectedQuantity:0,scrapQuantity:0,uom:line.uom};
    const output=await service.recordProductionExecution(actor,command);
    const replay=await service.recordProductionExecution(actor,command);assert.equal(replay.value.id,output.value.id);assert.equal(replay.isDuplicate,true);
    for(const [index,operation] of ordered.entries()) {
      const current=await repository.withTransaction(repo=>repo.getOperationProgressById(tenantId!,operation.id));assert(current);
      if(current.status==='completed')continue;
      if(current.status==='planned'||current.status==='blocked')await service.updateOperationProgress(actor,{idempotencyKey:key(`stage-${index}-ready`),operationProgressId:current.id,status:'ready'});
      if(current.status!=='in_progress')await service.updateOperationProgress(actor,{idempotencyKey:key(`stage-${index}-start`),operationProgressId:current.id,status:'in_progress'});
      await service.updateOperationProgress(actor,{idempotencyKey:key(`stage-${index}-complete`),operationProgressId:current.id,status:'completed',productionExecutionId:output.value.id,completedQuantity:line.targetQuantity});
    }
    await service.recordQualityDisposition(actor,{idempotencyKey:key('quality'),productionOrderId:orderId!,productionOrderLineId:line.id,productionExecutionId:output.value.id,
      sourceQuantityType:'accepted',disposition:'accepted',quantity:line.targetQuantity,acceptedOutputQuantity:line.targetQuantity,
      reasonText:'Synthetic software workflow verification in the owner-authorized test tenant; not physical factory inspection.',evidenceReference:`SEED-RUNTIME-PROBE:${orderId}`,finalHandlingDecision:true});
    const receipt=await stock.receipt.receive({tenantId:tenantId!,actorId:userId!,productionOrderId:orderId!,productionOrderLineId:line.id,
      idempotencyKey:key('receipt'),receiptDocumentId:id('receipt'),receiptLineId:id('receipt-line'),warehouseSkuId:line.finishedGoodItemId,
      warehouseBinId:requirements[0].sourceLocationId,itemId:line.finishedGoodItemId,locationId:requirements[0].sourceLocationId,
      acceptedQuantity:line.targetQuantity,rejectedQuantity:0,pendingQuantity:0,unitOfMeasure:line.uom,lotNumber:`SEED-FG-${orderId}`});
    assert(receipt.ok,receipt.ok?'':JSON.stringify(receipt.error));const received=receipt.value.lines[0];
    const evidence:FinishedGoodsReceiptEvidence={productionOrderLineId:line.id,receiptDocumentId:receipt.value.sourceDocumentId,receiptLineId:id('receipt-line'),
      acceptedQuantity:line.targetQuantity,rejectedQuantity:0,pendingQuantity:0,lotNumber:`SEED-FG-${orderId}`,
      logisticsEvidence:{receiptDocumentId:receipt.value.sourceDocumentId,receiptLineId:id('receipt-line'),movementId:received.movement.id,traceabilityEventId:received.traceabilityEvent.id,
        itemId:received.itemId,locationId:received.locationId,quantity:received.quantity,productionOrderId:orderId!,productionOrderLineId:line.id,
        acceptedQuantity:line.targetQuantity,rejectedQuantity:0,pendingQuantity:0,lotNumber:`SEED-FG-${orderId}`}};
    const completed=await service.completeProductionOrder(actor,{idempotencyKey:key('complete'),productionOrderId:orderId!,receiptEvidence:[evidence]});
    const final=await repository.withTransaction(repo=>repo.getProductionOrder(tenantId!,orderId!));assert.equal(final?.status,'completed');
    console.log(JSON.stringify({step:'complete',orderId,completedQuantity:completed.value.completedQuantity,routingStages:ordered.length,outputRetry:true}));
    await repository.withTransaction(async()=>{
      const visible=await execution.db.query<{id:string}>('SELECT id FROM public.manufacturing_production_orders');
      assert.deepEqual(visible.rows.map(row=>row.id),[orderId]);
      const catalog=await execution.db.query<{id:string}>('SELECT id FROM public.logistics_warehouse_skus');
      const allowed=new Set([line.finishedGoodItemId,...requirements.map(item=>item.componentItemId)]);
      assert(catalog.rows.every(row=>allowed.has(row.id)));
      const bins=await execution.db.query<{id:string}>('SELECT id FROM public.logistics_warehouse_bins');
      assert(bins.rows.every(row=>requirements.some(item=>item.sourceLocationId===row.id)));
    });
    for(const changed of [{projectId:'00000000-0000-4000-a000-000000000001'},
      {tenantId:'00000000-0000-4000-a000-000000000002'},{userId:'00000000-0000-4000-a000-000000000003'}]) {
      const denied=await createInteriorManufacturingRuntime({...scope,...changed},factoryId!);
      try {await assert.rejects(()=>denied.repository.withTransaction(repo=>repo.getProductionOrder(tenantId!,orderId!)),/ORDER_SCOPE_DENIED/);}
      finally {await denied.close();}
    }
    console.log(JSON.stringify({step:'isolation',exactOrder:true,scopedCatalog:true,wrongProjectDenied:true,wrongTenantDenied:true,unknownActorDenied:true}));
  }finally{await Promise.allSettled([execution.close(),stock.close()]);}
}
main().catch(error=>{console.error(JSON.stringify({error:error.code||error.name,message:error.message}));process.exitCode=1;});
