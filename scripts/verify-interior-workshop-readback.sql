-- Replace __TENANT_ID__ with a validated, explicitly scoped tenant UUID.
-- Uses existing actor context for SQL authorization checks; this is not a login test.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $verify$
DECLARE
  actor RECORD; factory JSONB; warehouse JSONB; stock JSONB; linked JSONB; item JSONB;
  before_hash TEXT; after_hash TEXT; project UUID; foreign_item UUID;
  first_item JSONB; movement JSONB; repeated JSONB; source_good RECORD; good JSONB;
  missing_source_denied BOOLEAN:=false; foreign_item_denied BOOLEAN:=false;
BEGIN
  SELECT u.id,u.tenant_id INTO actor FROM public.users u JOIN public.tenants t ON t.id=u.tenant_id JOIN auth.users a ON a.id=u.id
    WHERE t.id='__TENANT_ID__'::UUID AND t.product_key='bella_interior' AND u.status='active'
    AND EXISTS(SELECT 1 FROM public.interior_user_roles r WHERE r.user_id=u.id AND r.tenant_id=u.tenant_id
      AND r.status='ACTIVE' AND r.scope_type='TENANT' AND r.role_key IN ('ADMIN','OWNER')) ORDER BY u.id LIMIT 1;
  IF actor.id IS NULL THEN RAISE EXCEPTION 'NO_EXISTING_ADMIN_CONTEXT'; END IF;
  SELECT md5(jsonb_agg(jsonb_build_array(id,stock_level,price_per_unit) ORDER BY id)::TEXT) INTO before_hash
    FROM public.inventory_items WHERE tenant_id=actor.tenant_id;
  SELECT id INTO project FROM public.interior_projects WHERE tenant_id=actor.tenant_id ORDER BY id LIMIT 1;
  SELECT id INTO foreign_item FROM public.inventory_items WHERE tenant_id<>actor.tenant_id ORDER BY id LIMIT 1;
  SELECT item.id,b.project_id,item.unit INTO source_good FROM public.interior_boq_items item
    JOIN public.interior_boqs b ON b.id=item.boq_id AND b.tenant_id=item.tenant_id
    WHERE item.tenant_id=actor.tenant_id AND b.status IN ('approved','locked_for_contract') ORDER BY item.id LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub',actor.id::TEXT,true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('app.current_user_id',actor.id::TEXT,true);
  PERFORM set_config('app.current_tenant_id',actor.tenant_id::TEXT,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  factory:=public.interior_create_factory('Xưởng chính','FACTORY-MAIN','','','');
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(public.interior_list_factories()->'factories') f WHERE f->>'id'=factory->>'id') THEN RAISE EXCEPTION 'FACTORY_READBACK_FAILED'; END IF;
  warehouse:=public.logistics_create_interior_warehouse('Kho vật tư','WAREHOUSE-MATERIALS','');
  stock:=public.logistics_list_interior_legacy_stock();
  FOR item IN SELECT value FROM jsonb_array_elements(stock->'items') LOOP
    PERFORM public.logistics_link_interior_inventory_item((item->>'id')::UUID,(warehouse->>'id')::UUID);
  END LOOP;
  linked:=public.logistics_list_interior_legacy_stock();
  IF jsonb_array_length(linked->'items')=0 OR EXISTS(SELECT 1 FROM jsonb_array_elements(linked->'items') i
    WHERE i->>'warehouseId' IS DISTINCT FROM warehouse->>'id') THEN RAISE EXCEPTION 'STOCK_LINK_READBACK_FAILED'; END IF;
  -- Exercise deltas on existing source data; the outer transaction rolls back
  -- the catalogue, stock commands and movement logs together.
  first_item:=(linked->'items')->0;
  movement:=public.logistics_change_interior_legacy_stock((first_item->>'id')::UUID,1,NULL,'Rollback-only verification','verify-stock-add');
  repeated:=public.logistics_change_interior_legacy_stock((first_item->>'id')::UUID,1,NULL,'Rollback-only verification','verify-stock-add');
  IF movement IS DISTINCT FROM repeated OR (movement->>'newStock')::NUMERIC<>(first_item->>'onHand')::NUMERIC+1 THEN RAISE EXCEPTION 'STOCK_RETRY_FAILED'; END IF;
  movement:=public.logistics_change_interior_legacy_stock((first_item->>'id')::UUID,-1,NULL,'Rollback-only verification','verify-stock-subtract');
  IF (movement->>'newStock')::NUMERIC<>(first_item->>'onHand')::NUMERIC THEN RAISE EXCEPTION 'STOCK_DELTA_FAILED'; END IF;
  IF source_good.id IS NOT NULL THEN
    good:=public.manufacturing_register_interior_finished_good(source_good.project_id,source_good.id);
    IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(public.interior_list_manufacturing_bom_data(source_good.project_id)->'finishedGoods') value
      WHERE value->>'id'=good->>'id' AND value->>'unit'=source_good.unit) THEN RAISE EXCEPTION 'FINISHED_GOOD_UNIT_READBACK_FAILED'; END IF;
  END IF;
  IF foreign_item IS NOT NULL THEN
    BEGIN PERFORM public.logistics_link_interior_inventory_item(foreign_item,(warehouse->>'id')::UUID);
    EXCEPTION WHEN check_violation THEN foreign_item_denied:=true; END;
    IF NOT foreign_item_denied THEN RAISE EXCEPTION 'FOREIGN_STOCK_ITEM_NOT_DENIED'; END IF;
  END IF;
  BEGIN PERFORM public.manufacturing_release_interior_item(project,'00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000000000',
    (factory->>'id')::UUID,(warehouse->>'id')::UUID,'verify-missing-source');
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN missing_source_denied:=true; END;
  IF NOT missing_source_denied THEN RAISE EXCEPTION 'MISSING_SOURCE_RELEASE_NOT_DENIED'; END IF;
  EXECUTE 'RESET ROLE';
  SELECT md5(jsonb_agg(jsonb_build_array(id,stock_level,price_per_unit) ORDER BY id)::TEXT) INTO after_hash FROM public.inventory_items WHERE tenant_id=actor.tenant_id;
  IF before_hash IS DISTINCT FROM after_hash THEN RAISE EXCEPTION 'STOCK_CHANGED'; END IF;
  PERFORM set_config('app.workshop_verification_result',jsonb_build_object('passed',true,'sourceItems',jsonb_array_length(linked->'items'),
    'factoryReadback',true,'warehouseReadback',true,'linksReadback',true,'stockDeltaAndRetry',true,'finishedGoodReadback',source_good.id IS NOT NULL,'foreignItemDenied',foreign_item_denied,
    'missingSourceReleaseDenied',missing_source_denied,'stockUnchanged',true,'rolledBack',true)::TEXT,true);
EXCEPTION WHEN OTHERS THEN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('app.workshop_verification_result',jsonb_build_object('passed',false,'code',SQLSTATE,'reason',SQLERRM)::TEXT,true);
END $verify$;
SELECT current_setting('app.workshop_verification_result',true)::JSONB AS result;
ROLLBACK;
