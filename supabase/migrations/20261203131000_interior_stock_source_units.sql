-- Keep source stocking units and quantities; map catalogue codes only. No package-content conversion.
BEGIN;

CREATE OR REPLACE FUNCTION logistics.interior_source_uom(p_unit TEXT)
RETURNS TEXT LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE v_unit TEXT:=lower(btrim(p_unit));
BEGIN
  IF upper(btrim(p_unit))=ANY(ARRAY['EA','CS','PLT','KG','G','LB','OZ','L','ML','GAL','QT','M','CM','MM','FT','IN','SQM','SQFT','HR','DAY','WK']) THEN RETURN upper(btrim(p_unit)); END IF;
  IF v_unit=ANY(ARRAY['cái','bộ','tấm','cuộn','thùng']) THEN RETURN 'EA'; END IF;
  IF v_unit=ANY(ARRAY['m²','m2']) THEN RETURN 'SQM'; END IF;
  IF v_unit=ANY(ARRAY['md','m dài']) THEN RETURN 'M'; END IF;
  RAISE EXCEPTION 'INVENTORY_UNIT_MAPPING_REQUIRED' USING ERRCODE='22023';
END $$;
CREATE OR REPLACE FUNCTION logistics.interior_item_source_unit(p_item_id UUID,p_tenant_id UUID)
RETURNS TEXT LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_unit TEXT;
BEGIN
  IF auth.uid() IS NULL OR p_tenant_id IS DISTINCT FROM public.interior_actor_tenant() THEN
    RAISE EXCEPTION 'INVENTORY_UNIT_READ_DENIED' USING ERRCODE='42501';
  END IF;
  SELECT COALESCE(legacy.unit,finished.unit,item.base_uom) INTO v_unit FROM logistics.items item
    LEFT JOIN logistics.interior_legacy_item_links link ON link.item_id=item.id AND link.tenant_id=item.tenant_id
    LEFT JOIN public.inventory_items legacy ON legacy.id=link.legacy_item_id AND legacy.tenant_id=link.tenant_id
    LEFT JOIN public.interior_boq_items finished ON finished.id=item.id AND finished.tenant_id=item.tenant_id
      AND item.category='finished_good' AND item.sku_code='INT-'||finished.id::TEXT
    WHERE item.id=p_item_id AND item.tenant_id=p_tenant_id;
  RETURN v_unit;
END $$;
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
    VALUES(p_item_id,v_tenant,v_item.sku,v_item.name,'GOODS','raw_material',logistics.interior_source_uom(v_item.unit),'ACTIVE',auth.uid());
  INSERT INTO logistics.interior_legacy_item_links(tenant_id,item_id,legacy_item_id,location_id,created_by)
    VALUES(v_tenant,p_item_id,p_item_id,p_location_id,auth.uid());
  RETURN jsonb_build_object('itemId',p_item_id,'source','inventory_items');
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
    IF v_existing.tenant_id IS DISTINCT FROM v_tenant OR v_existing.category IS DISTINCT FROM 'finished_good' OR v_existing.base_uom IS DISTINCT FROM logistics.interior_source_uom(v_source.unit)
      OR v_existing.sku_code IS DISTINCT FROM 'INT-'||p_boq_item_id::TEXT THEN
      RAISE EXCEPTION 'MANUFACTURING_FINISHED_GOOD_IDENTITY_CONFLICT' USING ERRCODE='23505';
    END IF;
    RETURN jsonb_build_object('id',v_existing.id);
  END IF;
  INSERT INTO logistics.items(id,tenant_id,sku_code,name,type,category,base_uom,status,created_by)
    VALUES(p_boq_item_id,v_tenant,'INT-'||p_boq_item_id::TEXT,v_source.item_name,'GOODS','finished_good',logistics.interior_source_uom(v_source.unit),'ACTIVE',auth.uid());
  RETURN jsonb_build_object('id',p_boq_item_id);
END $$;
CREATE OR REPLACE FUNCTION public.interior_guard_manufacturing_bom_component()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_tenant_id UUID := CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
  v_bom_id UUID := CASE WHEN TG_OP = 'DELETE' THEN OLD.bom_revision_id ELSE NEW.bom_revision_id END;
  v_status TEXT;
  v_project_id UUID;
  v_material_id UUID;
  v_material_unit TEXT;
  v_tenant_is_interior BOOLEAN;
