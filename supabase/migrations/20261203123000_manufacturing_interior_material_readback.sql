BEGIN;
CREATE OR REPLACE FUNCTION public.manufacturing_list_interior_order_materials(p_project_id UUID,p_order_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_tenant UUID:=public.interior_actor_tenant();v_result JSONB;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL OR NOT public.interior_has_permission('interior:production:read',v_tenant,p_project_id,NULL) THEN
    RAISE EXCEPTION 'MANUFACTURING_MATERIAL_READ_DENIED' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.manufacturing_interior_releases release
    JOIN public.manufacturing_production_orders po ON po.id=release.production_order_id AND po.tenant_id=release.tenant_id
    WHERE po.id=p_order_id AND po.tenant_id=v_tenant AND (release.source_snapshot #>> '{source,project_id}')::UUID=p_project_id
      AND public.manufacturing_factory_access_allowed(v_tenant,po.factory_org_unit_id)) THEN
    RAISE EXCEPTION 'MANUFACTURING_ORDER_NOT_FOUND' USING ERRCODE='P0002';
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('itemId',res.item_id,'legacyItemId',link.legacy_item_id,'name',item.name,'code',item.sku_code,'unit',item.base_uom,
    'quantity',res.quantity,'consumed',res.consumed,'remaining',res.quantity-res.consumed)),'[]'::JSONB) INTO v_result
    FROM (SELECT item_id,sum(quantity) AS quantity,sum(consumed_quantity) AS consumed FROM logistics.production_reservations
      WHERE tenant_id=v_tenant AND production_order_id=p_order_id AND released_at IS NULL GROUP BY item_id) res
    JOIN logistics.items item ON item.id=res.item_id AND item.tenant_id=v_tenant
    LEFT JOIN logistics.interior_legacy_item_links link ON link.item_id=res.item_id AND link.tenant_id=v_tenant;
  RETURN jsonb_build_object('items',v_result,'canIssue',public.interior_has_permission('interior:production:update',v_tenant,p_project_id,NULL));
END $$;
REVOKE ALL ON FUNCTION public.manufacturing_list_interior_order_materials(UUID,UUID) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.manufacturing_list_interior_order_materials(UUID,UUID) TO authenticated;
COMMIT;
