'use strict';
const {readFileSync,writeFileSync}=require('node:fs');
const {join}=require('node:path');
const read=name=>readFileSync(join(process.cwd(),'supabase/migrations',name),'utf8');
function fn(source,name){
  const start=source.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
  if(start<0)throw new Error('SOURCE_FUNCTION_MISSING');
  const match=source.slice(start).match(/\$\$;\s*/);
  if(!match)throw new Error('FUNCTION_END_MISSING');
  return source.slice(start,start+match.index+match[0].length);
}
const units=read('20261203131000_interior_stock_source_units.sql');
let sql='-- Reject invalid source balances before reservation or movement.\nBEGIN;\n';
sql+=fn(units,'public.logistics_link_interior_inventory_item').replace(
  "IF NOT FOUND OR length(btrim(COALESCE(v_item.sku,'')))=0",
  "IF NOT FOUND OR v_item.stock_level IS NULL OR v_item.stock_level<0 OR v_item.stock_level::TEXT IN ('NaN','Infinity','-Infinity') OR length(btrim(COALESCE(v_item.sku,'')))=0");
sql+=fn(read('20261203120500_logistics_interior_legacy_stock_adapter.sql'),'logistics.guard_interior_legacy_stock')
  .replace('IF NEW.stock_level::TEXT','IF NEW.stock_level IS NULL OR NEW.stock_level::TEXT');
sql+=fn(units,'public.manufacturing_release_interior_item')
  .replace('IF v_legacy.unit IS DISTINCT FROM v_component.uom THEN',`IF v_legacy.stock_level IS NULL OR v_legacy.stock_level<0 OR v_legacy.stock_level::TEXT IN ('NaN','Infinity','-Infinity') THEN
        RAISE EXCEPTION 'MANUFACTURING_STOCK_BALANCE_INVALID' USING ERRCODE='23514';
      END IF;
      IF v_legacy.unit IS DISTINCT FROM v_component.uom THEN`)
  .replace('      v_take := least(v_remaining,greatest(v_lot.quantity_available,0));',`      IF v_lot.quantity_available IS NULL OR v_lot.quantity_available<0 OR v_lot.quantity_available::TEXT IN ('NaN','Infinity','-Infinity') THEN
        RAISE EXCEPTION 'MANUFACTURING_STOCK_BALANCE_INVALID' USING ERRCODE='23514';
      END IF;
      v_take := least(v_remaining,v_lot.quantity_available);
      IF v_lot.serial_number IS NOT NULL AND (v_take>1 OR v_take<>trunc(v_take)) THEN
        RAISE EXCEPTION 'MANUFACTURING_SERIAL_QUANTITY_INVALID' USING ERRCODE='23514';
      END IF;`);
sql+=fn(read('20261203121500_logistics_legacy_stock_movements.sql'),'public.logistics_change_interior_legacy_stock')
  .replace("IF NOT FOUND THEN RAISE EXCEPTION 'INVENTORY_SOURCE_NOT_FOUND'", "IF NOT FOUND OR v_item.stock_level IS NULL OR v_item.stock_level<0 OR v_item.stock_level::TEXT IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'INVENTORY_SOURCE_NOT_FOUND'");
sql+='COMMIT;\n';
const file='20261203132000_interior_stock_balance_guards.sql';
writeFileSync(join(process.cwd(),'supabase/migrations',file),sql);console.log(file);
