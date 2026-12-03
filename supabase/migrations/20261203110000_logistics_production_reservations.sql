-- Reservation ledger for production material. Issuance integration remains closed
-- until consumption and reservation release are performed in one transaction.
BEGIN;
CREATE TABLE logistics.production_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  production_order_id UUID NOT NULL,
  item_id UUID NOT NULL,
  location_id UUID NOT NULL,
  lot_number TEXT,
  serial_number TEXT,
  quantity NUMERIC NOT NULL CHECK (quantity > 0 AND quantity::text NOT IN ('NaN', 'Infinity', '-Infinity')),
  consumed_quantity NUMERIC NOT NULL DEFAULT 0 CHECK (consumed_quantity >= 0 AND consumed_quantity <= quantity),
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  released_at TIMESTAMPTZ,
  CONSTRAINT production_reservations_order_tenant_fk FOREIGN KEY (tenant_id, production_order_id)
    REFERENCES public.manufacturing_production_orders(tenant_id, id),
  CONSTRAINT production_reservations_item_fk FOREIGN KEY (item_id) REFERENCES logistics.items(id),
  CONSTRAINT production_reservations_location_fk FOREIGN KEY (location_id) REFERENCES logistics.locations(id)
);
-- zero-downtime: allow blocking-index - The reservation ledger is created empty in this migration.
CREATE INDEX production_reservations_order_idx ON logistics.production_reservations (tenant_id, production_order_id);
ALTER TABLE logistics.production_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON logistics.production_reservations FROM PUBLIC, anon, authenticated;
COMMIT;
