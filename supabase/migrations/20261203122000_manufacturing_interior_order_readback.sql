BEGIN;
CREATE OR REPLACE FUNCTION public.manufacturing_list_interior_orders(p_project_id UUID,p_after_id UUID DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_tenant UUID:=public.interior_actor_tenant(); v_orders JSONB; v_items JSONB;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL OR NOT public.interior_has_permission('interior:production:read',v_tenant,p_project_id,NULL) THEN
    RAISE EXCEPTION 'MANUFACTURING_ORDER_READ_DENIED' USING ERRCODE='42501';
  END IF;
  WITH selected AS (
    SELECT po.*,release.source_snapshot FROM public.manufacturing_production_orders po
    JOIN public.manufacturing_interior_releases release ON release.tenant_id=po.tenant_id AND release.production_order_id=po.id
    WHERE po.tenant_id=v_tenant AND (release.source_snapshot #>> '{source,project_id}')::UUID=p_project_id
      AND (p_after_id IS NULL OR po.id>p_after_id)
      AND public.manufacturing_factory_access_allowed(po.tenant_id,po.factory_org_unit_id)
    ORDER BY po.id LIMIT 250
  ) SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id',po.id,'tenant_id',po.tenant_id,'project_id',p_project_id,'order_number',po.order_number,
    'status',CASE po.status WHEN 'released' THEN 'order_released' WHEN 'in_progress' THEN 'in_production' WHEN 'completed' THEN 'manufacturing_completed' WHEN 'cancelled' THEN 'cancelled' ELSE 'unknown' END,
    'created_at',po.created_at,'created_by_name',actor.full_name,'completed_at',to_jsonb(po)->>'completed_at',
    'manufacturing_status',po.status,'factory_id',po.factory_org_unit_id,
    'boq_item_id',po.source_snapshot #>> '{source,boq_item_id}'
  ) ORDER BY po.id),'[]'::JSONB) INTO v_orders FROM selected po LEFT JOIN public.users actor ON actor.id=po.created_by AND actor.tenant_id=po.tenant_id;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',line.id,'tenant_id',line.tenant_id,'production_order_id',line.production_order_id,
    'item_name',item.item_name,'room_zone_name',item.room_zone_name,'current_stage',NULL)),'[]'::JSONB) INTO v_items
    FROM jsonb_array_elements(v_orders) selected
    JOIN public.manufacturing_production_order_lines line ON line.production_order_id=(selected->>'id')::UUID AND line.tenant_id=v_tenant
    JOIN public.interior_boq_items item ON item.id=(selected->>'boq_item_id')::UUID AND item.tenant_id=v_tenant;
  RETURN jsonb_build_object('orders',v_orders,'items',v_items);
END $$;
REVOKE ALL ON FUNCTION public.manufacturing_list_interior_orders(UUID,UUID) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.manufacturing_list_interior_orders(UUID,UUID) TO authenticated;
COMMIT;
