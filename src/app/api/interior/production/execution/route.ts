import { NextResponse } from 'next/server';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { interiorJsonBody,interiorRbacRpcClient,isInteriorRbacRecord,validInteriorUuid } from '@/products/bella-interior/lib/rbac-api';
import { createInteriorManufacturingRuntime } from '@/products/bella-interior/adapters/manufacturing-execution-runtime';
import type { WarehouseStockOutSuccess } from '@/platform/logistics/warehouse/stock-out-canonical.facade';
import type { WarehouseStockInSuccess } from '@/platform/logistics/warehouse/stock-in-canonical.facade';
import type { FinishedGoodsReceiptEvidence,MaterialIssueLogisticsEvidence,OperationProgressStatus,QualityDisposition,QualityDispositionSourceQuantityType } from '@/platform/manufacturing/domain/types';
import { ManufacturingAuthorizationError,ManufacturingValidationError,ManufacturingStateError } from '@/platform/manufacturing/domain/errors';
import type { ProductionExecutionSnapshot } from '@/products/bella-interior/domain/production-execution.types';

export const dynamic='force-dynamic';
export const runtime='nodejs';
const headers={'Cache-Control':'no-store'};
type Runtime=Awaited<ReturnType<typeof createInteriorManufacturingRuntime>>;
function text(body:Record<string,unknown>,key:string,max=160):string {
  const value=body[key];if(typeof value!=='string'||!value.trim()||value.length>max)throw new ManufacturingValidationError(`INVALID_${key}`);return value.trim();
}
function number(body:Record<string,unknown>,key:string):number {
  const value=body[key];if(typeof value!=='number'||!Number.isFinite(value)||value<0)throw new ManufacturingValidationError(`INVALID_${key}`);return value;
}
function uuid(body:Record<string,unknown>,key:string):string {const value=text(body,key);if(!validInteriorUuid(value))throw new ManufacturingValidationError(`INVALID_${key}`);return value;}

async function resolve(request:Request,body?:Record<string,unknown>) {
  const ctx=await resolveInteriorContext(request);if(!ctx.ok)return {response:ctx.response} as const;
  const query=new URL(request.url).searchParams;
  const projectId=body?.projectId??query.get('projectId');const orderId=body?.orderId??query.get('orderId');
  if(!validInteriorUuid(projectId)||!validInteriorUuid(orderId))return {response:NextResponse.json({success:false,error:'INVALID_EXECUTION_SCOPE'},{status:400,headers})} as const;
  let after:string|null=null;let factoryId:string|null=null;
  for(;;) {
    const result=await interiorRbacRpcClient(ctx.supabase).rpc('manufacturing_list_interior_orders',{p_project_id:projectId,p_after_id:after});
    if(result.error||!isInteriorRbacRecord(result.data)||!Array.isArray(result.data.orders))throw new Error('INTERIOR_ORDER_READ_UNAVAILABLE');
    const orders=result.data.orders.filter(isInteriorRbacRecord);
    const selected=orders.find(order=>order.id===orderId&&order.tenant_id===ctx.tenantId&&order.project_id===projectId);
    if(selected&&validInteriorUuid(selected.factory_id)){factoryId=selected.factory_id;break;}
    if(orders.length<250)break;
    const next=orders[orders.length-1]?.id;if(typeof next!=='string'||(after!==null&&next<=after))throw new Error('INTERIOR_ORDER_READ_UNAVAILABLE');after=next;
  }
  if(!factoryId)return {response:NextResponse.json({success:false,error:'EXECUTION_ORDER_NOT_FOUND'},{status:404,headers})} as const;
  const execution=await createInteriorManufacturingRuntime({userId:ctx.actor.id,tenantId:ctx.tenantId,projectId,orderId},factoryId,['issue','receive'].includes(String(body?.action)));
  return {execution,scope:{projectId,orderId,tenantId:ctx.tenantId}} as const;
}

async function readEvidence(execution:Runtime,orderId:string) {
  const issues=await execution.db.query<{result:WarehouseStockOutSuccess}>(`SELECT result FROM logistics.stock_out_idempotency WHERE tenant_id=$1 AND status='completed' AND result #>> '{productionConsumptionReference,productionOrderId}'=$2`,[execution.actor.tenantId,orderId]);
  const receipts=await execution.db.query<{result:WarehouseStockInSuccess}>(`SELECT result FROM logistics.stock_in_idempotency WHERE tenant_id=$1 AND status='completed' AND result #>> '{productionOutputReference,productionOrderId}'=$2`,[execution.actor.tenantId,orderId]);
  return {issues:issues.rows.map(row=>row.result),receipts:receipts.rows.map(row=>row.result)};
}

