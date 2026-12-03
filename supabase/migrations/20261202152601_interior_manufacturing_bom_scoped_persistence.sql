-- Interior BOM lineage is a product-owned link to Manufacturing's canonical BOM.
-- All writes are actor-authorized RPCs; authenticated direct Data API writes to
-- the link table are intentionally unavailable.
BEGIN;

CREATE TABLE public.interior_manufacturing_bom_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES public.interior_projects(id) ON DELETE RESTRICT,
  boq_id UUID NOT NULL REFERENCES public.interior_boqs(id) ON DELETE RESTRICT,
  boq_item_id UUID NOT NULL REFERENCES public.interior_boq_items(id) ON DELETE RESTRICT,
  design_revision_id UUID NOT NULL REFERENCES public.interior_design_revisions(id) ON DELETE RESTRICT,
  finished_good_item_id UUID NOT NULL REFERENCES logistics.items(id) ON DELETE RESTRICT,
  factory_org_unit_id UUID NOT NULL REFERENCES public.org_units(id) ON DELETE RESTRICT,
  manufacturing_bom_revision_id UUID NOT NULL,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT uq_interior_manufacturing_bom_link_revision
    UNIQUE (tenant_id, manufacturing_bom_revision_id),
  CONSTRAINT fk_interior_manufacturing_bom_link_revision_tenant
    FOREIGN KEY (tenant_id, manufacturing_bom_revision_id)
    REFERENCES public.manufacturing_bom_revisions(tenant_id, id)
    ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED
);

-- zero-downtime: allow blocking-index - This new product link table is empty before its first Production row.
CREATE INDEX idx_interior_manufacturing_bom_links_project
  ON public.interior_manufacturing_bom_links(tenant_id, project_id, boq_item_id, created_at DESC);

CREATE TABLE public.interior_manufacturing_bom_commands (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  actor_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  operation TEXT NOT NULL CHECK (operation IN ('create_bom', 'approve_bom')),
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 160),
  payload_hash TEXT NOT NULL,
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT uq_interior_manufacturing_bom_command
    UNIQUE (tenant_id, actor_user_id, operation, idempotency_key)
);

ALTER TABLE public.interior_manufacturing_bom_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interior_manufacturing_bom_commands ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.interior_manufacturing_bom_links FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.interior_manufacturing_bom_links TO authenticated;
REVOKE ALL ON public.interior_manufacturing_bom_commands FROM PUBLIC, anon, authenticated, service_role;

CREATE POLICY interior_manufacturing_bom_links_scoped_read
  ON public.interior_manufacturing_bom_links
  FOR SELECT TO authenticated
  USING (
    tenant_id = public.get_auth_tenant_id()
    AND (
      public.interior_has_permission('interior:boq:read', tenant_id, project_id, NULL)
      OR public.interior_has_permission('interior:bom:create', tenant_id, project_id, NULL)
      OR public.interior_has_permission('interior:bom:approve', tenant_id, project_id, NULL)
    )
  );

CREATE POLICY interior_manufacturing_bom_commands_no_direct_access
  ON public.interior_manufacturing_bom_commands
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (false)
  WITH CHECK (false);

