BEGIN;
CREATE TABLE public.manufacturing_interior_releases (
  tenant_id UUID NOT NULL,
  contract_id UUID NOT NULL,
  boq_item_id UUID NOT NULL,
  idempotency_key TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  production_order_id UUID NOT NULL,
  source_snapshot JSONB NOT NULL,
  result JSONB NOT NULL,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, contract_id, boq_item_id),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id,production_order_id) REFERENCES public.manufacturing_production_orders(tenant_id,id)
);
ALTER TABLE public.manufacturing_interior_releases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.manufacturing_interior_releases FROM PUBLIC,anon,authenticated,service_role;

-- Public Manufacturing command. All source quantities and identities are read
-- under actor authorization; any failure rolls back every write in this RPC.
CREATE OR REPLACE FUNCTION public.manufacturing_release_interior_item(
  p_project_id UUID, p_bom_revision_id UUID, p_contract_id UUID,
  p_factory_id UUID, p_source_location_id UUID, p_idempotency_key TEXT
)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_context JSONB;
  v_source JSONB;
  v_tenant UUID;
  v_order UUID := gen_random_uuid();
  v_number TEXT;
  v_hash TEXT;
  v_existing RECORD;
  v_component RECORD;
  v_lot RECORD;
  v_legacy RECORD;
  v_reserved NUMERIC;
  v_required NUMERIC;
  v_remaining NUMERIC;
  v_take NUMERIC;
  v_quantity NUMERIC;
  v_result JSONB;