async function snapshot(execution:Runtime,orderId:string):Promise<ProductionExecutionSnapshot> {
  return execution.repository.withTransaction(async repo=>{
    const tenantId=execution.actor.tenantId;const order=await repo.getProductionOrder(tenantId,orderId);
    if(!order)throw new ManufacturingValidationError('EXECUTION_ORDER_NOT_FOUND');
    const scope={tenantId,productionOrderId:orderId};
    const requirements=order.bomRevisionId?await repo.getMaterialRequirements({...scope,bomRevisionId:order.bomRevisionId}):[];
    const operations=await repo.getOperationProgress(scope);
    const executions=await repo.getProductionExecutions(scope);
    const quality=await repo.getQualityDispositions(scope);
    const savedQualityEvidence=await execution.db.query<{evidence:ProductionExecutionSnapshot['qualityEvidence']}>(
      'SELECT public.interior_manufacturing_quality_evidence($1::UUID,$2::UUID) AS evidence',[tenantId,orderId]);
    const routing=(await repo.listRoutingRevisions({tenantId,factoryOrgUnitId:order.factoryOrgUnitId})).filter(item=>item.finishedGoodItemId===order.finishedGoodItemId);
    const completion=await repo.getProductionCompletion(tenantId,orderId);
    const evidence=await readEvidence(execution,orderId);
    const {rows}=await execution.db.query<{warehouse_id:string}>(`SELECT warehouse_id FROM public.logistics_warehouse_bins WHERE tenant_id=$1 ORDER BY id LIMIT 1`,[tenantId]);
    const catalog=await execution.db.query<{id:string;uom:string;description:string}>(`SELECT id,uom,description FROM public.logistics_warehouse_skus WHERE tenant_id=$1 AND deleted_at IS NULL AND status='active'`,[tenantId]);
    const access=await execution.db.query<{approve:boolean;qc:boolean}>(`SELECT public.interior_has_permission('interior:production_order:release',$1::UUID,$2::UUID,NULL) AS approve,
      public.interior_has_permission('interior:qc:approve',$1::UUID,$2::UUID,NULL) AS qc`,[tenantId,execution.scope.projectId]);
    return {order,requirements,operations,executions,quality,qualityEvidence:savedQualityEvidence.rows[0]?.evidence??[],routing,completion,evidence,catalog:catalog.rows,warehouseId:rows[0]?.warehouse_id??null,
      permissions:{canApproveRouting:access.rows[0]?.approve===true,canComplete:access.rows[0]?.approve===true,canQc:access.rows[0]?.qc===true}};
  });
}

function safeUnavailableCode(error:unknown):string {
  const message=error instanceof Error?error.message:'';
  const code=typeof error==='object'&&error!==null&&'code' in error&&typeof error.code==='string'?error.code:'';
  const knownMessages=new Set([
    'INTERIOR_ORDER_READ_UNAVAILABLE',
    'INTERIOR_MANUFACTURING_DATABASE_NOT_CONFIGURED',
    'INTERIOR_MANUFACTURING_DATABASE_TARGET_MISMATCH',
    'INTERIOR_MANUFACTURING_ORDER_SCOPE_DENIED',
    'INTERIOR_MANUFACTURING_TRANSACTION_REQUIRED',
  ]);
  if(knownMessages.has(message))return message;
  if(['28000','28P01'].includes(code))return 'INTERIOR_MANUFACTURING_DATABASE_AUTH_FAILED';
  if(code==='3D000')return 'INTERIOR_MANUFACTURING_DATABASE_NOT_FOUND';
  if(['42P01','42883','42704'].includes(code))return 'INTERIOR_MANUFACTURING_DATABASE_SCHEMA_NOT_READY';
  if(/^(08[A-Z0-9]{3}|53[A-Z0-9]{3}|57P03|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EHOSTUNREACH|EAI_AGAIN|ERR_SSL_[A-Z0-9_]+|ERR_TLS_CERT_ALTNAME_INVALID|UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT_IN_CHAIN)$/.test(code)) {
    return 'INTERIOR_MANUFACTURING_DATABASE_CONNECTION_FAILED';
  }
  if(message==='Invalid URL')return 'INTERIOR_MANUFACTURING_DATABASE_URL_INVALID';
  return 'INTERIOR_EXECUTION_UNAVAILABLE';
}