CREATE OR REPLACE FUNCTION public.interior_manufacturing_direct_order_access_blocked(p_tenant_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_tenant_id UUID := public.get_auth_tenant_id();
BEGIN
  IF auth.uid() IS NULL OR v_actor_tenant_id IS NULL OR p_tenant_id IS DISTINCT FROM v_actor_tenant_id THEN
    RETURN FALSE;
  END IF;

  RETURN EXISTS (
    SELECT 1 FROM public.tenants tenant
    WHERE tenant.id = p_tenant_id
      AND tenant.product_key = 'bella_interior'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.interior_manufacturing_direct_order_access_blocked(UUID)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.interior_manufacturing_direct_order_access_blocked(UUID)
  TO authenticated;


CREATE POLICY interior_manufacturing_bom_revision_interior_scope
  ON public.manufacturing_bom_revisions
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (
    NOT public.interior_manufacturing_direct_order_access_blocked(manufacturing_bom_revisions.tenant_id)
    OR EXISTS (
      SELECT 1
      FROM public.interior_manufacturing_bom_links link
      WHERE link.tenant_id = manufacturing_bom_revisions.tenant_id
        AND link.manufacturing_bom_revision_id = manufacturing_bom_revisions.id
        AND (
          public.interior_has_permission('interior:boq:read', link.tenant_id, link.project_id, NULL)
          OR public.interior_has_permission('interior:bom:create', link.tenant_id, link.project_id, NULL)
          OR public.interior_has_permission('interior:bom:approve', link.tenant_id, link.project_id, NULL)
        )
    )
  )
  WITH CHECK (
    NOT public.interior_manufacturing_direct_order_access_blocked(manufacturing_bom_revisions.tenant_id)
    OR EXISTS (
      SELECT 1
      FROM public.interior_manufacturing_bom_links link
      WHERE link.tenant_id = manufacturing_bom_revisions.tenant_id
        AND link.manufacturing_bom_revision_id = manufacturing_bom_revisions.id
        AND (
          public.interior_has_permission('interior:bom:create', link.tenant_id, link.project_id, NULL)
          OR public.interior_has_permission('interior:bom:approve', link.tenant_id, link.project_id, NULL)
        )
    )
  );

CREATE POLICY interior_manufacturing_bom_components_interior_scope
  ON public.manufacturing_bom_components
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (
    NOT public.interior_manufacturing_direct_order_access_blocked(manufacturing_bom_components.tenant_id)
    OR EXISTS (
      SELECT 1
      FROM public.interior_manufacturing_bom_links link
      JOIN public.manufacturing_bom_revisions bom
        ON bom.tenant_id = link.tenant_id
       AND bom.id = link.manufacturing_bom_revision_id
      WHERE link.tenant_id = manufacturing_bom_components.tenant_id
        AND bom.id = manufacturing_bom_components.bom_revision_id
        AND (
          public.interior_has_permission('interior:boq:read', link.tenant_id, link.project_id, NULL)
          OR public.interior_has_permission('interior:bom:create', link.tenant_id, link.project_id, NULL)
          OR public.interior_has_permission('interior:bom:approve', link.tenant_id, link.project_id, NULL)
        )
    )
  )
  WITH CHECK (
    NOT public.interior_manufacturing_direct_order_access_blocked(manufacturing_bom_components.tenant_id)
    OR EXISTS (
      SELECT 1
      FROM public.interior_manufacturing_bom_links link
      JOIN public.manufacturing_bom_revisions bom
        ON bom.tenant_id = link.tenant_id
       AND bom.id = link.manufacturing_bom_revision_id
      WHERE link.tenant_id = manufacturing_bom_components.tenant_id
        AND bom.id = manufacturing_bom_components.bom_revision_id
        AND bom.status = 'draft'
        AND public.interior_has_permission('interior:bom:create', link.tenant_id, link.project_id, NULL)
    )
  );

-- The shared Manufacturing foundation is tenant/factory-scoped, but does not
-- enforce Interior's commercial-evidence and stock-reservation release gates.
-- Until the Interior adapter uses a canonical guarded command, authenticated
-- clients must not read or mutate its order, requirement, or command tables.
CREATE POLICY interior_manufacturing_orders_block_direct_access
  ON public.manufacturing_production_orders
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.interior_manufacturing_direct_order_access_blocked(tenant_id))
  WITH CHECK (NOT public.interior_manufacturing_direct_order_access_blocked(tenant_id));

CREATE POLICY interior_manufacturing_order_lines_block_direct_access
  ON public.manufacturing_production_order_lines
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.interior_manufacturing_direct_order_access_blocked(tenant_id))
  WITH CHECK (NOT public.interior_manufacturing_direct_order_access_blocked(tenant_id));

