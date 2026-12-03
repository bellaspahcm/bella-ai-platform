BEGIN;
CREATE TABLE logistics.interior_stock_commands (
  tenant_id UUID NOT NULL,
  actor_id UUID NOT NULL,
  command_key TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  result JSONB NOT NULL,
  PRIMARY KEY(tenant_id,actor_id,command_key)
);
ALTER TABLE logistics.interior_stock_commands ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON logistics.interior_stock_commands FROM PUBLIC,anon,authenticated,service_role;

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
  IF NOT FOUND THEN RAISE EXCEPTION 'INVENTORY_SOURCE_NOT_FOUND' USING ERRCODE='23514'; END IF;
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
REVOKE ALL ON FUNCTION public.logistics_change_interior_legacy_stock(UUID,NUMERIC,NUMERIC,TEXT,TEXT,UUID) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.logistics_change_interior_legacy_stock(UUID,NUMERIC,NUMERIC,TEXT,TEXT,UUID) TO authenticated;
COMMIT;
