export interface InteriorProductionReleaseError {
  error: string;
  status: number;
}

const releaseErrors: ReadonlyArray<{ marker: string; error: string; status: number }> = [
  { marker: 'INTERIOR_PAYMENT_GATE_EXCEPTION_REQUIRED', error: 'INTERIOR_PAYMENT_GATE_EXCEPTION_REQUIRED', status: 422 },
  { marker: 'INTERIOR_PAYMENT_EXCEPTION_NOT_APPROVED_OR_SOURCE_MISMATCH', error: 'INTERIOR_PAYMENT_EXCEPTION_SOURCE_MISMATCH', status: 422 },
  { marker: 'MANUFACTURING_BOQ_SNAPSHOT_UNSEALED', error: 'INTERIOR_PRODUCTION_BOQ_SNAPSHOT_UNSEALED', status: 422 },
  { marker: 'MANUFACTURING_APPROVED_SOURCE_CHAIN_REQUIRED', error: 'INTERIOR_PRODUCTION_SOURCE_CHAIN_INCOMPLETE', status: 422 },
  { marker: 'MANUFACTURING_INTERIOR_DESIGN_ASSETS_REQUIRED', error: 'INTERIOR_PRODUCTION_DESIGN_ASSETS_REQUIRED', status: 422 },
  { marker: 'MANUFACTURING_INTERIOR_ADDENDUM_EVIDENCE_REQUIRED', error: 'INTERIOR_PRODUCTION_ADDENDUM_EVIDENCE_REQUIRED', status: 422 },
  { marker: 'MANUFACTURING_FINISHED_GOOD_SOURCE_MISMATCH', error: 'INTERIOR_PRODUCTION_FINISHED_GOOD_SOURCE_MISMATCH', status: 422 },
  { marker: 'INTERIOR_BOM_FINISHED_GOOD_SOURCE_MISMATCH', error: 'INTERIOR_PRODUCTION_FINISHED_GOOD_SOURCE_MISMATCH', status: 422 },
  { marker: 'MANUFACTURING_BOM_EMPTY', error: 'INTERIOR_PRODUCTION_BOM_EMPTY', status: 422 },
  { marker: 'MANUFACTURING_COMPONENT_INVALID', error: 'INTERIOR_PRODUCTION_COMPONENT_INVALID', status: 422 },
  { marker: 'MANUFACTURING_COMPONENT_UNIT_MISMATCH', error: 'INTERIOR_PRODUCTION_COMPONENT_UNIT_MISMATCH', status: 422 },
  { marker: 'MANUFACTURING_REQUIREMENT_INVALID', error: 'INTERIOR_PRODUCTION_REQUIREMENT_INVALID', status: 422 },
  { marker: 'MANUFACTURING_ITEM_QUANTITY_OR_UNIT_INVALID', error: 'INTERIOR_PRODUCTION_ITEM_QUANTITY_OR_UNIT_INVALID', status: 422 },
  { marker: 'MANUFACTURING_STOCK_SHORTAGE', error: 'INTERIOR_PRODUCTION_STOCK_SHORTAGE', status: 422 },
  { marker: 'MANUFACTURING_STOCK_BALANCE_INVALID', error: 'INTERIOR_PRODUCTION_STOCK_BALANCE_INVALID', status: 422 },
  { marker: 'MANUFACTURING_SERIAL_QUANTITY_INVALID', error: 'INTERIOR_PRODUCTION_SERIAL_QUANTITY_INVALID', status: 422 },
  { marker: 'MANUFACTURING_FACTORY_OR_WAREHOUSE_DENIED', error: 'INTERIOR_PRODUCTION_FACTORY_OR_WAREHOUSE_DENIED', status: 403 },
  { marker: 'MANUFACTURING_INTERIOR_RELEASE_DENIED', error: 'INTERIOR_PERMISSION_DENIED', status: 403 },
  { marker: 'INTERIOR_PAYMENT_EXCEPTION_CONSUMPTION_CONFLICT', error: 'INTERIOR_PRODUCTION_RELEASE_CONFLICT', status: 409 },
  { marker: 'MANUFACTURING_IDEMPOTENCY_CONFLICT', error: 'INTERIOR_PRODUCTION_RELEASE_CONFLICT', status: 409 },
  { marker: 'MANUFACTURING_ITEM_ALREADY_RELEASED', error: 'INTERIOR_PRODUCTION_RELEASE_CONFLICT', status: 409 },
  { marker: 'MANUFACTURING_IDEMPOTENCY_KEY_INVALID', error: 'INTERIOR_PRODUCTION_RELEASE_INPUT_INVALID', status: 400 },
];

/** Translate only known database guard markers; never return raw database text to clients. */
export function mapInteriorProductionReleaseError(
  code: string | undefined,
  message: string | undefined,
): InteriorProductionReleaseError {
  const text = message ?? '';
  const marker = releaseErrors.find((candidate) => text.includes(candidate.marker));
  if (marker) return { error: marker.error, status: marker.status };
  if (code === '42501') return { error: 'INTERIOR_PERMISSION_DENIED', status: 403 };
  if (code === '23505') return { error: 'INTERIOR_PRODUCTION_RELEASE_CONFLICT', status: 409 };
  if (code === '23514' || code === '22023') {
    return { error: 'INTERIOR_PRODUCTION_SOURCE_OR_STOCK_INVALID', status: 422 };
  }
  return { error: 'INTERIOR_MANUFACTURING_UNAVAILABLE', status: 503 };
}