CREATE POLICY interior_manufacturing_requirements_block_direct_access
  ON public.manufacturing_material_requirements
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.interior_manufacturing_direct_order_access_blocked(tenant_id))
  WITH CHECK (NOT public.interior_manufacturing_direct_order_access_blocked(tenant_id));

CREATE POLICY interior_manufacturing_command_log_block_direct_access
  ON public.manufacturing_command_idempotency
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.interior_manufacturing_direct_order_access_blocked(tenant_id))
  WITH CHECK (NOT public.interior_manufacturing_direct_order_access_blocked(tenant_id));

CREATE OR REPLACE FUNCTION public.interior_guard_bom_link()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_project RECORD;
BEGIN
  IF v_actor IS NULL
     OR NEW.tenant_id IS DISTINCT FROM public.get_auth_tenant_id()
     OR NEW.created_by IS DISTINCT FROM v_actor
     OR NOT public.interior_has_permission('interior:bom:create', NEW.tenant_id, NEW.project_id, NULL) THEN
    RAISE EXCEPTION 'INTERIOR_BOM_CREATE_DENIED' USING ERRCODE = '42501';
  END IF;

  SELECT p.id, b.id AS boq_id, b.design_revision_id, b.status AS boq_status,
         r.project_id AS revision_project_id, r.status AS revision_status
    INTO v_project
  FROM public.interior_projects p
  JOIN public.interior_boqs b ON b.project_id = p.id AND b.tenant_id = p.tenant_id
  JOIN public.interior_design_revisions r ON r.id = b.design_revision_id AND r.tenant_id = b.tenant_id
  WHERE p.id = NEW.project_id
    AND p.tenant_id = NEW.tenant_id
    AND b.id = NEW.boq_id
    AND b.status IN ('approved', 'locked_for_contract')
    AND r.project_id = p.id
    AND r.status = 'approved';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INTERIOR_BOM_APPROVED_BOQ_AND_DESIGN_REQUIRED' USING ERRCODE = '23514';
  END IF;

  IF v_project.design_revision_id IS DISTINCT FROM NEW.design_revision_id
     OR NOT EXISTS (
       SELECT 1 FROM public.interior_boq_items item
       WHERE item.id = NEW.boq_item_id
         AND item.tenant_id = NEW.tenant_id
         AND item.boq_id = NEW.boq_id
     ) THEN
    RAISE EXCEPTION 'INTERIOR_BOM_SOURCE_MISMATCH' USING ERRCODE = '23514';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM logistics.items finished_good
    WHERE finished_good.id = NEW.finished_good_item_id
      AND finished_good.tenant_id = NEW.tenant_id
      AND finished_good.status = 'ACTIVE'
      AND finished_good.type IN ('GOODS', 'KIT', 'BUNDLE')
      AND lower(btrim(finished_good.category)) = 'finished_good'
  ) THEN
    RAISE EXCEPTION 'INTERIOR_BOM_FINISHED_GOOD_NOT_FOUND' USING ERRCODE = '23503';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.org_units factory
    JOIN public.user_org_unit_access access
      ON access.tenant_id = factory.tenant_id
     AND access.org_unit_id = factory.id
     AND access.user_id = v_actor
    WHERE factory.id = NEW.factory_org_unit_id
      AND factory.tenant_id = NEW.tenant_id
      AND factory.unit_type = 'factory'
      AND factory.is_active
  ) THEN
    RAISE EXCEPTION 'INTERIOR_BOM_FACTORY_ACCESS_REQUIRED' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_interior_guard_bom_link
  BEFORE INSERT ON public.interior_manufacturing_bom_links
  FOR EACH ROW EXECUTE FUNCTION public.interior_guard_bom_link();