BEGIN
  SELECT bom.status, link.project_id INTO v_status, v_project_id
  FROM public.manufacturing_bom_revisions bom
  LEFT JOIN public.interior_manufacturing_bom_links link
    ON link.tenant_id = bom.tenant_id AND link.manufacturing_bom_revision_id = bom.id
  WHERE bom.tenant_id = v_tenant_id AND bom.id = v_bom_id;
  IF v_status IS NULL THEN
    RAISE EXCEPTION 'MANUFACTURING_BOM_REVISION_NOT_FOUND' USING ERRCODE = '23503';
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM public.tenants t
    WHERE t.id = v_tenant_id AND t.product_key = 'bella_interior'
  ) INTO v_tenant_is_interior;
  IF NOT v_tenant_is_interior THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF v_project_id IS NULL THEN
    RAISE EXCEPTION 'INTERIOR_BOM_SOURCE_LINK_REQUIRED' USING ERRCODE = '23514';
  END IF;
  IF v_status <> 'draft' THEN
    RAISE EXCEPTION 'MANUFACTURING_BOM_COMPONENTS_IMMUTABLE' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'UPDATE' AND (
    NEW.id IS DISTINCT FROM OLD.id
    OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
    OR NEW.bom_revision_id IS DISTINCT FROM OLD.bom_revision_id
  ) THEN
    RAISE EXCEPTION 'INTERIOR_BOM_COMPONENT_IDENTITY_IMMUTABLE' USING ERRCODE = '55000';
  END IF;
  IF NOT public.interior_has_permission('interior:bom:create', v_tenant_id, v_project_id, NULL) THEN
    RAISE EXCEPTION 'INTERIOR_BOM_COMPONENT_WRITE_DENIED' USING ERRCODE = '42501';
  END IF;
  IF TG_OP <> 'DELETE' THEN
    BEGIN
      v_material_id := NEW.component_item_id::UUID;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'INTERIOR_BOM_MATERIAL_ID_INVALID' USING ERRCODE = '22023';
    END;
    SELECT logistics.interior_item_source_unit(item.id,item.tenant_id) INTO v_material_unit
    FROM logistics.items item
    WHERE item.id = v_material_id
      AND item.tenant_id = NEW.tenant_id
      AND item.status = 'ACTIVE'
      AND item.type IN ('GOODS', 'KIT', 'BUNDLE')
      AND lower(btrim(item.category)) IN ('raw_material', 'component', 'packaging', 'consumable');
    IF NOT FOUND OR NEW.uom IS DISTINCT FROM v_material_unit
       OR NEW.quantity_per_unit <= 0
       OR NEW.quantity_per_unit::TEXT IN ('NaN', 'Infinity', '-Infinity')
       OR (NEW.scrap_allowance_percent IS NOT NULL AND (
         NEW.scrap_allowance_percent < 0
         OR NEW.scrap_allowance_percent::TEXT IN ('NaN', 'Infinity', '-Infinity')
       ))
       OR EXISTS (
         SELECT 1 FROM public.manufacturing_bom_components existing
         WHERE existing.tenant_id = NEW.tenant_id
           AND existing.bom_revision_id = NEW.bom_revision_id
           AND existing.component_item_id = NEW.component_item_id
           AND (TG_OP = 'INSERT' OR existing.id <> NEW.id)
       ) THEN
      RAISE EXCEPTION 'INTERIOR_BOM_COMPONENT_INVALID' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.interior_list_manufacturing_bom_data(p_project_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_tenant UUID := public.get_auth_tenant_id();
BEGIN
  IF v_actor IS NULL OR NOT (
    public.interior_has_permission('interior:boq:read', v_tenant, p_project_id, NULL)
    OR public.interior_has_permission('interior:bom:create', v_tenant, p_project_id, NULL)
    OR public.interior_has_permission('interior:bom:approve', v_tenant, p_project_id, NULL)
  ) THEN
    RAISE EXCEPTION 'INTERIOR_BOM_READ_DENIED' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'permissions', jsonb_build_object(
      'canCreate', public.interior_has_permission('interior:bom:create', v_tenant, p_project_id, NULL),
      'canApprove', public.interior_has_permission('interior:bom:approve', v_tenant, p_project_id, NULL),
      'canRelease', public.interior_has_permission('interior:production_order:release', v_tenant, p_project_id, NULL)
    ),
    'boqs', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', boq.id,
          'number', boq.boq_number,
          'version', boq.version_number,
          'status', boq.status,
          'designRevisionId', boq.design_revision_id,
          'items', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
              'id', boq_item.id,
              'code', boq_item.item_code,
              'name', boq_item.item_name,
              'quantity', boq_item.quantity,
              'unit', boq_item.unit,
              'zone', boq_item.room_zone_name
            ) ORDER BY boq_item.item_code)
            FROM public.interior_boq_items boq_item
            WHERE boq_item.tenant_id = boq.tenant_id AND boq_item.boq_id = boq.id
          ), '[]'::jsonb)
        ) ORDER BY boq.version_number DESC, boq.created_at DESC
      )
      FROM public.interior_boqs boq
      JOIN public.interior_design_revisions design
        ON design.id = boq.design_revision_id
       AND design.tenant_id = boq.tenant_id
       AND design.project_id = boq.project_id
      WHERE boq.tenant_id = v_tenant
        AND boq.project_id = p_project_id
        AND boq.status IN ('approved', 'locked_for_contract')
        AND design.status = 'approved'
    ), '[]'::jsonb),
    'factories', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', factory.id, 'name', factory.name, 'code', factory.code)
                       ORDER BY factory.name)
      FROM public.org_units factory
      JOIN public.user_org_unit_access access
        ON access.tenant_id = factory.tenant_id
       AND access.org_unit_id = factory.id
       AND access.user_id = v_actor
      WHERE factory.tenant_id = v_tenant
        AND factory.unit_type = 'factory'
        AND factory.is_active
    ), '[]'::jsonb),
    'warehouses', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', location.id, 'name', location.location_name,
                                          'code', location.location_code)
                       ORDER BY location.location_name)
      FROM logistics.locations location
      WHERE location.tenant_id = v_tenant
        AND location.location_type = 'WAREHOUSE'
        AND location.status = 'ACTIVE'
    ), '[]'::jsonb),
    'finishedGoods', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', item.id, 'code', item.sku_code,
                                          'name', item.name, 'category', item.category,
                                          'unit', logistics.interior_item_source_unit(item.id,item.tenant_id))
                       ORDER BY item.name)
      FROM logistics.items item
      WHERE item.tenant_id = v_tenant
        AND item.status = 'ACTIVE'
        AND item.type IN ('GOODS', 'KIT', 'BUNDLE')
        AND lower(btrim(item.category)) = 'finished_good'
    ), '[]'::jsonb),
    'materials', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', item.id, 'code', item.sku_code,
                                          'name', item.name, 'category', item.category,
                                          'unit', logistics.interior_item_source_unit(item.id,item.tenant_id))
                       ORDER BY item.name)
      FROM logistics.items item
      WHERE item.tenant_id = v_tenant
        AND item.status = 'ACTIVE'
        AND item.type IN ('GOODS', 'KIT', 'BUNDLE')
        AND lower(btrim(item.category)) IN ('raw_material', 'component', 'packaging', 'consumable')
    ), '[]'::jsonb),
    'revisions', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', bom.id,
          'boqId', link.boq_id,
          'boqItemId', link.boq_item_id,
          'boqItemCode', boq_item.item_code,
        'boqItemName', boq_item.item_name,
          'designRevisionId', link.design_revision_id,
        'finishedGoodItemId', finished_good.id,
        'finishedGoodCode', finished_good.sku_code,
        'finishedGoodName', finished_good.name,
        'finishedGoodUnit', logistics.interior_item_source_unit(finished_good.id,finished_good.tenant_id),
          'factoryId', link.factory_org_unit_id,
          'revisionCode', bom.revision_code,
          'status', bom.status,
          'createdAt', bom.created_at,
          'createdBy', bom.created_by,
          'approvedAt', bom.approved_at,
          'approvedBy', bom.approved_by,
          'components', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
              'materialId', component.component_item_id,
              'materialCode', item.sku_code,
              'materialName', item.name,
              'quantityPerUnit', component.quantity_per_unit,
              'unit', component.uom,
              'scrapAllowancePercent', component.scrap_allowance_percent
            ) ORDER BY item.name)
            FROM public.manufacturing_bom_components component
            JOIN logistics.items item
              ON item.id::text = component.component_item_id
             AND item.tenant_id = component.tenant_id
            WHERE component.tenant_id = bom.tenant_id
              AND component.bom_revision_id = bom.id
          ), '[]'::jsonb)
        ) ORDER BY bom.created_at DESC
      )
      FROM public.interior_manufacturing_bom_links link
      JOIN public.manufacturing_bom_revisions bom
        ON bom.tenant_id = link.tenant_id
       AND bom.id = link.manufacturing_bom_revision_id
      JOIN public.interior_boq_items boq_item
        ON boq_item.tenant_id = link.tenant_id
       AND boq_item.boq_id = link.boq_id
       AND boq_item.id = link.boq_item_id
      JOIN logistics.items finished_good
        ON finished_good.tenant_id = link.tenant_id
       AND finished_good.id = link.finished_good_item_id
      WHERE link.tenant_id = v_tenant
        AND link.project_id = p_project_id
    ), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.manufacturing_create_interior_bom_revision(
  p_project_id UUID,
  p_boq_id UUID,
  p_boq_item_id UUID,
  p_finished_good_item_id UUID,
  p_factory_org_unit_id UUID,
  p_components JSONB,
  p_idempotency_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_tenant UUID := public.get_auth_tenant_id();
  v_design_revision_id UUID;
  v_bom_id UUID := gen_random_uuid();
  v_revision_code TEXT;
  v_component JSONB;
  v_item_id UUID;
  v_item_code TEXT;
  v_item_name TEXT;
  v_item_unit TEXT;
  v_quantity NUMERIC;
  v_scrap NUMERIC;
  v_payload_hash TEXT;
  v_existing_hash TEXT;
  v_existing_result JSONB;
  v_command_id UUID;
  v_result JSONB;
BEGIN
  IF v_actor IS NULL OR v_tenant IS NULL
     OR NOT public.interior_has_permission('interior:bom:create', v_tenant, p_project_id, NULL) THEN
    RAISE EXCEPTION 'INTERIOR_BOM_CREATE_DENIED' USING ERRCODE = '42501';
  END IF;
  IF p_idempotency_key IS NULL OR length(p_idempotency_key) NOT BETWEEN 1 AND 160
     OR p_components IS NULL
     OR jsonb_typeof(p_components) <> 'array'
     OR jsonb_array_length(p_components) < 1
     OR jsonb_array_length(p_components) > 100 THEN
    RAISE EXCEPTION 'INTERIOR_BOM_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.org_units factory
    JOIN public.user_org_unit_access access
      ON access.tenant_id = factory.tenant_id
     AND access.org_unit_id = factory.id
     AND access.user_id = v_actor
    WHERE factory.id = p_factory_org_unit_id
      AND factory.tenant_id = v_tenant
      AND factory.unit_type = 'factory'
      AND factory.is_active
  ) THEN
    RAISE EXCEPTION 'INTERIOR_BOM_FACTORY_ACCESS_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM logistics.items finished_good
    WHERE finished_good.id = p_finished_good_item_id
      AND finished_good.tenant_id = v_tenant
      AND finished_good.status = 'ACTIVE'
      AND finished_good.type IN ('GOODS', 'KIT', 'BUNDLE')
      AND lower(btrim(finished_good.category)) = 'finished_good'
  ) THEN
    RAISE EXCEPTION 'INTERIOR_BOM_FINISHED_GOOD_NOT_FOUND' USING ERRCODE = '23503';
  END IF;

  SELECT b.design_revision_id INTO v_design_revision_id
  FROM public.interior_boqs b
  JOIN public.interior_projects p ON p.id = b.project_id AND p.tenant_id = b.tenant_id
  JOIN public.interior_design_revisions r
    ON r.id = b.design_revision_id AND r.project_id = p.id AND r.tenant_id = p.tenant_id
  JOIN public.interior_boq_items item
    ON item.boq_id = b.id AND item.tenant_id = b.tenant_id AND item.id = p_boq_item_id
  WHERE b.id = p_boq_id
    AND b.project_id = p_project_id
    AND b.tenant_id = v_tenant
    AND b.status IN ('approved', 'locked_for_contract')
    AND r.status = 'approved';
  IF v_design_revision_id IS NULL THEN
    RAISE EXCEPTION 'INTERIOR_BOM_APPROVED_BOQ_AND_DESIGN_REQUIRED' USING ERRCODE = '23514';
  END IF;

  v_payload_hash := md5(jsonb_build_object(
    'projectId', p_project_id,
    'boqId', p_boq_id,
    'boqItemId', p_boq_item_id,
    'finishedGoodItemId', p_finished_good_item_id,
    'factoryId', p_factory_org_unit_id,
    'components', p_components
  )::text);

  PERFORM pg_advisory_xact_lock(hashtextextended(v_tenant::text || ':' || p_finished_good_item_id::text, 0));
  INSERT INTO public.interior_manufacturing_bom_commands
    (tenant_id, actor_user_id, operation, idempotency_key, payload_hash)
  VALUES (v_tenant, v_actor, 'create_bom', p_idempotency_key, v_payload_hash)
  ON CONFLICT (tenant_id, actor_user_id, operation, idempotency_key) DO NOTHING
  RETURNING id INTO v_command_id;

  IF v_command_id IS NULL THEN
    SELECT payload_hash, result INTO v_existing_hash, v_existing_result
    FROM public.interior_manufacturing_bom_commands
    WHERE tenant_id = v_tenant AND actor_user_id = v_actor
      AND operation = 'create_bom' AND idempotency_key = p_idempotency_key;
    IF v_existing_hash IS DISTINCT FROM v_payload_hash THEN
      RAISE EXCEPTION 'INTERIOR_BOM_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
    END IF;
    RETURN v_existing_result;
  END IF;

  SELECT 'R' || (COALESCE(MAX(NULLIF(substring(bom.revision_code FROM '^R([0-9]+)$'), '')::INTEGER), 0) + 1)::TEXT
    INTO v_revision_code
  FROM public.manufacturing_bom_revisions bom
  WHERE bom.tenant_id = v_tenant
    AND bom.finished_good_item_id = p_finished_good_item_id::TEXT;

  INSERT INTO public.interior_manufacturing_bom_links (
    tenant_id, project_id, boq_id, boq_item_id, design_revision_id,
    finished_good_item_id, factory_org_unit_id, manufacturing_bom_revision_id, created_by
  ) VALUES (
    v_tenant, p_project_id, p_boq_id, p_boq_item_id, v_design_revision_id,
    p_finished_good_item_id, p_factory_org_unit_id, v_bom_id, v_actor
  );

  INSERT INTO public.manufacturing_bom_revisions (
    id, tenant_id, finished_good_item_id, revision_code, status, created_by
  ) VALUES (
    v_bom_id, v_tenant, p_finished_good_item_id::TEXT, v_revision_code, 'draft', v_actor
  );

  FOR v_component IN SELECT value FROM jsonb_array_elements(p_components) LOOP
    IF jsonb_typeof(v_component) <> 'object' THEN
      RAISE EXCEPTION 'INTERIOR_BOM_COMPONENT_INVALID' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_item_id := (v_component ->> 'materialId')::UUID;
      v_quantity := (v_component ->> 'quantityPerUnit')::NUMERIC;
      v_scrap := NULLIF(v_component ->> 'scrapAllowancePercent', '')::NUMERIC;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'INTERIOR_BOM_COMPONENT_INVALID' USING ERRCODE = '22023';
    END;
    IF v_quantity IS NULL OR v_quantity <= 0
       OR v_quantity::TEXT IN ('NaN', 'Infinity', '-Infinity')
       OR (v_scrap IS NOT NULL AND (v_scrap < 0 OR v_scrap::TEXT IN ('NaN', 'Infinity', '-Infinity'))) THEN
      RAISE EXCEPTION 'INTERIOR_BOM_COMPONENT_QUANTITY_INVALID' USING ERRCODE = '22023';
    END IF;
    SELECT item.sku_code, item.name, logistics.interior_item_source_unit(item.id,item.tenant_id)
      INTO v_item_code, v_item_name, v_item_unit
    FROM logistics.items item
    WHERE item.id = v_item_id
      AND item.tenant_id = v_tenant
      AND item.status = 'ACTIVE'
      AND item.type IN ('GOODS', 'KIT', 'BUNDLE')
      AND lower(btrim(item.category)) IN ('raw_material', 'component', 'packaging', 'consumable');
    IF NOT FOUND THEN
      RAISE EXCEPTION 'INTERIOR_BOM_MATERIAL_NOT_FOUND' USING ERRCODE = '23503';
    END IF;
    IF v_component ->> 'unit' IS DISTINCT FROM v_item_unit THEN
      RAISE EXCEPTION 'INTERIOR_BOM_MATERIAL_UNIT_MISMATCH' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.manufacturing_bom_components existing
      WHERE existing.tenant_id = v_tenant
        AND existing.bom_revision_id = v_bom_id
        AND existing.component_item_id = v_item_id::TEXT
    ) THEN
      RAISE EXCEPTION 'INTERIOR_BOM_DUPLICATE_MATERIAL' USING ERRCODE = '23505';
    END IF;
    INSERT INTO public.manufacturing_bom_components (
      tenant_id, bom_revision_id, component_item_id, quantity_per_unit, uom, scrap_allowance_percent
    ) VALUES (
      v_tenant, v_bom_id, v_item_id::TEXT, v_quantity, v_item_unit, v_scrap
    );
  END LOOP;

  v_result := jsonb_build_object(
    'status', 'COMMITTED',
    'bomRevisionId', v_bom_id,
    'revisionCode', v_revision_code,
    'projectId', p_project_id,
    'boqItemId', p_boq_item_id
  );
  UPDATE public.interior_manufacturing_bom_commands SET result = v_result WHERE id = v_command_id;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.manufacturing_resolve_interior_release(
  p_project_id UUID, p_bom_revision_id UUID, p_contract_id UUID,
  p_factory_id UUID, p_source_location_id UUID
)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_tenant UUID := public.interior_actor_tenant();
  v_source RECORD;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL
    OR NOT public.interior_has_permission('interior:production_order:release', v_tenant, p_project_id, NULL) THEN
    RAISE EXCEPTION 'MANUFACTURING_INTERIOR_RELEASE_DENIED' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.org_units f
    JOIN public.user_org_unit_access a ON a.org_unit_id=f.id AND a.tenant_id=f.tenant_id AND a.user_id=auth.uid()
    WHERE f.id=p_factory_id AND f.tenant_id=v_tenant AND f.unit_type='factory' AND f.is_active)
    OR NOT EXISTS (SELECT 1 FROM logistics.locations w
      WHERE w.id=p_source_location_id AND w.tenant_id=v_tenant AND w.location_type='WAREHOUSE' AND w.status='ACTIVE') THEN
    RAISE EXCEPTION 'MANUFACTURING_FACTORY_OR_WAREHOUSE_DENIED' USING ERRCODE = '42501';
  END IF;

  SELECT l.project_id, l.boq_id, l.boq_item_id, l.design_revision_id,
    l.finished_good_item_id, item.quantity, item.unit, logistics.interior_item_source_unit(good.id,good.tenant_id) AS base_uom,
    b.version_number AS boq_version, b.snapshot_sealed_at,
    d.version_number AS design_version, q.id AS quotation_id, q.version_number AS quotation_version,
    c.id AS contract_id, approval.id AS customer_approval_id,
    c.baseline_contract_value, c.current_contract_value
  INTO v_source
  FROM public.interior_manufacturing_bom_links l
  JOIN public.manufacturing_bom_revisions bom ON bom.tenant_id=l.tenant_id AND bom.id=l.manufacturing_bom_revision_id AND bom.status='approved'
  JOIN public.interior_boqs b ON b.id=l.boq_id AND b.tenant_id=l.tenant_id AND b.project_id=l.project_id
    AND b.design_revision_id=l.design_revision_id AND b.status IN ('approved','locked_for_contract') AND b.snapshot_sealed_at IS NOT NULL
  JOIN public.interior_boq_items item ON item.id=l.boq_item_id AND item.boq_id=b.id AND item.tenant_id=l.tenant_id
  JOIN public.interior_design_revisions d ON d.id=l.design_revision_id AND d.tenant_id=l.tenant_id AND d.project_id=l.project_id AND d.status='approved'
  JOIN logistics.items good ON good.id=l.finished_good_item_id AND good.tenant_id=l.tenant_id AND good.status='ACTIVE'
  JOIN public.interior_contracts c ON c.id=p_contract_id AND c.tenant_id=l.tenant_id AND c.project_id=l.project_id
    AND c.boq_id=b.id AND c.boq_version_number=b.version_number
    AND c.design_revision_id=d.id AND c.design_version_number=d.version_number AND c.status IN ('signed','active')
  JOIN public.interior_quotations q ON q.id=c.quotation_id AND q.tenant_id=l.tenant_id AND q.project_id=l.project_id
    AND q.boq_id=b.id AND q.boq_version_number=b.version_number AND q.version_number=c.quotation_version_number AND q.status='accepted'
  JOIN public.interior_customer_approvals approval ON approval.id=c.customer_approval_id AND approval.tenant_id=l.tenant_id AND approval.project_id=l.project_id
    AND approval.subject_type='contract' AND approval.subject_id=c.id AND approval.subject_version_number=1
    AND approval.status='approved' AND approval.approved_at IS NOT NULL
    AND length(btrim(approval.signature_storage_path)) > 0 AND approval.signature_file_size_bytes > 0
    AND approval.signature_sha256_hash ~* '^[0-9a-f]{64}$'
  WHERE l.tenant_id=v_tenant AND l.project_id=p_project_id AND l.manufacturing_bom_revision_id=p_bom_revision_id
    AND l.factory_org_unit_id=p_factory_id AND bom.finished_good_item_id=l.finished_good_item_id::text;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MANUFACTURING_APPROVED_SOURCE_CHAIN_REQUIRED' USING ERRCODE = '23514';
  END IF;
  IF v_source.quantity <= 0 OR v_source.quantity::text IN ('NaN','Infinity','-Infinity') OR v_source.unit IS DISTINCT FROM v_source.base_uom THEN
    RAISE EXCEPTION 'MANUFACTURING_ITEM_QUANTITY_OR_UNIT_INVALID' USING ERRCODE = '23514';
  END IF;
  RETURN jsonb_build_object('tenantId',v_tenant,'actorUserId',auth.uid(), 'factoryId',p_factory_id,
    'warehouseId',p_source_location_id,'bomRevisionId',p_bom_revision_id,'source',to_jsonb(v_source));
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
  SELECT COALESCE(jsonb_agg(jsonb_build_object('itemId',res.item_id,'legacyItemId',link.legacy_item_id,'name',item.name,'code',item.sku_code,'unit',logistics.interior_item_source_unit(item.id,item.tenant_id),
    'quantity',res.quantity,'consumed',res.consumed,'remaining',res.quantity-res.consumed)),'[]'::JSONB) INTO v_result
    FROM (SELECT item_id,sum(quantity) AS quantity,sum(consumed_quantity) AS consumed FROM logistics.production_reservations
      WHERE tenant_id=v_tenant AND production_order_id=p_order_id AND released_at IS NULL GROUP BY item_id) res
    JOIN logistics.items item ON item.id=res.item_id AND item.tenant_id=v_tenant
    LEFT JOIN logistics.interior_legacy_item_links link ON link.item_id=res.item_id AND link.tenant_id=v_tenant;
  RETURN jsonb_build_object('items',v_result,'canIssue',public.interior_has_permission('interior:production:update',v_tenant,p_project_id,NULL));
END $$;
REVOKE ALL ON FUNCTION logistics.interior_source_uom(TEXT) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION logistics.interior_item_source_unit(UUID,UUID) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
