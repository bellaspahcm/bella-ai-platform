BEGIN;
-- Supabase owns schema auth; postgres cannot grant its USAGE to a new role.
-- Keep the backend role NOINHERIT and use its already-scoped private definer
-- policies. Existing client policy expressions retain exactly their behavior.
-- CASE prevents invoking legacy invoker helpers that parse auth schema names.
DO $$ DECLARE p RECORD;v_using TEXT;v_check TEXT;v_backend TEXT;
BEGIN
 FOR p IN SELECT pol.*,c.relname,n.nspname FROM pg_policy pol JOIN pg_class c ON c.oid=pol.polrelid
   JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE pol.polname NOT LIKE 'interior_backend_%' AND
     ((n.nspname='public' AND c.relname IN('manufacturing_production_orders','manufacturing_production_order_lines',
       'manufacturing_material_requirements','manufacturing_bom_revisions','manufacturing_bom_components','manufacturing_command_idempotency',
       'manufacturing_production_executions','manufacturing_production_order_completions','manufacturing_quality_dispositions',
       'manufacturing_work_centers','manufacturing_routing_revisions','manufacturing_routing_operations','manufacturing_operation_progress'))
      OR (n.nspname='logistics' AND c.relname IN('inventory','inventory_movements','traceability','locations','items','production_reservations','interior_legacy_item_links','stock_in_idempotency','stock_out_idempotency')))
 LOOP
   v_backend:=CASE WHEN p.polpermissive THEN 'false' ELSE 'true' END;
   v_using:=pg_get_expr(p.polqual,p.polrelid);v_check:=pg_get_expr(p.polwithcheck,p.polrelid);
   IF v_using IS NOT NULL THEN EXECUTE format('ALTER POLICY %I ON %I.%I USING (CASE WHEN current_user=%L THEN %s ELSE (%s) END)',
     p.polname,p.nspname,p.relname,'bella_interior_manufacturing_runtime',v_backend,v_using); END IF;
   IF v_check IS NOT NULL THEN EXECUTE format('ALTER POLICY %I ON %I.%I WITH CHECK (CASE WHEN current_user=%L THEN %s ELSE (%s) END)',
     p.polname,p.nspname,p.relname,'bella_interior_manufacturing_runtime',v_backend,v_check); END IF;
 END LOOP;
END $$;
COMMIT;