BEGIN
  IF length(COALESCE(p_idempotency_key,'')) NOT BETWEEN 1 AND 160 THEN
    RAISE EXCEPTION 'MANUFACTURING_IDEMPOTENCY_KEY_INVALID' USING ERRCODE='22023';
  END IF;
  v_tenant := public.interior_actor_tenant();
  IF auth.uid() IS NULL OR v_tenant IS NULL
    OR NOT public.interior_has_permission('interior:production_order:release',v_tenant,p_project_id,NULL)
    OR NOT public.manufacturing_factory_access_allowed(v_tenant,p_factory_id) THEN
    RAISE EXCEPTION 'MANUFACTURING_INTERIOR_RELEASE_DENIED' USING ERRCODE='42501';
  END IF;
  v_hash := md5(jsonb_build_array(p_project_id,p_bom_revision_id,p_contract_id,p_factory_id,p_source_location_id)::TEXT);
  PERFORM pg_advisory_xact_lock(hashtextextended(v_tenant::TEXT || ':interior-production',0));
  SELECT * INTO v_existing FROM public.manufacturing_interior_releases
    WHERE tenant_id=v_tenant AND idempotency_key=p_idempotency_key;
  IF FOUND THEN
    IF v_existing.payload_hash IS DISTINCT FROM v_hash THEN
      RAISE EXCEPTION 'MANUFACTURING_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
    END IF;
    RETURN v_existing.result;
  END IF;
  v_context := public.manufacturing_resolve_interior_release(p_project_id,p_bom_revision_id,p_contract_id,p_factory_id,p_source_location_id);
  v_source := v_context->'source';
  -- Hold the exact source records while validating and releasing the item.
  PERFORM 1 FROM public.interior_contracts WHERE tenant_id=v_tenant AND id=p_contract_id FOR SHARE;
  PERFORM 1 FROM public.interior_quotations WHERE tenant_id=v_tenant AND id=(v_source->>'quotation_id')::UUID FOR SHARE;
  PERFORM 1 FROM public.interior_boqs WHERE tenant_id=v_tenant AND id=(v_source->>'boq_id')::UUID FOR SHARE;
  PERFORM 1 FROM public.interior_boq_items WHERE tenant_id=v_tenant AND id=(v_source->>'boq_item_id')::UUID FOR SHARE;
  PERFORM 1 FROM public.interior_design_revisions WHERE tenant_id=v_tenant AND id=(v_source->>'design_revision_id')::UUID FOR SHARE;
  PERFORM 1 FROM public.interior_customer_approvals WHERE tenant_id=v_tenant AND id=(v_source->>'customer_approval_id')::UUID FOR SHARE;
  v_context := public.manufacturing_resolve_interior_release(p_project_id,p_bom_revision_id,p_contract_id,p_factory_id,p_source_location_id);
  v_source := v_context->'source';
  v_quantity := (v_source->>'quantity')::NUMERIC;
  IF EXISTS (SELECT 1 FROM public.manufacturing_interior_releases
    WHERE tenant_id=v_tenant AND contract_id=p_contract_id AND boq_item_id=(v_source->>'boq_item_id')::UUID) THEN
    RAISE EXCEPTION 'MANUFACTURING_ITEM_ALREADY_RELEASED' USING ERRCODE='23505';
  END IF;
  v_number := 'INT-' || v_order::TEXT;
  INSERT INTO public.manufacturing_production_orders
    (id,tenant_id,factory_org_unit_id,order_number,finished_good_item_id,target_quantity,uom,status,created_by)
    VALUES (v_order,v_tenant,p_factory_id,v_number,v_source->>'finished_good_item_id',v_quantity,v_source->>'unit','draft',auth.uid());
  INSERT INTO public.manufacturing_production_order_lines
    (id,tenant_id,production_order_id,finished_good_item_id,target_quantity,uom)
    VALUES (gen_random_uuid(),v_tenant,v_order,v_source->>'finished_good_item_id',v_quantity,v_source->>'unit');

  IF NOT EXISTS (SELECT 1 FROM public.manufacturing_bom_components WHERE tenant_id=v_tenant AND bom_revision_id=p_bom_revision_id) THEN
    RAISE EXCEPTION 'MANUFACTURING_BOM_EMPTY' USING ERRCODE='23514';
  END IF;
  FOR v_component IN SELECT * FROM public.manufacturing_bom_components
    WHERE tenant_id=v_tenant AND bom_revision_id=p_bom_revision_id ORDER BY component_item_id,id LOOP
    IF NOT EXISTS (SELECT 1 FROM logistics.items item WHERE item.id::TEXT=v_component.component_item_id
      AND item.tenant_id=v_tenant AND item.status='ACTIVE' AND item.base_uom=v_component.uom) THEN
      RAISE EXCEPTION 'MANUFACTURING_COMPONENT_INVALID' USING ERRCODE='23514';
    END IF;
    v_required := round(v_quantity*v_component.quantity_per_unit*(1+COALESCE(v_component.scrap_allowance_percent,0)/100),6);
    IF v_required <= 0 OR v_required::TEXT IN ('NaN','Infinity','-Infinity') THEN
      RAISE EXCEPTION 'MANUFACTURING_REQUIREMENT_INVALID' USING ERRCODE='23514';
    END IF;
    v_remaining := v_required;
    SELECT source.id,source.stock_level,source.unit INTO v_legacy
      FROM logistics.interior_legacy_item_links link
      JOIN public.inventory_items source ON source.id=link.legacy_item_id AND source.tenant_id=link.tenant_id
      WHERE link.tenant_id=v_tenant AND link.item_id::TEXT=v_component.component_item_id
        AND link.location_id=p_source_location_id FOR UPDATE OF source;
    IF FOUND THEN
      IF v_legacy.unit IS DISTINCT FROM v_component.uom THEN
        RAISE EXCEPTION 'MANUFACTURING_COMPONENT_UNIT_MISMATCH' USING ERRCODE='23514';
      END IF;
      SELECT COALESCE(sum(quantity-consumed_quantity),0) INTO v_reserved FROM logistics.production_reservations
        WHERE tenant_id=v_tenant AND item_id::TEXT=v_component.component_item_id AND released_at IS NULL;
      IF v_legacy.stock_level-v_reserved < v_required THEN
        RAISE EXCEPTION 'MANUFACTURING_STOCK_SHORTAGE' USING ERRCODE='23514';
      END IF;
      INSERT INTO logistics.production_reservations
        (tenant_id,production_order_id,item_id,location_id,quantity,created_by)
        VALUES(v_tenant,v_order,v_component.component_item_id::UUID,p_source_location_id,v_required,auth.uid());
      v_remaining := 0;
    ELSE
    FOR v_lot IN SELECT * FROM logistics.inventory stock
      WHERE stock.tenant_id=v_tenant AND stock.item_id::TEXT=v_component.component_item_id
        AND stock.location_id=p_source_location_id AND stock.status='ACTIVE'
        AND (stock.expiry_date IS NULL OR stock.expiry_date>=current_date)
      ORDER BY stock.lot_number NULLS FIRST, stock.serial_number NULLS FIRST, stock.id FOR UPDATE LOOP
      v_take := least(v_remaining,greatest(v_lot.quantity_available,0));
      IF v_take <= 0 THEN CONTINUE; END IF;
      UPDATE logistics.inventory SET quantity_reserved=quantity_reserved+v_take WHERE id=v_lot.id AND tenant_id=v_tenant;
      INSERT INTO logistics.production_reservations
        (tenant_id,production_order_id,item_id,location_id,lot_number,serial_number,quantity,created_by)
        VALUES (v_tenant,v_order,v_lot.item_id,p_source_location_id,v_lot.lot_number,v_lot.serial_number,v_take,auth.uid());
      v_remaining := v_remaining-v_take;
      EXIT WHEN v_remaining=0;
    END LOOP;
    END IF;
    IF v_remaining>0 THEN RAISE EXCEPTION 'MANUFACTURING_STOCK_SHORTAGE' USING ERRCODE='23514'; END IF;
    INSERT INTO public.manufacturing_material_requirements
      (id,tenant_id,production_order_id,bom_revision_id,component_item_id,source_location_id,required_quantity,available_quantity,status,checked_at)
      VALUES (gen_random_uuid(),v_tenant,v_order,p_bom_revision_id,v_component.component_item_id,p_source_location_id,v_required,NULL,'available',now());
  END LOOP;
  UPDATE public.manufacturing_production_orders SET status='released',bom_revision_id=p_bom_revision_id,released_by=auth.uid(),released_at=now()
    WHERE id=v_order AND tenant_id=v_tenant;
  v_result := jsonb_build_object('manufacturingProductionOrderId',v_order,'manufacturingOrderNumber',v_number,'status','released','requestedAt',now());
  INSERT INTO public.manufacturing_interior_releases
    (tenant_id,contract_id,boq_item_id,idempotency_key,payload_hash,production_order_id,source_snapshot,result,created_by)
    VALUES (v_tenant,p_contract_id,(v_source->>'boq_item_id')::UUID,p_idempotency_key,v_hash,v_order,v_context,v_result,auth.uid());
  INSERT INTO public.interior_production_invalidations(tenant_id,project_id) VALUES(v_tenant,p_project_id)
    ON CONFLICT(project_id) DO UPDATE SET revision=interior_production_invalidations.revision+1;
  RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.manufacturing_release_interior_item(UUID,UUID,UUID,UUID,UUID,TEXT) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.manufacturing_release_interior_item(UUID,UUID,UUID,UUID,UUID,TEXT) TO authenticated;
COMMIT;
