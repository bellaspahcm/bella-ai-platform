BEGIN;
-- Tighten only the new backend role. Existing client policy expressions and ACLs remain intact.
CREATE POLICY interior_backend_catalog_sku_scope ON public.logistics_warehouse_skus
 AS RESTRICTIVE FOR SELECT TO bella_interior_manufacturing_runtime
 USING(public.interior_manufacturing_runtime_item_allowed(tenant_id,id));
CREATE POLICY interior_backend_catalog_bin_scope ON public.logistics_warehouse_bins
 AS RESTRICTIVE FOR SELECT TO bella_interior_manufacturing_runtime
 USING(EXISTS(SELECT 1 FROM public.manufacturing_production_orders po
 WHERE po.tenant_id=logistics_warehouse_bins.tenant_id
 AND public.interior_manufacturing_runtime_item_allowed(po.tenant_id,po.finished_good_item_id::UUID,logistics_warehouse_bins.warehouse_id::UUID)));
CREATE POLICY interior_backend_command_scope ON public.manufacturing_command_idempotency
 AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime
 USING(starts_with(business_key,current_setting('app.interior_order_id',true)||':'))
 WITH CHECK(starts_with(business_key,current_setting('app.interior_order_id',true)||':'));
CREATE POLICY interior_backend_command_scope ON logistics.stock_out_idempotency
 AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime
 USING(starts_with(idempotency_key,current_setting('app.interior_order_id',true)||':'))
 WITH CHECK(starts_with(idempotency_key,current_setting('app.interior_order_id',true)||':'));
CREATE POLICY interior_backend_command_scope ON logistics.stock_in_idempotency
 AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime
 USING(starts_with(idempotency_key,current_setting('app.interior_order_id',true)||':'))
 WITH CHECK(starts_with(idempotency_key,current_setting('app.interior_order_id',true)||':'));
COMMIT;
