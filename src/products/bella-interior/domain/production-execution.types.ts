import type { ProductionOrder,MaterialRequirement,ProductionOperationProgress,ProductionExecution,QualityDispositionEvidence,RoutingRevision,ProductionCompletion } from '@/platform/manufacturing/domain/types';
import type { WarehouseStockOutSuccess } from '@/platform/logistics/warehouse/stock-out-canonical.facade';
import type { WarehouseStockInSuccess } from '@/platform/logistics/warehouse/stock-in-canonical.facade';

export interface ProductionExecutionSnapshot {
  order:ProductionOrder;
  requirements:MaterialRequirement[];
  operations:ProductionOperationProgress[];
  executions:ProductionExecution[];
  quality:QualityDispositionEvidence[];
  qualityEvidence:Array<{id:string;fileName:string;sessionCode:string;sha256:string}>;
  routing:RoutingRevision[];
  completion:ProductionCompletion|null;
  evidence:{issues:WarehouseStockOutSuccess[];receipts:WarehouseStockInSuccess[]};
  catalog:Array<{id:string;uom:string;description:string}>;
  warehouseId:string|null;
  permissions:{canApproveRouting:boolean;canComplete:boolean;canQc:boolean};
}