function errorResponse(error:unknown) {
  const code=typeof error==='object'&&error!==null&&'code' in error?String(error.code):'';
  const status=error instanceof ManufacturingAuthorizationError||code==='42501'?403
    :code==='23505'?409:error instanceof ManufacturingValidationError||error instanceof ManufacturingStateError||['23514','22023'].includes(code)?422:503;
  const failure=status===403?'INTERIOR_EXECUTION_DENIED'
    :status===422&&error instanceof Error?error.message
    :status===503?safeUnavailableCode(error):'INTERIOR_EXECUTION_UNAVAILABLE';
  if(status===503)console.error('[interior-production-execution] unavailable',{failure});
  return NextResponse.json({success:false,error:failure},{status,headers});
}

export async function GET(request:Request) {
  let execution:Runtime|undefined;
  try {const resolved=await resolve(request);if('response' in resolved)return resolved.response;execution=resolved.execution;
    return NextResponse.json({success:true,data:await snapshot(execution,resolved.scope.orderId)},{headers});
  }catch(error){return errorResponse(error);}finally{await execution?.close();}
}

export async function POST(request:Request) {
  let execution:Runtime|undefined;
  try {
    const body=await interiorJsonBody(request.clone());if(!body)return NextResponse.json({success:false,error:'INVALID_BODY'},{status:400,headers});
    const resolved=await resolve(request,body);if('response' in resolved)return resolved.response;
    execution=resolved.execution;const {actor,service,repository}=execution;const orderId=resolved.scope.orderId;
    const commandId=uuid(body,'commandId');const key=`${orderId}:${commandId}`;const action=text(body,'action');
    const state=await snapshot(execution,orderId);const order=state.order;const line=order.lines[0];if(!line)throw new ManufacturingValidationError('ORDER_LINE_REQUIRED');
    let result:unknown;
    if(action==='prepare_catalog') {
      result=await repository.withTransaction(async()=>execution!.db.query('SELECT public.manufacturing_prepare_interior_execution_catalog($1::UUID) AS catalog',[orderId]).then(value=>value.rows[0]?.catalog));
    } else if(action==='create_routing') {
      if(!Array.isArray(body.operations)||body.operations.length<1||body.operations.length>20)throw new ManufacturingValidationError('OPERATIONS_REQUIRED');
      const operations=[];
      for(const [index,value] of body.operations.entries()) {
        if(!isInteriorRbacRecord(value))throw new ManufacturingValidationError('INVALID_OPERATION');
        const operationCode=text(value,'code',80);const operationName=text(value,'name',160);
        const work=await service.createWorkCenter(actor,{idempotencyKey:`${key}:wc:${index}`,code:`INT-${orderId}-${operationCode}`,name:operationName});
        operations.push({sequence:index+1,operationCode,operationName,workCenterId:work.value.id,required:true});
      }
      result=await service.createRoutingRevision(actor,{idempotencyKey:key,finishedGoodItemId:order.finishedGoodItemId,revisionCode:`R-${commandId}`,operations});
    } else if(action==='approve_routing') {
      result=await service.approveRoutingRevision(actor,{idempotencyKey:key,routingRevisionId:uuid(body,'routingId')});
    } else if(action==='apply_routing') {
      result=await service.applyRoutingRevision(actor,{idempotencyKey:key,productionOrderId:orderId,productionOrderLineId:line.id,routingRevisionId:uuid(body,'routingId')});
    } else if(action==='stage') {
      const status=text(body,'status');if(!['ready','in_progress','completed','blocked'].includes(status))throw new ManufacturingValidationError('INVALID_STAGE_STATUS');
      const operation=state.operations.find(item=>item.id===body.operationId);
      const routingRevision=state.routing.find(item=>item.id===operation?.routingRevisionId);
      const routingOperation=routingRevision?.operations.find(item=>item.id===operation?.routingOperationId)
        ??state.routing.flatMap(item=>item.operations).find(item=>item.id===operation?.routingOperationId);
      if(operation&&routingRevision&&routingOperation&&['ready','in_progress','completed'].includes(status)) {
        const earlierRequired=routingRevision.operations.filter(item=>item.required&&item.sequence<routingOperation.sequence);
        const hasIncompletePrior=earlierRequired.some(prior=>{
          const priorProgress=state.operations.find(item=>item.productionOrderLineId===operation.productionOrderLineId
            &&item.routingRevisionId===operation.routingRevisionId&&item.routingOperationId===prior.id);
          return priorProgress?.status!=='completed';
        });
        if(hasIncompletePrior)throw new ManufacturingValidationError('PRIOR_STAGE_REQUIRED');
      }
      if(status==='completed'&&routingOperation?.operationCode==='workshop_qc') {
        if(!state.permissions.canQc)throw new ManufacturingAuthorizationError();
        if(!state.quality.some(item=>item.productionExecutionId===body.executionId&&item.finalHandlingDecision))throw new ManufacturingValidationError('WORKSHOP_QC_DECISION_REQUIRED');
      }
      result=await service.updateOperationProgress(actor,{idempotencyKey:key,operationProgressId:uuid(body,'operationId'),status:status as OperationProgressStatus,
        blockedReason:typeof body.reason==='string'?body.reason:undefined,productionExecutionId:validInteriorUuid(body.executionId)?body.executionId:undefined,
        completedQuantity:body.quantity===undefined?undefined:number(body,'quantity')});
    } else if(action==='issue') {
      const requirement=state.requirements.find(item=>item.id===body.requirementId);
      const sku=state.catalog.find(item=>item.id===requirement?.componentItemId);
      if(!requirement||!sku||!state.warehouseId)throw new ManufacturingValidationError('MATERIAL_AND_CATALOG_REQUIRED');
      result=await execution.issue.issue({tenantId:actor.tenantId,actorId:actor.userId,productionOrderId:orderId,productionOrderLineId:line.id,idempotencyKey:key,
        issueDocumentId:commandId,warehouseSkuId:requirement.componentItemId,warehouseBinId:state.warehouseId,itemId:requirement.componentItemId,
        locationId:requirement.sourceLocationId,quantity:number(body,'quantity'),unitOfMeasure:sku.uom,
        materialRequirementId:requirement.id});
      if(isInteriorRbacRecord(result)&&result.ok===false)throw new ManufacturingValidationError('MATERIAL_ISSUE_FAILED');
    } else if(action==='record_output') {
      const selected=state.evidence.issues.flatMap(issue=>issue.lines.map(item=>({issue,item}))).find(value=>value.item.movement.id===body.movementId);
      if(!selected)throw new ManufacturingValidationError('PERSISTED_MATERIAL_ISSUE_REQUIRED');
      const material=selected.item;const requirementId=state.requirements.find(item=>item.componentItemId===material.itemId)?.id;
      const priorExecution=state.executions.find(item=>item.materialIssueMovementId===material.movement.id);
      const matchesPrior=priorExecution&&priorExecution.actualQuantity===body.actual&&priorExecution.acceptedQuantity===body.accepted&&priorExecution.rejectedQuantity===body.rejected&&priorExecution.scrapQuantity===body.scrap;
      if(!requirementId||(!matchesPrior&&state.executions.reduce((sum,item)=>sum+item.actualQuantity,0)+number(body,'actual')>order.targetQuantity))throw new ManufacturingValidationError('EXECUTION_TARGET_OR_MATERIAL_MISMATCH');
      const evidence:MaterialIssueLogisticsEvidence={issueDocumentId:selected.issue.issueDocumentId,movementId:material.movement.id,traceabilityEventId:material.traceabilityEvent.id,
        itemId:material.itemId,locationId:material.locationId,quantity:material.quantity,productionOrderId:orderId,productionOrderLineId:line.id,materialRequirementId:requirementId};
      result=await service.recordProductionExecution(actor,{idempotencyKey:key,productionOrderId:orderId,productionOrderLineId:line.id,
        materialIssueDocumentId:evidence.issueDocumentId,materialIssueMovementId:evidence.movementId,materialIssueEvidence:evidence,materialRequirementId:requirementId,
        actualQuantity:number(body,'actual'),acceptedQuantity:number(body,'accepted'),rejectedQuantity:number(body,'rejected'),scrapQuantity:number(body,'scrap'),uom:line.uom});
    } else if(action==='quality') {
      const source=text(body,'source');const disposition=text(body,'disposition');
      if(!['accepted','rejected','scrap'].includes(source)||!['accepted','discard_reject','scrap','conditional_accept'].includes(disposition))throw new ManufacturingValidationError('INVALID_QUALITY_DISPOSITION');
      const selected=state.executions.find(item=>item.id===body.executionId);if(!selected)throw new ManufacturingValidationError('EXECUTION_REQUIRED');
      const savedEvidence=state.qualityEvidence.find(item=>item.id===body.evidenceReference);
      if(!savedEvidence)throw new ManufacturingValidationError('STORED_PROJECT_QC_EVIDENCE_REQUIRED');
      const selfApproval=await repository.withTransaction(async()=>execution!.db.query<{allowed:boolean}>('SELECT public.interior_actor_is_scoped_owner_admin($1::UUID,$2::UUID) AS allowed',[actor.tenantId,resolved.scope.projectId]));
      if(selected.recordedBy===actor.userId&&selfApproval.rows[0]?.allowed!==true)throw new ManufacturingAuthorizationError();
      result=await service.recordQualityDisposition(actor,{idempotencyKey:key,productionOrderId:orderId,productionOrderLineId:line.id,
        productionExecutionId:selected.id,sourceQuantityType:source as QualityDispositionSourceQuantityType,disposition:disposition as QualityDisposition,
        quantity:number(body,'quantity'),acceptedOutputQuantity:disposition==='accepted'?number(body,'quantity'):disposition==='conditional_accept'?number(body,'accepted'):0,
        reasonText:text(body,'reason',2000),evidenceReference:`interior-evidence:${savedEvidence.id}:sha256:${savedEvidence.sha256}`,finalHandlingDecision:body.confirmed===true,
        conditionalAcceptPolicyApproved:body.confirmed===true&&selfApproval.rows[0]?.allowed===true});
    } else if(action==='receive') {
      if(!state.warehouseId)throw new ManufacturingValidationError('CATALOG_REQUIRED');
      if(!state.evidence.receipts.some(item=>item.sourceDocumentId===commandId)) {
        const accepted=state.executions.reduce((sum,item)=>sum+item.acceptedQuantity,0)+state.quality.filter(item=>item.sourceQuantityType==='rejected'&&item.disposition==='conditional_accept').reduce((sum,item)=>sum+item.acceptedOutputQuantity,0);
        const received=state.evidence.receipts.flatMap(item=>item.lines).reduce((sum,item)=>sum+item.quantity,0);
        const qcAccepted=state.quality.reduce((sum,item)=>sum+item.acceptedOutputQuantity,0);
        if(state.operations.length===0||state.operations.some(item=>item.required&&item.status!=='completed')||accepted<=0
          ||received+number(body,'accepted')>accepted||qcAccepted<accepted)throw new ManufacturingValidationError('ROUTING_QUALITY_OR_RECEIPT_QUANTITY_NOT_READY');
      }
      result=await execution.receipt.receive({tenantId:actor.tenantId,actorId:actor.userId,productionOrderId:orderId,productionOrderLineId:line.id,
        idempotencyKey:key,receiptDocumentId:commandId,receiptLineId:commandId,warehouseSkuId:order.finishedGoodItemId,warehouseBinId:state.warehouseId,
        itemId:order.finishedGoodItemId,locationId:state.warehouseId,acceptedQuantity:number(body,'accepted'),rejectedQuantity:number(body,'rejected'),pendingQuantity:0,
        unitOfMeasure:line.uom,lotNumber:text(body,'lotNumber',120)});
      if(isInteriorRbacRecord(result)&&result.ok===false)throw new ManufacturingValidationError('FINISHED_GOODS_RECEIPT_FAILED');
    } else if(action==='complete') {
      const receipts:FinishedGoodsReceiptEvidence[]=state.evidence.receipts.flatMap(receipt=>receipt.lines.map(item=>{
        const quality=item.traceabilityEvent.metadata?.quality_disposition;
        if(!isInteriorRbacRecord(quality)||typeof quality.rejectedQuantity!=='number'||typeof quality.pendingQuantity!=='number')throw new ManufacturingValidationError('RECEIPT_QUALITY_EVIDENCE_REQUIRED');
        return {
        productionOrderLineId:line.id,receiptDocumentId:receipt.sourceDocumentId,receiptLineId:receipt.productionOutputReference?.receiptLineId??'',
        acceptedQuantity:item.quantity,rejectedQuantity:quality.rejectedQuantity,pendingQuantity:quality.pendingQuantity,lotNumber:item.traceabilityEvent.lot_number,
        logisticsEvidence:{receiptDocumentId:receipt.sourceDocumentId,receiptLineId:receipt.productionOutputReference?.receiptLineId??'',movementId:item.movement.id,
          traceabilityEventId:item.traceabilityEvent.id,itemId:item.itemId,locationId:item.locationId,quantity:item.quantity,productionOrderId:orderId,productionOrderLineId:line.id,
          acceptedQuantity:item.quantity,rejectedQuantity:quality.rejectedQuantity,pendingQuantity:quality.pendingQuantity,lotNumber:item.traceabilityEvent.lot_number},
      };}));
      result=await service.completeProductionOrder(actor,{idempotencyKey:key,productionOrderId:orderId,receiptEvidence:receipts});
    } else throw new ManufacturingValidationError('EXECUTION_ACTION_UNSUPPORTED');
    return NextResponse.json({success:true,result},{headers});
  }catch(error){return errorResponse(error);}finally{await execution?.close();}
}