CREATE OR REPLACE FUNCTION public.interior_guard_manufacturing_bom_revision()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_tenant_is_interior BOOLEAN;
  v_project_id UUID;
  v_finished_good_item_id UUID;
BEGIN
  SELECT t.product_key = 'bella_interior'
    INTO v_tenant_is_interior
  FROM public.tenants t WHERE t.id = NEW.tenant_id;
  IF NOT COALESCE(v_tenant_is_interior, false) THEN
    RETURN NEW;
  END IF;

  SELECT link.project_id, link.finished_good_item_id INTO v_project_id, v_finished_good_item_id
  FROM public.interior_manufacturing_bom_links link
  WHERE link.tenant_id = NEW.tenant_id
    AND link.manufacturing_bom_revision_id = NEW.id;
  IF v_project_id IS NULL THEN
    RAISE EXCEPTION 'INTERIOR_BOM_SOURCE_LINK_REQUIRED' USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft'
       OR NEW.created_by IS DISTINCT FROM auth.uid()
       OR NEW.finished_good_item_id IS DISTINCT FROM v_finished_good_item_id::TEXT THEN
      RAISE EXCEPTION 'INTERIOR_BOM_DRAFT_SOURCE_MISMATCH' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.status IN ('approved', 'archived') THEN
      RAISE EXCEPTION 'MANUFACTURING_BOM_REVISION_IMMUTABLE' USING ERRCODE = '55000';
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.finished_good_item_id IS DISTINCT FROM OLD.finished_good_item_id
       OR NEW.revision_code IS DISTINCT FROM OLD.revision_code
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'INTERIOR_BOM_DRAFT_IDENTITY_IMMUTABLE' USING ERRCODE = '55000';
    END IF;
    IF NEW.status = 'approved' THEN
      IF OLD.status <> 'draft'
         OR NOT public.interior_has_permission('interior:bom:approve', NEW.tenant_id, v_project_id, NULL)
         OR NOT EXISTS (
           SELECT 1 FROM public.manufacturing_bom_components c
           WHERE c.tenant_id = NEW.tenant_id AND c.bom_revision_id = NEW.id
         ) THEN
        RAISE EXCEPTION 'INTERIOR_BOM_APPROVAL_DENIED_OR_EMPTY' USING ERRCODE = '42501';
      END IF;
      NEW.approved_by := auth.uid();
      NEW.approved_at := statement_timestamp();
    ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'INTERIOR_BOM_STATE_TRANSITION_INVALID' USING ERRCODE = '55000';
    ELSIF NEW.approved_by IS DISTINCT FROM OLD.approved_by
       OR NEW.approved_at IS DISTINCT FROM OLD.approved_at THEN
      RAISE EXCEPTION 'INTERIOR_BOM_APPROVAL_IDENTITY_IMMUTABLE' USING ERRCODE = '55000';
    END IF;
    NEW.updated_at := statement_timestamp();
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_interior_guard_manufacturing_bom_revision
  BEFORE INSERT OR UPDATE ON public.manufacturing_bom_revisions
  FOR EACH ROW EXECUTE FUNCTION public.interior_guard_manufacturing_bom_revision();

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
    SELECT item.base_uom INTO v_material_unit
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

CREATE TRIGGER trg_interior_guard_manufacturing_bom_component
  BEFORE INSERT OR UPDATE OR DELETE ON public.manufacturing_bom_components
  FOR EACH ROW EXECUTE FUNCTION public.interior_guard_manufacturing_bom_component();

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
                                          'unit', item.base_uom)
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
                                          'unit', item.base_uom)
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
        'finishedGoodUnit', finished_good.base_uom,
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
    SELECT item.sku_code, item.name, item.base_uom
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

