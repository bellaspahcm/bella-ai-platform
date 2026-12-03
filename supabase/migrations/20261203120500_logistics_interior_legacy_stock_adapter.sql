-- Preserve inventory_items as the sole stock source for explicitly linked items.
BEGIN;
CREATE TABLE logistics.interior_legacy_item_links (
  tenant_id UUID NOT NULL REFERENCES public.tenants(id),
  item_id UUID PRIMARY KEY REFERENCES logistics.items(id),
  legacy_item_id UUID NOT NULL REFERENCES public.inventory_items(id),
  location_id UUID NOT NULL REFERENCES logistics.locations(id),
  created_by UUID NOT NULL REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,legacy_item_id)
);
ALTER TABLE logistics.interior_legacy_item_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON logistics.interior_legacy_item_links FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.logistics_link_interior_inventory_item(p_item_id UUID,p_location_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_tenant UUID := public.interior_actor_tenant();
  v_item RECORD;
  v_link RECORD;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL OR NOT public.interior_has_permission('interior:branch:manage',v_tenant,NULL,NULL) THEN
    RAISE EXCEPTION 'INVENTORY_LINK_DENIED' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM logistics.locations WHERE id=p_location_id AND tenant_id=v_tenant AND location_type='WAREHOUSE' AND status='ACTIVE') THEN
    RAISE EXCEPTION 'INVENTORY_WAREHOUSE_INVALID' USING ERRCODE='23514';
  END IF;
  SELECT * INTO v_item FROM public.inventory_items WHERE id=p_item_id AND tenant_id=v_tenant FOR UPDATE;
  IF NOT FOUND OR length(btrim(COALESCE(v_item.sku,'')))=0 OR length(btrim(COALESCE(v_item.unit,'')))=0 THEN
    RAISE EXCEPTION 'INVENTORY_ITEM_INVALID' USING ERRCODE='23514';
  END IF;
  SELECT * INTO v_link FROM logistics.interior_legacy_item_links WHERE legacy_item_id=p_item_id AND tenant_id=v_tenant;
  IF FOUND THEN
    IF v_link.location_id IS DISTINCT FROM p_location_id THEN
      RAISE EXCEPTION 'INVENTORY_ITEM_ALREADY_LINKED_TO_WAREHOUSE' USING ERRCODE='23505';
    END IF;
    RETURN jsonb_build_object('itemId',v_link.item_id,'source','inventory_items');
  END IF;
  -- Retain exact source identity. A matching name/SKU is never used to merge.
  IF EXISTS (SELECT 1 FROM logistics.items WHERE id=p_item_id OR (tenant_id=v_tenant AND sku_code=v_item.sku)) THEN
    RAISE EXCEPTION 'INVENTORY_CATALOGUE_IDENTITY_CONFLICT' USING ERRCODE='23505';
  END IF;
  INSERT INTO logistics.items(id,tenant_id,sku_code,name,type,category,base_uom,status,created_by)
    VALUES(p_item_id,v_tenant,v_item.sku,v_item.name,'GOODS','raw_material',v_item.unit,'ACTIVE',auth.uid());
  INSERT INTO logistics.interior_legacy_item_links(tenant_id,item_id,legacy_item_id,location_id,created_by)
    VALUES(v_tenant,p_item_id,p_item_id,p_location_id,auth.uid());
  RETURN jsonb_build_object('itemId',p_item_id,'source','inventory_items');
END $$;

-- Every existing stock writer locks this source row. Prevent generic stock
-- reductions from taking quantities held for production, including Data API.
CREATE OR REPLACE FUNCTION logistics.guard_interior_legacy_stock()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_link RECORD; v_reserved NUMERIC;
BEGIN
  SELECT * INTO v_link FROM logistics.interior_legacy_item_links WHERE legacy_item_id=OLD.id AND tenant_id=OLD.tenant_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.unit IS DISTINCT FROM OLD.unit THEN
    RAISE EXCEPTION 'LINKED_INVENTORY_IDENTITY_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  SELECT COALESCE(sum(quantity-consumed_quantity),0) INTO v_reserved FROM logistics.production_reservations
    WHERE tenant_id=OLD.tenant_id AND item_id=v_link.item_id AND released_at IS NULL;
  IF NEW.stock_level::TEXT IN ('NaN','Infinity','-Infinity') OR NEW.stock_level < v_reserved THEN RAISE EXCEPTION 'INVENTORY_RESERVED_FOR_PRODUCTION' USING ERRCODE='23514'; END IF;
  UPDATE logistics.items SET name=NEW.name,sku_code=NEW.sku WHERE id=v_link.item_id AND tenant_id=OLD.tenant_id;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_interior_legacy_stock BEFORE UPDATE ON public.inventory_items
  FOR EACH ROW EXECUTE FUNCTION logistics.guard_interior_legacy_stock();

CREATE OR REPLACE FUNCTION logistics.guard_legacy_source_exclusivity()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM logistics.interior_legacy_item_links WHERE item_id=NEW.item_id AND tenant_id=NEW.tenant_id) THEN
    RAISE EXCEPTION 'INVENTORY_USES_LEGACY_SOURCE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_legacy_source_exclusivity BEFORE INSERT OR UPDATE ON logistics.inventory
  FOR EACH ROW EXECUTE FUNCTION logistics.guard_legacy_source_exclusivity();

REVOKE ALL ON FUNCTION public.logistics_link_interior_inventory_item(UUID,UUID) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.logistics_link_interior_inventory_item(UUID,UUID) TO authenticated;
REVOKE ALL ON FUNCTION logistics.guard_interior_legacy_stock() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION logistics.guard_legacy_source_exclusivity() FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
