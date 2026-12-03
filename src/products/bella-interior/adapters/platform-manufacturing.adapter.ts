/**
 * Bella Interior OS — Platform Manufacturing Adapter
 *
 * Delegates a single persisted item through a server-resolved Manufacturing
 * binding. Without that binding the integration remains closed.
 *
 * Interior permissions and caller-supplied design data do not establish Platform
 * Manufacturing roles or factory scope. Do not manufacture those values here.
 *
 * @module src/products/bella-interior/adapters
 */

import type {
  InteriorProductionRequestPort,
  InteriorProductionRequestInput,
  InteriorProductionRequestResult,
} from '../ports/interior-production-request.port';
import type { ManufacturingActor, CreateAndReleaseProductionOrderCommand, IdempotentCommandResult, ProductionOrder } from '@/platform/manufacturing/domain/types';

/** Supplied by the authenticated server integration after resolving persisted links. */
export interface InteriorManufacturingBinding {
  tenantId: string;
  actorUserId: string;
  projectId: string;
  designRevisionId: string;
  boqId: string;
  contractId: string;
  actor: ManufacturingActor;
  command: CreateAndReleaseProductionOrderCommand;
  boqItemId: string;
  release(actor: ManufacturingActor, command: CreateAndReleaseProductionOrderCommand): Promise<IdempotentCommandResult<ProductionOrder>>;
}

export class PlatformManufacturingAdapter implements InteriorProductionRequestPort {
  constructor(private readonly binding?: InteriorManufacturingBinding) {}

  async requestProduction(
    input: InteriorProductionRequestInput,
  ): Promise<InteriorProductionRequestResult> {
    const binding = this.binding;
    if (!binding) throw new Error('MANUFACTURING_AUTHORIZATION_CONTEXT_UNAVAILABLE');
    if (input.tenantId !== binding.tenantId || input.actorUserId !== binding.actorUserId
      || binding.actor.tenantId !== binding.tenantId || binding.actor.userId !== binding.actorUserId
      || input.interiorProjectId !== binding.projectId || input.designRevisionId !== binding.designRevisionId
      || input.commercialSourceOfTruth?.boqId !== binding.boqId
      || input.commercialSourceOfTruth?.contractId !== binding.contractId) {
      throw new Error('MANUFACTURING_SOURCE_CONTEXT_MISMATCH');
    }
    if (input.items.length !== 1 || input.items[0].boqItemId !== binding.boqItemId
      || input.items[0].quantity !== binding.command.targetQuantity
      || input.items[0].unit !== binding.command.uom
      || input.idempotencyKey !== binding.command.idempotencyKey) {
      throw new Error('MANUFACTURING_ORDER_ITEM_MISMATCH');
    }
    const result = await binding.release(binding.actor, binding.command);
    if (result.value.tenantId !== binding.tenantId || result.value.factoryOrgUnitId !== binding.actor.factoryOrgUnitId
      || result.value.finishedGoodItemId !== binding.command.finishedGoodItemId
      || result.value.targetQuantity !== binding.command.targetQuantity || result.value.uom !== binding.command.uom
      || result.value.bomRevisionId !== binding.command.bomRevisionId
      || result.value.status !== 'released' || !result.value.releasedAt) {
      throw new Error('MANUFACTURING_RELEASE_UNCONFIRMED');
    }
    return {
      manufacturingProductionOrderId: result.value.id,
      manufacturingOrderNumber: result.value.orderNumber,
      status: 'released', requestedAt: result.value.releasedAt,
    };
  }

  async getProductionStatus(params: {
    tenantId: string;
    manufacturingProductionOrderId: string;
  }): Promise<{
    status: string;
    currentStage?: string;
    completionPercent?: number;
  }> {
    void params;
    throw new Error('MANUFACTURING_SERVICE_UNAVAILABLE');
  }
}
