'use strict';
const {readFileSync,writeFileSync}=require('node:fs');
const {join}=require('node:path');
const filename='20261203131000_interior_stock_source_units.sql';
const read=name=>readFileSync(join(process.cwd(),'supabase/migrations',name),'utf8');
function extract(source,name){
  const start=source.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  if(start<0)throw new Error(`Missing function: ${name}`);
  const match=source.slice(start).match(/\$\$;\s*/);
  if(!match)throw new Error(`Missing function terminator: ${name}`);
  return source.slice(start,start+match.index+match[0].length);
}
let sql=`-- Keep source stocking units and quantities; map catalogue codes only. No package-content conversion.\nBEGIN;\n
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
END $$;\n`;
sql+=extract(read('20261203120500_logistics_interior_legacy_stock_adapter.sql'),'logistics_link_interior_inventory_item')
  .replace("'raw_material',v_item.unit,","'raw_material',logistics.interior_source_uom(v_item.unit),");
sql+=extract(read('20261203121600_logistics_interior_setup.sql'),'manufacturing_register_interior_finished_good')
  .replace('v_existing.base_uom IS DISTINCT FROM v_source.unit','v_existing.base_uom IS DISTINCT FROM logistics.interior_source_uom(v_source.unit)')
  .replace("'finished_good',v_source.unit,","'finished_good',logistics.interior_source_uom(v_source.unit),");
const bom=read('20261202152601_interior_manufacturing_bom_scoped_persistence.sql');
for(const name of ['interior_guard_manufacturing_bom_component','interior_list_manufacturing_bom_data','manufacturing_create_interior_bom_revision']){
  sql+=extract(bom,name).replaceAll('item.base_uom','logistics.interior_item_source_unit(item.id,item.tenant_id)')
    .replaceAll('finished_good.base_uom','logistics.interior_item_source_unit(finished_good.id,finished_good.tenant_id)');
}
sql+=extract(read('20261203120000_manufacturing_interior_release_context.sql'),'manufacturing_resolve_interior_release')
  .replace('good.base_uom,','logistics.interior_item_source_unit(good.id,good.tenant_id) AS base_uom,');
sql+=extract(read('20261203121000_manufacturing_interior_atomic_release.sql'),'manufacturing_release_interior_item')
  .replace('item.base_uom=v_component.uom','logistics.interior_item_source_unit(item.id,item.tenant_id)=v_component.uom');
sql+=extract(read('20261203123000_manufacturing_interior_material_readback.sql'),'manufacturing_list_interior_order_materials')
  .replace("'unit',item.base_uom","'unit',logistics.interior_item_source_unit(item.id,item.tenant_id)");
sql+=`REVOKE ALL ON FUNCTION logistics.interior_source_uom(TEXT) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION logistics.interior_item_source_unit(UUID,UUID) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;\n`;
writeFileSync(join(process.cwd(),'supabase/migrations',filename),sql);console.log(filename);
