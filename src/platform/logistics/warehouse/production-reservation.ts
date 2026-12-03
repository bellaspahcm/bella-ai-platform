/** The caller owns the transaction and must commit the order and reservations together. */
export interface ReservationTransaction {
  query<T extends Record<string, unknown> = Record<string, unknown>>(sql: string, values: readonly unknown[]): Promise<{ rows: T[] }>;
}

export interface ProductionReservationRequest {
  tenantId: string;
  actorId: string;
  orderId: string;
  itemId: string;
  locationId: string;
  quantity: number;
}

interface InventoryLot extends Record<string, unknown> {
  lot_number: string | null;
  serial_number: string | null;
  quantity_available: string | number;
}

/** Reserve specific inventory rows. Throws on shortage so the caller rolls back. */
export async function reserveProductionMaterial(tx: ReservationTransaction, request: ProductionReservationRequest): Promise<void> {
  if (!Number.isFinite(request.quantity) || request.quantity <= 0) throw new Error('RESERVATION_QUANTITY_INVALID');
  const rows = await tx.query<InventoryLot>(`
    SELECT lot_number, serial_number, quantity_available
    FROM logistics.inventory
    WHERE tenant_id = $1 AND item_id = $2 AND location_id = $3
    ORDER BY lot_number NULLS FIRST, serial_number NULLS FIRST
    FOR UPDATE
  `, [request.tenantId, request.itemId, request.locationId]);
  let remaining = request.quantity;
  for (const row of rows.rows) {
    const available = Number(row.quantity_available);
    if (!Number.isFinite(available) || available < 0) throw new Error('RESERVATION_BALANCE_INVALID');
    const amount = Math.min(remaining, available);
    if (amount <= 0) continue;
    const updated = await tx.query(`
      UPDATE logistics.inventory SET quantity_reserved = quantity_reserved + $6
      WHERE tenant_id = $1 AND item_id = $2 AND location_id = $3
        AND lot_number IS NOT DISTINCT FROM $4 AND serial_number IS NOT DISTINCT FROM $5
        AND quantity_available >= $6
      RETURNING item_id
    `, [request.tenantId, request.itemId, request.locationId, row.lot_number, row.serial_number, amount]);
    if (updated.rows.length !== 1) throw new Error('RESERVATION_INVENTORY_CONFLICT');
    await tx.query(`
      INSERT INTO logistics.production_reservations
        (tenant_id, production_order_id, item_id, location_id, lot_number, serial_number, quantity, created_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    `, [request.tenantId, request.orderId, request.itemId, request.locationId, row.lot_number, row.serial_number, amount, request.actorId]);
    remaining -= amount;
    if (remaining <= 0) return;
  }
  throw new Error('RESERVATION_INSUFFICIENT_STOCK');
}

/** Consume reservations for one lot inside the stock-out transaction. */
export async function consumeProductionReservation(
  tx: ReservationTransaction,
  request: ProductionReservationRequest & { lotNumber: string | null; serialNumber: string | null },
): Promise<void> {
  if (!Number.isFinite(request.quantity) || request.quantity <= 0) throw new Error('RESERVATION_QUANTITY_INVALID');
  const result = await tx.query<{ id: string; remaining: string | number }>(`
    SELECT id, quantity - consumed_quantity AS remaining
    FROM logistics.production_reservations
    WHERE tenant_id = $1 AND production_order_id = $2 AND item_id = $3 AND location_id = $4
      AND lot_number IS NOT DISTINCT FROM $5 AND serial_number IS NOT DISTINCT FROM $6
      AND released_at IS NULL AND consumed_quantity < quantity
    ORDER BY created_at, id FOR UPDATE
  `, [request.tenantId, request.orderId, request.itemId, request.locationId, request.lotNumber, request.serialNumber]);
  let remaining = request.quantity;
  for (const reservation of result.rows) {
    const available = Number(reservation.remaining);
    if (!Number.isFinite(available) || available <= 0) throw new Error('RESERVATION_BALANCE_INVALID');
    const amount = Math.min(remaining, available);
    const updated = await tx.query(`UPDATE logistics.production_reservations
      SET consumed_quantity = consumed_quantity + $3
      WHERE tenant_id = $1 AND id = $2 AND released_at IS NULL AND consumed_quantity + $3 <= quantity
      RETURNING id`, [request.tenantId, reservation.id, amount]);
    if (updated.rows.length !== 1) throw new Error('RESERVATION_CONFLICT');
    remaining -= amount;
    if (remaining <= 0) break;
  }
  if (remaining > 0) throw new Error('RESERVATION_INSUFFICIENT');
  const updated = await tx.query(`UPDATE logistics.inventory
    SET quantity_reserved = quantity_reserved - $6
    WHERE tenant_id = $1 AND item_id = $2 AND location_id = $3
      AND lot_number IS NOT DISTINCT FROM $4 AND serial_number IS NOT DISTINCT FROM $5
      AND quantity_reserved >= $6 RETURNING item_id`,
  [request.tenantId, request.itemId, request.locationId, request.lotNumber, request.serialNumber, request.quantity]);
  if (updated.rows.length !== 1) throw new Error('RESERVATION_INVENTORY_CONFLICT');
}
