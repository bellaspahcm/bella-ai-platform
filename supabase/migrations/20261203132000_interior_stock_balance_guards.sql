-- Reject invalid source balances before reservation or movement.
BEGIN;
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
  IF NOT FOUND OR v_item.stock_level IS NULL OR v_item.stock_level<0 OR v_item.stock_level::TEXT IN ('NaN','Infinity','-Infinity') OR length(btrim(COALESCE(v_item.sku,'')))=0 OR length(btrim(COALESCE(v_item.unit,'')))=0 THEN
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
    VALUES(p_item_id,v_tenant,v_item.sku,v_item.name,'GOODS','raw_material',logistics.interior_source_uom(v_item.unit),'ACTIVE',auth.uid());
  INSERT INTO logistics.interior_legacy_item_links(tenant_id,item_id,legacy_item_id,location_id,created_by)
    VALUES(v_tenant,p_item_id,p_item_id,p_location_id,auth.uid());
  RETURN jsonb_build_object('itemId',p_item_id,'source','inventory_items');
END $$;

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
  IF NEW.stock_level IS NULL OR NEW.stock_level::TEXT IN ('NaN','Infinity','-Infinity') OR NEW.stock_level < v_reserved THEN RAISE EXCEPTION 'INVENTORY_RESERVED_FOR_PRODUCTION' USING ERRCODE='23514'; END IF;
  UPDATE logistics.items SET name=NEW.name,sku_code=NEW.sku WHERE id=v_link.item_id AND tenant_id=OLD.tenant_id;
  RETURN NEW;
