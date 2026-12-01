-- Product-local, authenticated workflows for the initial BOQ draft and room
-- zone lifecycle. No table grants or business records are changed.
CREATE OR REPLACE FUNCTION public.interior_create_boq_draft(p_project_id uuid)
RETURNS TABLE(status text, reason text, boq_id uuid, version_number integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_tenant uuid := public.interior_actor_tenant();
  v_project public.interior_projects%ROWTYPE;
  v_actor_name text;
  v_existing public.interior_boqs%ROWTYPE;
  v_new_id uuid := gen_random_uuid();
  v_boq_number text;
BEGIN
  IF v_actor IS NULL OR v_tenant IS NULL OR p_project_id IS NULL THEN
    RETURN QUERY SELECT 'DENIED'::text, 'ACTIVE_ACTOR_AND_PROJECT_REQUIRED'::text, NULL::uuid, NULL::integer;
    RETURN;
  END IF;

  SELECT * INTO v_project
  FROM public.interior_projects p
  WHERE p.id = p_project_id AND p.tenant_id = v_tenant
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'DENIED'::text, 'PROJECT_NOT_FOUND'::text, NULL::uuid, NULL::integer;
    RETURN;
  END IF;
  IF NOT public.interior_has_permission('interior:boq:create', v_tenant, p_project_id, NULL) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'BOQ_CREATE_PERMISSION_REQUIRED'::text, NULL::uuid, NULL::integer;
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_project_id::text, 0));

  IF v_project.active_approved_revision_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.interior_design_revisions r
    WHERE r.id = v_project.active_approved_revision_id
      AND r.project_id = p_project_id
      AND r.tenant_id = v_tenant
      AND r.status = 'approved'
  ) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'APPROVED_DESIGN_REVISION_REQUIRED'::text, NULL::uuid, NULL::integer;
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.interior_design_assets a
    WHERE a.tenant_id = v_tenant
      AND a.revision_id = v_project.active_approved_revision_id
      AND lower(a.asset_type) IN (
        'technical_2d', 'cad_dwg', 'pdf_drawing', 'technical_drawing',
        '2d_cad', 'technical', 'cad', 'dwg', 'dxf'
      )
      AND NULLIF(btrim(a.file_url), '') IS NOT NULL
  ) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'APPROVED_TECHNICAL_DRAWING_REQUIRED'::text, NULL::uuid, NULL::integer;
    RETURN;
  END IF;

  SELECT * INTO v_existing
  FROM public.interior_boqs b
  WHERE b.tenant_id = v_tenant AND b.project_id = p_project_id
  ORDER BY b.version_number DESC, b.created_at DESC
  LIMIT 1;
  IF FOUND THEN
    RETURN QUERY SELECT 'EXISTS'::text, 'BOQ_ALREADY_EXISTS'::text, v_existing.id, v_existing.version_number;
    RETURN;
  END IF;

  SELECT NULLIF(btrim(actor.full_name), '')
  INTO v_actor_name
  FROM public.platform_current_actor_profile() actor
  WHERE actor.id = v_actor;
  v_actor_name := COALESCE(v_actor_name, 'Interior user');
  v_boq_number := 'BOQ-' || v_project.code || '-R1-' || upper(substr(replace(v_new_id::text, '-', ''), 1, 8));

  INSERT INTO public.interior_boqs (
    id, tenant_id, project_id, design_revision_id, boq_number, version_number, status,
    total_internal_cost, total_client_price, total_gross_margin, gross_margin_percent,
    prepared_by, prepared_by_user_id, updated_at
  ) VALUES (
    v_new_id, v_tenant, p_project_id, v_project.active_approved_revision_id,
    v_boq_number, 1, 'draft', 0, 0, 0, 0, v_actor_name, v_actor, statement_timestamp()
  );

  INSERT INTO public.audit_logs(
    tenant_id, table_name, record_id, action, old_data, new_data, changed_by_id, created_at
  ) VALUES (
    v_tenant, 'interior_boqs', v_new_id, 'INSERT', NULL,
    jsonb_build_object('id', v_new_id, 'project_id', p_project_id,
      'design_revision_id', v_project.active_approved_revision_id,
      'boq_number', v_boq_number, 'version_number', 1, 'status', 'draft'),
    v_actor, statement_timestamp()
  );
  RETURN QUERY SELECT 'COMMITTED'::text, 'BOQ_DRAFT_CREATED'::text, v_new_id, 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.interior_create_project_room_zone(
  p_project_id uuid,
  p_name text
)
RETURNS TABLE(status text, reason text, zone_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_tenant uuid := public.interior_actor_tenant();
  v_zone_id uuid := gen_random_uuid();
  v_project public.interior_projects%ROWTYPE;
  v_code text;
BEGIN
  IF v_actor IS NULL OR v_tenant IS NULL OR p_project_id IS NULL THEN
    RETURN QUERY SELECT 'DENIED'::text, 'ACTIVE_ACTOR_AND_PROJECT_REQUIRED'::text, NULL::uuid;
    RETURN;
  END IF;
  IF p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 1 AND 120 THEN
    RETURN QUERY SELECT 'DENIED'::text, 'ROOM_ZONE_NAME_INVALID'::text, NULL::uuid;
    RETURN;
  END IF;
  SELECT * INTO v_project
  FROM public.interior_projects p
  WHERE p.id = p_project_id AND p.tenant_id = v_tenant
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'DENIED'::text, 'PROJECT_NOT_FOUND'::text, NULL::uuid;
    RETURN;
  END IF;
  IF NOT public.interior_has_permission('interior:design:create', v_tenant, p_project_id, NULL) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'DESIGN_CREATE_PERMISSION_REQUIRED'::text, NULL::uuid;
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.interior_project_room_zones z
    WHERE z.tenant_id = v_tenant AND z.project_id = p_project_id
      AND lower(btrim(z.name)) = lower(btrim(p_name))
  ) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'ROOM_ZONE_NAME_ALREADY_EXISTS'::text, NULL::uuid;
    RETURN;
  END IF;
  v_code := 'RZ-' || upper(substr(replace(v_zone_id::text, '-', ''), 1, 8));

  INSERT INTO public.interior_project_room_zones(id, tenant_id, project_id, code, name, floor)
  VALUES (v_zone_id, v_tenant, p_project_id, v_code, btrim(p_name), 1);
  INSERT INTO public.audit_logs(
    tenant_id, table_name, record_id, action, old_data, new_data, changed_by_id, created_at
  ) VALUES (
    v_tenant, 'interior_project_room_zones', v_zone_id, 'INSERT', NULL,
    jsonb_build_object('id', v_zone_id, 'project_id', p_project_id, 'code', v_code, 'name', btrim(p_name)),
    v_actor, statement_timestamp()
  );
  RETURN QUERY SELECT 'COMMITTED'::text, 'ROOM_ZONE_CREATED'::text, v_zone_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.interior_delete_project_room_zone(
  p_project_id uuid,
  p_zone_id uuid
)
RETURNS TABLE(status text, reason text, zone_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_tenant uuid := public.interior_actor_tenant();
  v_project public.interior_projects%ROWTYPE;
  v_zone public.interior_project_room_zones%ROWTYPE;
BEGIN
  IF v_actor IS NULL OR v_tenant IS NULL OR p_project_id IS NULL OR p_zone_id IS NULL THEN
    RETURN QUERY SELECT 'DENIED'::text, 'ACTIVE_ACTOR_PROJECT_AND_ZONE_REQUIRED'::text, NULL::uuid;
    RETURN;
  END IF;
  SELECT * INTO v_project
  FROM public.interior_projects p
  WHERE p.id = p_project_id AND p.tenant_id = v_tenant
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'DENIED'::text, 'PROJECT_NOT_FOUND'::text, NULL::uuid;
    RETURN;
  END IF;
  IF NOT public.interior_has_permission('interior:design:update', v_tenant, p_project_id, NULL) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'DESIGN_UPDATE_PERMISSION_REQUIRED'::text, NULL::uuid;
    RETURN;
  END IF;
  SELECT * INTO v_zone
  FROM public.interior_project_room_zones z
  WHERE z.id = p_zone_id AND z.tenant_id = v_tenant AND z.project_id = p_project_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'DENIED'::text, 'ROOM_ZONE_NOT_FOUND'::text, NULL::uuid;
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.interior_boq_items i WHERE i.room_zone_id = p_zone_id)
     OR EXISTS (SELECT 1 FROM public.interior_design_assets a WHERE a.room_zone_id = p_zone_id)
     OR EXISTS (SELECT 1 FROM public.interior_boq_item_history h WHERE h.room_zone_id = p_zone_id)
     OR EXISTS (SELECT 1 FROM public.interior_site_room_installations s WHERE s.room_zone_id = p_zone_id)
     OR EXISTS (SELECT 1 FROM public.interior_takeoff_components c WHERE c.room_zone_id = p_zone_id) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'ROOM_ZONE_IN_USE'::text, p_zone_id;
    RETURN;
  END IF;

  DELETE FROM public.interior_project_room_zones z
  WHERE z.id = p_zone_id AND z.tenant_id = v_tenant AND z.project_id = p_project_id;
  INSERT INTO public.audit_logs(
    tenant_id, table_name, record_id, action, old_data, new_data, changed_by_id, created_at
  ) VALUES (
    v_tenant, 'interior_project_room_zones', p_zone_id, 'DELETE', to_jsonb(v_zone), NULL,
    v_actor, statement_timestamp()
  );
  RETURN QUERY SELECT 'COMMITTED'::text, 'ROOM_ZONE_DELETED'::text, p_zone_id;
END;
$$;

REVOKE ALL ON FUNCTION public.interior_create_boq_draft(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.interior_create_project_room_zone(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.interior_delete_project_room_zone(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.interior_create_boq_draft(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.interior_create_project_room_zone(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.interior_delete_project_room_zone(uuid, uuid) TO authenticated;
