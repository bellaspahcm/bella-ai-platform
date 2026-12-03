/**
 * Test: Platform Manufacturing Adapter
 *
 * Verifies fail-closed behavior until the Product can provide canonical
 * Manufacturing authorization context and persisted BOM references.
 *
 * @module src/products/bella-interior/__tests__
 */

import { PlatformManufacturingAdapter, type InteriorManufacturingBinding } from '../adapters/platform-manufacturing.adapter';
import type { InteriorProductionRequestInput } from '../ports/interior-production-request.port';

describe('Bella Interior OS — Platform Manufacturing Adapter', () => {
  const tenantId = '00000000-0000-0000-0000-000000000001';
  const actorUserId = 'user-arch-01';

  it('delegates a bound item and rejects a different project before calling Manufacturing', async () => {
    const input: InteriorProductionRequestInput = {
      tenantId, actorUserId, userRole: 'ADMIN', idempotencyKey: 'key',
      designRevisionId: 'design', interiorProjectId: 'project', projectCode: 'PRJ', requiredByDate: '2026-12-31',
      commercialSourceOfTruth: {
        contractId: 'contract', quotationId: 'quotation', quotationVersionNumber: 1,
        boqId: 'boq', boqVersionNumber: 1, boqSnapshotSealedAt: '2026-12-01T00:00:00Z', boqSealedStatus: 'approved',
        designRevisionId: 'design', designRevisionVersionNumber: 1, customerApprovalId: 'approval',
        baselineContractValue: 100, currentContractValue: 100, authorizedActorRole: 'ADMIN', idempotencyKey: 'key',
      },
      items: [{ boqItemId: 'line', itemName: 'Cabinet', roomZoneName: 'Kitchen', quantity: 2, unit: 'EA',
        carcassMaterial: '', doorFrontMaterial: '', surfaceFinish: '', hardwareSpec: '',
        dimensionsMm: { width: 1, depth: 1, height: 1 }, estimatedProductionHours: 1 }],
    };
    const release = jest.fn<ReturnType<InteriorManufacturingBinding['release']>, Parameters<InteriorManufacturingBinding['release']>>();
    release.mockResolvedValue({ isDuplicate: false, value: {
      id: 'order', tenantId, factoryOrgUnitId: 'factory', orderNumber: 'PO-1', finishedGoodItemId: 'good',
      targetQuantity: 2, uom: 'EA', bomRevisionId: 'bom', status: 'released', lines: [], createdBy: actorUserId,
      createdAt: '2026-12-03T00:00:00Z', releasedAt: '2026-12-03T00:00:01Z',
    } });
    const binding: InteriorManufacturingBinding = {
      tenantId, actorUserId, projectId: 'project', designRevisionId: 'design', boqId: 'boq', contractId: 'contract', boqItemId: 'line',
      actor: { tenantId, userId: actorUserId, factoryOrgUnitId: 'factory', roles: [] },
      command: { idempotencyKey: 'key', orderNumber: 'PO-1', finishedGoodItemId: 'good', targetQuantity: 2, uom: 'EA', bomRevisionId: 'bom', sourceLocationId: 'warehouse' },
      release,
    };
    const adapter = new PlatformManufacturingAdapter(binding);
    await expect(adapter.requestProduction({ ...input, interiorProjectId: 'other-project' })).rejects.toThrow('MANUFACTURING_SOURCE_CONTEXT_MISMATCH');
    expect(release).not.toHaveBeenCalled();
    await expect(adapter.requestProduction(input)).resolves.toMatchObject({ manufacturingProductionOrderId: 'order', status: 'released' });
    expect(release).toHaveBeenCalledWith(binding.actor, binding.command);
  });

  it('fails closed without a canonical Manufacturing actor and persisted BOM context', async () => {
    const adapter = new PlatformManufacturingAdapter();

    await expect(adapter.requestProduction({
      tenantId,
      actorUserId,
      designRevisionId: 'rev-001-approved',
      interiorProjectId: 'proj-001',
      projectCode: 'INT-DUBAI-001',
      requiredByDate: '2026-12-31',
      items: [
        {
          boqItemId: 'boq-item-1',
          itemName: 'Wardrobe Set',
          roomZoneName: 'Master Bedroom',
          quantity: 8,
          unit: 'set',
          carcassMaterial: 'MDF',
          doorFrontMaterial: 'Acrylic',
          surfaceFinish: 'Gloss',
          hardwareSpec: 'Blum',
          dimensionsMm: { width: 2400, depth: 600, height: 2600 },
          estimatedProductionHours: 16,
        },
      ],
    })).rejects.toThrow('MANUFACTURING_AUTHORIZATION_CONTEXT_UNAVAILABLE');
  });

  it('fails closed when no persisted Manufacturing status provider is configured', async () => {
    const adapter = new PlatformManufacturingAdapter();
    await expect(adapter.getProductionStatus({
      tenantId,
      manufacturingProductionOrderId: 'mfg_po_12345',
    })).rejects.toThrow('MANUFACTURING_SERVICE_UNAVAILABLE');
  });
});
