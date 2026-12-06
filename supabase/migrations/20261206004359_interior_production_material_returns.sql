BEGIN;

-- Order-bound return to the existing stock source. The quantity remains reserved
-- for this order until re-issued or explicitly released by completion/cancellation.
CREATE OR REPLACE FUNCTION public.logistics_return_interior_production_material(
  p_project_id UUID,p_order_id UUID,p_item_id UUID,p_quantity NUMERIC,p_notes TEXT,p_command_key TEXT
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_tenant UUID:=public.interior_actor_tenant(); v_link RECORD; v_order RECORD;
  v_item RECORD; v_res RECORD; v_existing RECORD; v_hash TEXT; v_remaining NUMERIC;
  v_take NUMERIC; v_log UUID; v_result JSONB;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL OR NOT public.interior_has_permission('interior:production:update',v_tenant,p_project_id,NULL) THEN
    RAISE EXCEPTION 'INVENTORY_PRODUCTION_RETURN_DENIED' USING ERRCODE='42501';
  END IF;
  IF p_quantity IS NULL OR p_quantity<=0 OR p_quantity::TEXT IN ('NaN','Infinity','-Infinity')
    OR length(COALESCE(p_command_key,'')) NOT BETWEEN 1 AND 160 OR length(COALESCE(p_notes,''))>2000 THEN
    RAISE EXCEPTION 'INVENTORY_RETURN_INPUT_INVALID' USING ERRCODE='22023';
  END IF;
  SELECT po.* INTO v_order FROM public.manufacturing_production_orders po
    JOIN public.manufacturing_interior_releases r ON r.tenant_id=po.tenant_id AND r.production_order_id=po.id
    WHERE po.id=p_order_id AND po.tenant_id=v_tenant AND (r.source_snapshot #>> '{source,project_id}')::UUID=p_project_id
      AND public.manufacturing_factory_access_allowed(v_tenant,po.factory_org_unit_id) FOR SHARE OF po;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVENTORY_RETURN_ORDER_NOT_FOUND' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_link FROM logistics.interior_legacy_item_links WHERE tenant_id=v_tenant AND legacy_item_id=p_item_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVENTORY_RETURN_SOURCE_NOT_FOUND' USING ERRCODE='23514'; END IF;
  SELECT * INTO v_item FROM public.inventory_items WHERE tenant_id=v_tenant AND id=p_item_id FOR UPDATE;
  IF NOT FOUND OR v_item.stock_level IS NULL OR v_item.stock_level<0 OR v_item.stock_level::TEXT IN ('NaN','Infinity','-Infinity') THEN
    RAISE EXCEPTION 'INVENTORY_RETURN_SOURCE_INVALID' USING ERRCODE='23514';
  END IF;
  v_hash:=md5(jsonb_build_array('production_return',p_project_id,p_order_id,p_item_id,p_quantity,p_notes)::TEXT);
  SELECT * INTO v_existing FROM logistics.interior_stock_commands WHERE tenant_id=v_tenant AND actor_id=auth.uid() AND command_key=p_command_key;
  IF FOUND THEN
    IF v_existing.payload_hash IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'INVENTORY_COMMAND_CONFLICT' USING ERRCODE='23505'; END IF;
    RETURN v_existing.result;
  END IF;
  IF v_order.status NOT IN ('released','in_progress') THEN RAISE EXCEPTION 'INVENTORY_RETURN_ORDER_CLOSED' USING ERRCODE='23514'; END IF;
  v_remaining:=p_quantity;
  FOR v_res IN SELECT * FROM logistics.production_reservations
    WHERE tenant_id=v_tenant AND production_order_id=p_order_id AND item_id=v_link.item_id AND location_id=v_link.location_id
      AND released_at IS NULL AND consumed_quantity>0 ORDER BY id FOR UPDATE LOOP
    v_take:=least(v_remaining,v_res.consumed_quantity);
    UPDATE logistics.production_reservations SET consumed_quantity=consumed_quantity-v_take WHERE id=v_res.id AND tenant_id=v_tenant;
    v_remaining:=v_remaining-v_take;
    EXIT WHEN v_remaining=0;
  END LOOP;
  IF v_remaining>0 THEN RAISE EXCEPTION 'INVENTORY_RETURN_EXCEEDS_ISSUED' USING ERRCODE='23514'; END IF;
  UPDATE public.inventory_items SET stock_level=stock_level+p_quantity WHERE id=p_item_id AND tenant_id=v_tenant;
  INSERT INTO public.inventory_logs(tenant_id,item_id,change_amount,reason,notes,created_by,accounting_metadata)
    VALUES(v_tenant,p_item_id,p_quantity,'production_return',p_notes,auth.uid(),jsonb_build_object(
      'production_order_id',p_order_id,'unit_price',v_item.price_per_unit,'total_value',p_quantity*COALESCE(v_item.price_per_unit,0))) RETURNING id INTO v_log;
  v_result:=jsonb_build_object('handled',true,'newStock',v_item.stock_level+p_quantity,'itemId',p_item_id,'movementId',v_log);
  INSERT INTO logistics.interior_stock_commands VALUES(v_tenant,auth.uid(),p_command_key,v_hash,v_result);
  INSERT INTO public.interior_production_invalidations(tenant_id,project_id) VALUES(v_tenant,p_project_id)
    ON CONFLICT(project_id) DO UPDATE SET revision=interior_production_invalidations.revision+1;
  RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.logistics_return_interior_production_material(UUID,UUID,UUID,NUMERIC,TEXT,TEXT) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.logistics_return_interior_production_material(UUID,UUID,UUID,NUMERIC,TEXT,TEXT) TO authenticated;

COMMIT;
