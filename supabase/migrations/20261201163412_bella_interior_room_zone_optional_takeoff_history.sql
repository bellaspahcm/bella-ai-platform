-- The canonical takeoff table is present in Production, but isolated E2E profiles
-- may not install that feature. Preserve the history guard wherever the table exists.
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
  v_zone_in_use boolean := false;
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

  v_zone_in_use :=
    EXISTS (SELECT 1 FROM public.interior_boq_items i WHERE i.room_zone_id = p_zone_id)
    OR EXISTS (SELECT 1 FROM public.interior_design_assets a WHERE a.room_zone_id = p_zone_id)
    OR EXISTS (SELECT 1 FROM public.interior_boq_item_history h WHERE h.room_zone_id = p_zone_id)
    OR EXISTS (SELECT 1 FROM public.interior_site_room_installations s WHERE s.room_zone_id = p_zone_id);

  IF NOT v_zone_in_use
     AND pg_catalog.to_regclass('public.interior_takeoff_components') IS NOT NULL THEN
    EXECUTE
      'SELECT EXISTS (
         SELECT 1 FROM public.interior_takeoff_components c WHERE c.room_zone_id = $1
       )'
      INTO v_zone_in_use
      USING p_zone_id;
  END IF;

  IF v_zone_in_use THEN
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

REVOKE ALL ON FUNCTION public.interior_delete_project_room_zone(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.interior_delete_project_room_zone(uuid, uuid) TO authenticated;
