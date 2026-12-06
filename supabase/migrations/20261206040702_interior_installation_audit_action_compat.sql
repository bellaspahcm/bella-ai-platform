-- Correct the installation audit verb to the existing audit_logs_action_check vocabulary.
-- Keep the existing project permission checks, SECURITY DEFINER owner, and grants unchanged.

CREATE OR REPLACE FUNCTION public.interior_create_installation_plan(
  p_project_id uuid,
  p_plan_number text,
  p_site_supervisor_name text,
  p_scheduled_start_date date,
  p_scheduled_end_date date,
  p_rooms jsonb
)
RETURNS TABLE(status text, reason text, plan jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_tenant uuid := public.interior_actor_tenant();
  v_actor uuid := auth.uid();
  v_plan public.interior_site_installation_plans%ROWTYPE;
  v_room jsonb;
  v_zone_id uuid;
  v_zone_name text;
  v_leader text;
  v_target_date date;
  v_rooms_json jsonb;
  v_now timestamptz := statement_timestamp();
BEGIN
  IF v_tenant IS NULL OR v_actor IS NULL OR COALESCE(auth.jwt()->>'role', '') <> 'authenticated' THEN
    RETURN QUERY SELECT 'DENIED'::text, 'ACTIVE_ACTOR_REQUIRED'::text, NULL::jsonb;
    RETURN;
  END IF;

  IF p_project_id IS NULL
     OR NULLIF(trim(COALESCE(p_plan_number, '')), '') IS NULL OR length(trim(p_plan_number)) > 80
     OR NULLIF(trim(COALESCE(p_site_supervisor_name, '')), '') IS NULL OR length(trim(p_site_supervisor_name)) > 160
     OR p_scheduled_start_date IS NULL OR p_scheduled_end_date IS NULL
     OR p_scheduled_end_date < p_scheduled_start_date
     OR p_rooms IS NULL OR jsonb_typeof(p_rooms) <> 'array'
     OR jsonb_array_length(p_rooms) < 1 OR jsonb_array_length(p_rooms) > 100 THEN
    RETURN QUERY SELECT 'DENIED'::text, 'INVALID_INSTALLATION_PLAN_INPUT'::text, NULL::jsonb;
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.interior_projects p WHERE p.id = p_project_id AND p.tenant_id = v_tenant) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'PROJECT_NOT_FOUND'::text, NULL::jsonb;
    RETURN;
  END IF;

  IF NOT public.interior_has_permission('interior:installation:create', v_tenant, p_project_id, NULL) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'INSTALLATION_CREATE_PERMISSION_REQUIRED'::text, NULL::jsonb;
    RETURN;
  END IF;

  INSERT INTO public.interior_site_installation_plans(
    tenant_id, project_id, plan_number, site_supervisor_id, site_supervisor_name,
    scheduled_start_date, scheduled_end_date, overall_progress_percent, created_at
  ) VALUES (
    v_tenant, p_project_id, trim(p_plan_number), v_actor::text, trim(p_site_supervisor_name),
    p_scheduled_start_date, p_scheduled_end_date, 0, v_now
  )
  RETURNING * INTO v_plan;

  FOR v_room IN SELECT * FROM jsonb_array_elements(p_rooms)
  LOOP
    IF jsonb_typeof(v_room) <> 'object' THEN
      RAISE EXCEPTION 'INVALID_INSTALLATION_ROOM_ITEM';
    END IF;
    v_zone_name := NULLIF(trim(COALESCE(v_room->>'roomZoneName', '')), '');
    v_leader := NULLIF(trim(COALESCE(v_room->>'installerTeamLeader', '')), '');
    v_target_date := NULLIF(trim(COALESCE(v_room->>'targetInstallDate', '')), '')::date;
    IF v_zone_name IS NULL OR length(v_zone_name) > 160 OR v_leader IS NULL OR length(v_leader) > 160 OR v_target_date IS NULL THEN
      RAISE EXCEPTION 'INVALID_INSTALLATION_ROOM_ITEM';
    END IF;
    v_zone_id := NULL;
    IF NULLIF(trim(COALESCE(v_room->>'roomZoneId', '')), '') IS NOT NULL THEN
      v_zone_id := (v_room->>'roomZoneId')::uuid;
      IF NOT EXISTS (
        SELECT 1 FROM public.interior_project_room_zones z
        WHERE z.id = v_zone_id AND z.tenant_id = v_tenant AND z.project_id = p_project_id
      ) THEN
        RAISE EXCEPTION 'INSTALLATION_ROOM_ZONE_NOT_FOUND';
      END IF;
    END IF;

    INSERT INTO public.interior_site_room_installations(
      tenant_id, plan_id, room_zone_id, room_zone_name, status,
      installer_team_leader, progress_percent, target_install_date, completed_date
    ) VALUES (
      v_tenant, v_plan.id, v_zone_id, v_zone_name, 'not_delivered',
      v_leader, 0, v_target_date, NULL
    );
  END LOOP;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', r.id, 'tenantId', r.tenant_id, 'planId', r.plan_id, 'roomZoneId', r.room_zone_id,
    'roomZoneName', r.room_zone_name, 'status', r.status, 'installerTeamLeader', r.installer_team_leader,
    'progressPercent', r.progress_percent, 'targetInstallDate', r.target_install_date, 'completedDate', r.completed_date
  ) ORDER BY r.target_install_date, r.id), '[]'::jsonb)
  INTO v_rooms_json
  FROM public.interior_site_room_installations r
  WHERE r.tenant_id = v_tenant AND r.plan_id = v_plan.id;

  INSERT INTO public.audit_logs(tenant_id, table_name, record_id, action, old_data, new_data, changed_by_id, created_at)
  VALUES (
    v_tenant,
    'interior_site_installation_plans',
    v_plan.id,
    'INSERT',
    NULL,
    jsonb_build_object('project_id', p_project_id, 'plan_number', v_plan.plan_number,
      'scheduled_start_date', v_plan.scheduled_start_date, 'scheduled_end_date', v_plan.scheduled_end_date,
      'room_count', jsonb_array_length(v_rooms_json)),
    v_actor,
    v_now
  );

  RETURN QUERY SELECT
    'COMMITTED'::text,
    'INSTALLATION_PLAN_CREATED'::text,
    jsonb_build_object(
      'id', v_plan.id,
      'tenantId', v_plan.tenant_id,
      'projectId', v_plan.project_id,
      'planNumber', v_plan.plan_number,
      'siteSupervisorId', v_plan.site_supervisor_id,
      'siteSupervisorName', v_plan.site_supervisor_name,
      'scheduledStartDate', v_plan.scheduled_start_date,
      'scheduledEndDate', v_plan.scheduled_end_date,
      'overallProgressPercent', v_plan.overall_progress_percent,
      'rooms', v_rooms_json
    );
END;
$$;
ALTER FUNCTION public.interior_create_installation_plan(uuid, text, text, date, date, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.interior_create_installation_plan(uuid, text, text, date, date, jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.interior_create_installation_plan(uuid, text, text, date, date, jsonb) TO authenticated;
