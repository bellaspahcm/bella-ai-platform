BEGIN;
CREATE OR REPLACE FUNCTION public.logistics_list_interior_legacy_stock()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_tenant UUID := public.interior_actor_tenant();
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL OR NOT public.interior_has_permission('interior:production:read',v_tenant,NULL,NULL) THEN
    RAISE EXCEPTION 'INVENTORY_READ_DENIED' USING ERRCODE='42501';
  END IF;
  RETURN jsonb_build_object('canManage',public.interior_has_permission('interior:branch:manage',v_tenant,NULL,NULL),
    'warehouses',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'name',location_name,'code',location_code) ORDER BY location_name)
      FROM logistics.locations WHERE tenant_id=v_tenant AND location_type='WAREHOUSE' AND status='ACTIVE'),'[]'::JSONB),
    'items',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',item.id,'name',item.name,'code',item.sku,'unit',item.unit,
      'onHand',item.stock_level,'reserved',COALESCE(res.quantity,0),'available',item.stock_level-COALESCE(res.quantity,0),'warehouseId',link.location_id) ORDER BY item.name)
      FROM public.inventory_items item LEFT JOIN logistics.interior_legacy_item_links link ON link.tenant_id=item.tenant_id AND link.legacy_item_id=item.id
      LEFT JOIN LATERAL (SELECT sum(quantity-consumed_quantity) AS quantity FROM logistics.production_reservations
        WHERE tenant_id=item.tenant_id AND item_id=link.item_id AND released_at IS NULL) res ON true
      WHERE item.tenant_id=v_tenant),'[]'::JSONB));
END $$;

CREATE OR REPLACE FUNCTION public.logistics_create_interior_warehouse(p_name TEXT,p_code TEXT,p_address TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_tenant UUID := public.interior_actor_tenant(); v_id UUID;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL OR NOT public.interior_has_permission('interior:branch:manage',v_tenant,NULL,NULL) THEN
    RAISE EXCEPTION 'INVENTORY_MANAGE_DENIED' USING ERRCODE='42501';
  END IF;
  IF length(btrim(COALESCE(p_name,''))) NOT BETWEEN 1 AND 160 OR length(btrim(COALESCE(p_code,''))) NOT BETWEEN 1 AND 40 OR length(COALESCE(p_address,''))>500 THEN
    RAISE EXCEPTION 'INVENTORY_WAREHOUSE_INVALID' USING ERRCODE='22023';
  END IF;
  INSERT INTO logistics.locations(tenant_id,location_name,location_code,location_type,status,address_json)
    VALUES(v_tenant,btrim(p_name),btrim(p_code),'WAREHOUSE','ACTIVE',jsonb_build_object('address',NULLIF(btrim(p_address),''))) RETURNING id INTO v_id;
  RETURN jsonb_build_object('id',v_id);
END $$;

CREATE OR REPLACE FUNCTION public.manufacturing_register_interior_finished_good(p_project_id UUID,p_boq_item_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_tenant UUID := public.interior_actor_tenant(); v_source RECORD; v_existing RECORD;
BEGIN
  SELECT i.*,b.project_id INTO v_source FROM public.interior_boq_items i JOIN public.interior_boqs b ON b.id=i.boq_id AND b.tenant_id=i.tenant_id
    WHERE i.id=p_boq_item_id AND i.tenant_id=v_tenant AND b.project_id=p_project_id AND b.status IN ('approved','locked_for_contract');
  IF auth.uid() IS NULL OR v_tenant IS NULL OR v_source.id IS NULL OR NOT public.interior_has_permission('interior:bom:create',v_tenant,v_source.project_id,NULL) THEN
    RAISE EXCEPTION 'MANUFACTURING_FINISHED_GOOD_DENIED' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_tenant::TEXT||':'||p_boq_item_id::TEXT,0));
  SELECT * INTO v_existing FROM logistics.items WHERE id=p_boq_item_id;
  IF FOUND THEN
    IF v_existing.tenant_id IS DISTINCT FROM v_tenant OR v_existing.category IS DISTINCT FROM 'finished_good' OR v_existing.base_uom IS DISTINCT FROM v_source.unit
      OR v_existing.sku_code IS DISTINCT FROM 'INT-'||p_boq_item_id::TEXT THEN
      RAISE EXCEPTION 'MANUFACTURING_FINISHED_GOOD_IDENTITY_CONFLICT' USING ERRCODE='23505';
    END IF;
    RETURN jsonb_build_object('id',v_existing.id);
  END IF;
  INSERT INTO logistics.items(id,tenant_id,sku_code,name,type,category,base_uom,status,created_by)
    VALUES(p_boq_item_id,v_tenant,'INT-'||p_boq_item_id::TEXT,v_source.item_name,'GOODS','finished_good',v_source.unit,'ACTIVE',auth.uid());
  RETURN jsonb_build_object('id',p_boq_item_id);
END $$;
REVOKE ALL ON FUNCTION public.logistics_list_interior_legacy_stock() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.logistics_create_interior_warehouse(TEXT,TEXT,TEXT) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.manufacturing_register_interior_finished_good(UUID,UUID) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.logistics_list_interior_legacy_stock() TO authenticated;
GRANT EXECUTE ON FUNCTION public.logistics_create_interior_warehouse(TEXT,TEXT,TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.manufacturing_register_interior_finished_good(UUID,UUID) TO authenticated;
COMMIT;
