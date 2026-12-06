BEGIN;
-- ============================================================================
-- Bella Manufacturing OS - Lot Genealogy Evidence Binding
-- ============================================================================
-- Scope:
--   - Persist verified Logistics material issue evidence on Manufacturing execution.
--   - Enable read-only material-to-finished lot genealogy queries.
--
-- Explicitly not included:
--   - Logistics stock mutation or Logistics kernel/schema changes
--   - Finance posting / WIP / costing / variance
--   - Planning / Scheduling / MRP
--   - UI/API/runtime route registration
--   - ProductRegistry registration
-- ============================================================================

ALTER TABLE public.manufacturing_production_executions
  ADD COLUMN IF NOT EXISTS material_issue_evidence JSONB;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.manufacturing_production_executions'::regclass
      AND conname = 'ck_manufacturing_execution_material_issue_evidence_object'
  ) THEN
    ALTER TABLE public.manufacturing_production_executions
      ADD CONSTRAINT ck_manufacturing_execution_material_issue_evidence_object
      CHECK (
        material_issue_evidence IS NULL OR
        jsonb_typeof(material_issue_evidence) = 'object'
      );
  END IF;
END $$;

-- zero-downtime: allow blocking-index - Manufacturing execution scope is MVP-sized and additive.
CREATE INDEX IF NOT EXISTS idx_manufacturing_executions_material_lot
  ON public.manufacturing_production_executions (
    tenant_id,
    factory_org_unit_id,
    ((material_issue_evidence #>> '{itemId}')),
    ((material_issue_evidence #>> '{lotNumber}'))
  )
  WHERE material_issue_evidence IS NOT NULL;

-- zero-downtime: allow blocking-index - supports read-only FGR lot lookup over persisted completion evidence.
CREATE INDEX IF NOT EXISTS idx_manufacturing_completions_receipt_evidence_gin
  ON public.manufacturing_production_order_completions
  USING GIN (receipt_evidence jsonb_path_ops);

COMMENT ON COLUMN public.manufacturing_production_executions.material_issue_evidence IS
  'Manufacturing: verified public Logistics Stock-Out evidence persisted for read-only lot genealogy. No Logistics write.';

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
    'started_at',(SELECT min(started_at) FROM public.manufacturing_operation_progress WHERE tenant_id=po.tenant_id AND production_order_id=po.id),
    'routing_total_operations',(SELECT count(*) FROM public.manufacturing_operation_progress WHERE tenant_id=po.tenant_id AND production_order_id=po.id AND required),
    'routing_completed_operations',(SELECT count(*) FROM public.manufacturing_operation_progress WHERE tenant_id=po.tenant_id AND production_order_id=po.id AND required AND status='completed'),
    'boq_item_id',po.source_snapshot #>> '{source,boq_item_id}'
  ) ORDER BY po.id),'[]'::JSONB) INTO v_orders FROM selected po LEFT JOIN public.users actor ON actor.id=po.created_by AND actor.tenant_id=po.tenant_id;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',line.id,'tenant_id',line.tenant_id,'production_order_id',line.production_order_id,
    'item_name',item.item_name,'room_zone_name',item.room_zone_name,
    'current_stage',COALESCE((SELECT ro.operation_code FROM public.manufacturing_operation_progress pr
      JOIN public.manufacturing_routing_operations ro ON ro.tenant_id=pr.tenant_id AND ro.id=pr.routing_operation_id
      WHERE pr.tenant_id=v_tenant AND pr.production_order_line_id=line.id AND pr.status IN('in_progress','blocked','ready') ORDER BY ro.operation_sequence LIMIT 1),
      CASE WHEN EXISTS(SELECT 1 FROM public.manufacturing_operation_progress pr WHERE pr.tenant_id=v_tenant AND pr.production_order_line_id=line.id AND pr.status<>'completed') THEN 'queued'
      ELSE (SELECT ro.operation_code FROM public.manufacturing_operation_progress pr JOIN public.manufacturing_routing_operations ro ON ro.tenant_id=pr.tenant_id AND ro.id=pr.routing_operation_id
        WHERE pr.tenant_id=v_tenant AND pr.production_order_line_id=line.id AND pr.status='completed' ORDER BY ro.operation_sequence DESC LIMIT 1) END),
    'routing_stages',(SELECT COALESCE(jsonb_agg(jsonb_build_object('key',ro.operation_code,'label',ro.operation_name,'status',pr.status,
      'startedAt',pr.started_at,'completedAt',pr.completed_at,'completedQuantity',pr.completed_quantity) ORDER BY ro.operation_sequence),'[]'::JSONB)
      FROM public.manufacturing_operation_progress pr JOIN public.manufacturing_routing_operations ro ON ro.tenant_id=pr.tenant_id AND ro.id=pr.routing_operation_id
      WHERE pr.tenant_id=v_tenant AND pr.production_order_line_id=line.id))),'[]'::JSONB) INTO v_items
    FROM jsonb_array_elements(v_orders) selected
    JOIN public.manufacturing_production_order_lines line ON line.production_order_id=(selected->>'id')::UUID AND line.tenant_id=v_tenant
    JOIN public.interior_boq_items item ON item.id=(selected->>'boq_item_id')::UUID AND item.tenant_id=v_tenant;
  RETURN jsonb_build_object('orders',v_orders,'items',v_items);
END $$;


CREATE OR REPLACE FUNCTION public.manufacturing_sync_interior_order_started()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.status='in_progress' AND OLD.status<>'in_progress' AND EXISTS(SELECT 1 FROM public.manufacturing_interior_releases WHERE tenant_id=NEW.tenant_id AND production_order_id=NEW.production_order_id) THEN
   UPDATE public.manufacturing_production_orders SET status='in_progress' WHERE id=NEW.production_order_id AND tenant_id=NEW.tenant_id AND status='released';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.manufacturing_sync_interior_order_started() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER interior_sync_production_started AFTER UPDATE OF status ON public.manufacturing_operation_progress FOR EACH ROW EXECUTE FUNCTION public.manufacturing_sync_interior_order_started();

COMMIT;