END $$;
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
      AND item.tenant_id=v_tenant AND item.status='ACTIVE' AND logistics.interior_item_source_unit(item.id,item.tenant_id)=v_component.uom) THEN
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
      IF v_legacy.stock_level IS NULL OR v_legacy.stock_level<0 OR v_legacy.stock_level::TEXT IN ('NaN','Infinity','-Infinity') THEN
        RAISE EXCEPTION 'MANUFACTURING_STOCK_BALANCE_INVALID' USING ERRCODE='23514';
      END IF;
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
      IF v_lot.quantity_available IS NULL OR v_lot.quantity_available<0 OR v_lot.quantity_available::TEXT IN ('NaN','Infinity','-Infinity') THEN
        RAISE EXCEPTION 'MANUFACTURING_STOCK_BALANCE_INVALID' USING ERRCODE='23514';
      END IF;
      v_take := least(v_remaining,v_lot.quantity_available);
      IF v_lot.serial_number IS NOT NULL AND (v_take>1 OR v_take<>trunc(v_take)) THEN
        RAISE EXCEPTION 'MANUFACTURING_SERIAL_QUANTITY_INVALID' USING ERRCODE='23514';
      END IF;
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
CREATE OR REPLACE FUNCTION public.logistics_change_interior_legacy_stock(
  p_item_id UUID,p_change NUMERIC,p_unit_price NUMERIC,p_notes TEXT,p_command_key TEXT,p_order_id UUID DEFAULT NULL
)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_tenant UUID := public.interior_actor_tenant();
  v_link RECORD; v_item RECORD; v_order RECORD; v_reservation RECORD;
  v_hash TEXT; v_existing RECORD; v_result JSONB;
  v_reserved NUMERIC; v_remaining NUMERIC; v_take NUMERIC; v_price NUMERIC;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'INVENTORY_ACTOR_REQUIRED' USING ERRCODE='42501'; END IF;
  IF v_tenant IS NULL THEN RETURN jsonb_build_object('handled',false); END IF;
  SELECT * INTO v_link FROM logistics.interior_legacy_item_links WHERE tenant_id=v_tenant AND legacy_item_id=p_item_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('handled',false); END IF;
  IF p_change IS NULL OR p_change=0 OR p_change::TEXT IN ('NaN','Infinity','-Infinity')
    OR length(COALESCE(p_command_key,'')) NOT BETWEEN 1 AND 160 OR length(COALESCE(p_notes,''))>2000
    OR (p_unit_price IS NOT NULL AND (p_unit_price<0 OR p_unit_price::TEXT IN ('NaN','Infinity','-Infinity'))) THEN
    RAISE EXCEPTION 'INVENTORY_MOVEMENT_INVALID' USING ERRCODE='22023';
  END IF;
  IF p_order_id IS NOT NULL THEN
    SELECT po.*, (release.source_snapshot #>> '{source,project_id}')::UUID AS project_id INTO v_order
    FROM public.manufacturing_production_orders po JOIN public.manufacturing_interior_releases release
      ON release.tenant_id=po.tenant_id AND release.production_order_id=po.id
    WHERE po.id=p_order_id AND po.tenant_id=v_tenant AND po.status IN ('released','in_progress');
    IF NOT FOUND OR p_change>=0 OR NOT public.interior_has_permission('interior:production:update',v_tenant,v_order.project_id,NULL)
      OR NOT public.manufacturing_factory_access_allowed(v_tenant,v_order.factory_org_unit_id) THEN
      RAISE EXCEPTION 'INVENTORY_PRODUCTION_ISSUE_DENIED' USING ERRCODE='42501';
    END IF;
  ELSIF NOT public.interior_has_permission('interior:production:update',v_tenant,NULL,NULL) THEN
    RAISE EXCEPTION 'INVENTORY_MOVEMENT_DENIED' USING ERRCODE='42501';
  END IF;

  -- Lock the single existing stock source before inspecting reservations.
  SELECT * INTO v_item FROM public.inventory_items WHERE tenant_id=v_tenant AND id=p_item_id FOR UPDATE;
  IF NOT FOUND OR v_item.stock_level IS NULL OR v_item.stock_level<0 OR v_item.stock_level::TEXT IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'INVENTORY_SOURCE_NOT_FOUND' USING ERRCODE='23514'; END IF;
  v_hash := md5(jsonb_build_array(p_item_id,p_change,p_unit_price,p_notes,p_order_id)::TEXT);
  SELECT * INTO v_existing FROM logistics.interior_stock_commands
    WHERE tenant_id=v_tenant AND actor_id=auth.uid() AND command_key=p_command_key;
  IF FOUND THEN
    IF v_existing.payload_hash IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'INVENTORY_COMMAND_CONFLICT' USING ERRCODE='23505'; END IF;
    RETURN v_existing.result;
  END IF;

  IF p_order_id IS NOT NULL THEN
    v_remaining := -p_change;
    FOR v_reservation IN SELECT * FROM logistics.production_reservations
      WHERE tenant_id=v_tenant AND production_order_id=p_order_id AND item_id=v_link.item_id
        AND location_id=v_link.location_id AND released_at IS NULL AND consumed_quantity<quantity
      ORDER BY id FOR UPDATE LOOP
      v_take := least(v_remaining,v_reservation.quantity-v_reservation.consumed_quantity);
      UPDATE logistics.production_reservations SET consumed_quantity=consumed_quantity+v_take WHERE id=v_reservation.id;
      v_remaining := v_remaining-v_take;
      EXIT WHEN v_remaining=0;
    END LOOP;
    IF v_remaining>0 THEN RAISE EXCEPTION 'INVENTORY_ORDER_RESERVATION_SHORTAGE' USING ERRCODE='23514'; END IF;
  END IF;
  SELECT COALESCE(sum(quantity-consumed_quantity),0) INTO v_reserved FROM logistics.production_reservations
    WHERE tenant_id=v_tenant AND item_id=v_link.item_id AND released_at IS NULL;
  IF v_item.stock_level+p_change<0 OR v_item.stock_level+p_change<v_reserved THEN
    RAISE EXCEPTION 'INVENTORY_AVAILABLE_STOCK_SHORTAGE' USING ERRCODE='23514';
  END IF;
  v_price := v_item.price_per_unit;
  IF p_change>0 AND p_unit_price IS NOT NULL THEN
    v_price := (greatest(v_item.stock_level,0)*COALESCE(v_item.price_per_unit,0)+p_change*p_unit_price)/(greatest(v_item.stock_level,0)+p_change);
  END IF;
  UPDATE public.inventory_items SET stock_level=stock_level+p_change,price_per_unit=v_price WHERE id=p_item_id AND tenant_id=v_tenant;
  INSERT INTO public.inventory_logs(tenant_id,item_id,change_amount,reason,notes,created_by,accounting_metadata)
    VALUES(v_tenant,p_item_id,p_change,CASE WHEN p_order_id IS NOT NULL THEN 'production_consumption' WHEN p_change>0 THEN 'restock' ELSE 'session_consumption' END,
      p_notes,auth.uid(),jsonb_build_object('unit_price',CASE WHEN p_change>0 THEN COALESCE(p_unit_price,v_item.price_per_unit) ELSE v_item.price_per_unit END,
        'total_value',abs(p_change)*COALESCE(CASE WHEN p_change>0 THEN p_unit_price ELSE v_item.price_per_unit END,v_item.price_per_unit,0),
        'production_order_id',p_order_id));
  v_result := jsonb_build_object('handled',true,'newStock',v_item.stock_level+p_change,'itemId',p_item_id);
  INSERT INTO logistics.interior_stock_commands VALUES(v_tenant,auth.uid(),p_command_key,v_hash,v_result);
  IF p_order_id IS NOT NULL THEN
    INSERT INTO public.interior_production_invalidations(tenant_id,project_id) VALUES(v_tenant,v_order.project_id)
      ON CONFLICT(project_id) DO UPDATE SET revision=interior_production_invalidations.revision+1;
  END IF;
  RETURN v_result;
END $$;
COMMIT;
