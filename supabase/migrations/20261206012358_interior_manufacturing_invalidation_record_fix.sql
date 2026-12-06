BEGIN;
CREATE OR REPLACE FUNCTION public.interior_invalidate_manufacturing_execution()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_order UUID;v_project UUID;
BEGIN
 v_order:=CASE WHEN TG_TABLE_NAME='manufacturing_production_orders' THEN (to_jsonb(NEW)->>'id')::UUID ELSE (to_jsonb(NEW)->>'production_order_id')::UUID END;
 SELECT (source_snapshot #>> '{source,project_id}')::UUID INTO v_project FROM public.manufacturing_interior_releases WHERE tenant_id=NEW.tenant_id AND production_order_id=v_order;
 IF v_project IS NOT NULL THEN
   INSERT INTO public.interior_production_invalidations(tenant_id,project_id) VALUES(NEW.tenant_id,v_project)
     ON CONFLICT(project_id) DO UPDATE SET revision=interior_production_invalidations.revision+1;
 END IF;
 RETURN NEW;
END $$;
COMMIT;