CREATE OR REPLACE FUNCTION public.manufacturing_approve_interior_bom_revision(
  p_project_id UUID,
  p_bom_revision_id UUID,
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
  v_project UUID;
  v_status TEXT;
  v_payload_hash TEXT;
  v_existing_hash TEXT;
  v_existing_result JSONB;
  v_command_id UUID;
  v_result JSONB;
BEGIN
  IF v_actor IS NULL OR v_tenant IS NULL
     OR NOT public.interior_has_permission('interior:bom:approve', v_tenant, p_project_id, NULL) THEN
    RAISE EXCEPTION 'INTERIOR_BOM_APPROVAL_DENIED' USING ERRCODE = '42501';
  END IF;
  IF p_idempotency_key IS NULL OR length(p_idempotency_key) NOT BETWEEN 1 AND 160 THEN
    RAISE EXCEPTION 'INTERIOR_BOM_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;

  SELECT link.project_id, bom.status INTO v_project, v_status
  FROM public.interior_manufacturing_bom_links link
  JOIN public.manufacturing_bom_revisions bom
    ON bom.tenant_id = link.tenant_id AND bom.id = link.manufacturing_bom_revision_id
  WHERE link.tenant_id = v_tenant
    AND link.project_id = p_project_id
    AND link.manufacturing_bom_revision_id = p_bom_revision_id
  FOR UPDATE OF bom;
  IF v_project IS NULL THEN
    RAISE EXCEPTION 'INTERIOR_BOM_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  v_payload_hash := md5(jsonb_build_object('projectId', p_project_id, 'bomRevisionId', p_bom_revision_id)::text);
  INSERT INTO public.interior_manufacturing_bom_commands
    (tenant_id, actor_user_id, operation, idempotency_key, payload_hash)
  VALUES (v_tenant, v_actor, 'approve_bom', p_idempotency_key, v_payload_hash)
  ON CONFLICT (tenant_id, actor_user_id, operation, idempotency_key) DO NOTHING
  RETURNING id INTO v_command_id;
  IF v_command_id IS NULL THEN
    SELECT payload_hash, result INTO v_existing_hash, v_existing_result
    FROM public.interior_manufacturing_bom_commands
    WHERE tenant_id = v_tenant AND actor_user_id = v_actor
      AND operation = 'approve_bom' AND idempotency_key = p_idempotency_key;
    IF v_existing_hash IS DISTINCT FROM v_payload_hash THEN
      RAISE EXCEPTION 'INTERIOR_BOM_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
    END IF;
    RETURN v_existing_result;
  END IF;

  IF v_status = 'draft' THEN
    UPDATE public.manufacturing_bom_revisions
    SET status = 'approved', updated_at = statement_timestamp()
    WHERE tenant_id = v_tenant AND id = p_bom_revision_id;
  ELSIF v_status <> 'approved' THEN
    RAISE EXCEPTION 'INTERIOR_BOM_STATE_INVALID' USING ERRCODE = '55000';
  END IF;

  v_result := jsonb_build_object(
    'status', CASE WHEN v_status = 'approved' THEN 'EXISTS' ELSE 'COMMITTED' END,
    'bomRevisionId', p_bom_revision_id,
    'approvedBy', v_actor
  );
  UPDATE public.interior_manufacturing_bom_commands SET result = v_result WHERE id = v_command_id;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.interior_list_manufacturing_bom_data(UUID) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.interior_list_manufacturing_bom_data(UUID) TO authenticated;
REVOKE ALL ON FUNCTION public.manufacturing_create_interior_bom_revision(UUID, UUID, UUID, UUID, UUID, JSONB, TEXT) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.manufacturing_approve_interior_bom_revision(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated, service_role;
-- The scoped Manufacturing public commands are the only mutation entrypoints.
GRANT EXECUTE ON FUNCTION public.manufacturing_create_interior_bom_revision(UUID, UUID, UUID, UUID, UUID, JSONB, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.manufacturing_approve_interior_bom_revision(UUID, UUID, TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.interior_guard_bom_link() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.interior_guard_manufacturing_bom_revision() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.interior_guard_manufacturing_bom_component() FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
