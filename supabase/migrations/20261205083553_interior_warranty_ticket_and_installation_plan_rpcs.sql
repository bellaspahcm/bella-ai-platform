-- Product-local additive RPCs for completing Warranty Ticket lifecycle updates
-- and Installation Plan / Room Progress persistence under scoped RBAC & audit logging.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE OR REPLACE FUNCTION public.interior_update_warranty_ticket(
  p_ticket_id uuid,
  p_status text,
  p_assigned_technician text DEFAULT NULL,
  p_scheduled_fix_date date DEFAULT NULL,
  p_resolution_details text DEFAULT NULL,
  p_supplier_chargeback_eligible boolean DEFAULT NULL
)
RETURNS TABLE(status text, reason text, ticket jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_tenant uuid := public.interior_actor_tenant();
  v_actor uuid := auth.uid();
  v_ticket public.interior_warranty_service_tickets%ROWTYPE;
  v_updated public.interior_warranty_service_tickets%ROWTYPE;
  v_effective_resolution text;
  v_now timestamptz := statement_timestamp();
BEGIN
  IF v_tenant IS NULL OR v_actor IS NULL OR COALESCE(auth.jwt()->>'role', '') <> 'authenticated' THEN
    RETURN QUERY SELECT 'DENIED'::text, 'ACTIVE_ACTOR_REQUIRED'::text, NULL::jsonb;
    RETURN;
  END IF;

  IF p_ticket_id IS NULL
     OR p_status IS NULL
     OR p_status NOT IN ('submitted', 'assigned', 'in_progress', 'resolved', 'closed')
     OR (p_assigned_technician IS NOT NULL AND length(trim(p_assigned_technician)) > 200)
     OR (p_resolution_details IS NOT NULL AND length(trim(p_resolution_details)) > 4000) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'INVALID_WARRANTY_TICKET_UPDATE_INPUT'::text, NULL::jsonb;
    RETURN;
  END IF;

  SELECT * INTO v_ticket
  FROM public.interior_warranty_service_tickets t
  WHERE t.id = p_ticket_id AND t.tenant_id = v_tenant
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'DENIED'::text, 'WARRANTY_TICKET_NOT_FOUND'::text, NULL::jsonb;
    RETURN;
  END IF;

  IF NOT public.interior_has_permission('interior:warranty:update', v_tenant, v_ticket.project_id, NULL) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'WARRANTY_UPDATE_PERMISSION_REQUIRED'::text, NULL::jsonb;
    RETURN;
  END IF;

  IF p_status = 'closed'
     AND NOT public.interior_has_permission('interior:warranty:close', v_tenant, v_ticket.project_id, NULL) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'WARRANTY_CLOSE_PERMISSION_REQUIRED'::text, NULL::jsonb;
    RETURN;
  END IF;

  IF v_ticket.status = 'closed' AND p_status <> 'closed' THEN
    RETURN QUERY SELECT 'DENIED'::text, 'WARRANTY_TICKET_ALREADY_CLOSED'::text, NULL::jsonb;
    RETURN;
  END IF;

  v_effective_resolution := COALESCE(
    NULLIF(trim(COALESCE(p_resolution_details, '')), ''),
    NULLIF(trim(COALESCE(v_ticket.resolution_details, '')), '')
  );
  IF p_status IN ('resolved', 'closed') AND v_effective_resolution IS NULL THEN
    RETURN QUERY SELECT 'DENIED'::text, 'WARRANTY_RESOLUTION_DETAILS_REQUIRED'::text, NULL::jsonb;
    RETURN;
  END IF;

  UPDATE public.interior_warranty_service_tickets t
  SET
    status = p_status,
    assigned_technician = CASE
      WHEN p_assigned_technician IS NOT NULL THEN NULLIF(trim(p_assigned_technician), '')
      ELSE t.assigned_technician
    END,
    scheduled_fix_date = COALESCE(p_scheduled_fix_date, t.scheduled_fix_date),
    resolution_details = v_effective_resolution,
    supplier_chargeback_eligible = COALESCE(p_supplier_chargeback_eligible, t.supplier_chargeback_eligible),
    resolved_date = CASE
      WHEN p_status IN ('resolved', 'closed') THEN COALESCE(t.resolved_date, v_now)
      ELSE NULL
    END,
    updated_at = v_now
  WHERE t.id = v_ticket.id AND t.tenant_id = v_tenant
  RETURNING * INTO v_updated;

  INSERT INTO public.audit_logs(tenant_id, table_name, record_id, action, old_data, new_data, changed_by_id, created_at)
  VALUES (
    v_tenant,
    'interior_warranty_service_tickets',
    v_updated.id,
    'UPDATE',
    jsonb_build_object('status', v_ticket.status, 'assigned_technician', v_ticket.assigned_technician,
      'scheduled_fix_date', v_ticket.scheduled_fix_date, 'resolved_date', v_ticket.resolved_date),
    jsonb_build_object('status', v_updated.status, 'assigned_technician', v_updated.assigned_technician,
      'scheduled_fix_date', v_updated.scheduled_fix_date, 'resolved_date', v_updated.resolved_date,
      'resolution_details', v_updated.resolution_details,
      'supplier_chargeback_eligible', v_updated.supplier_chargeback_eligible),
    v_actor,
    v_now
  );

  RETURN QUERY SELECT
    'COMMITTED'::text,
    'WARRANTY_TICKET_UPDATED'::text,
    jsonb_build_object(
      'id', v_updated.id,
      'tenantId', v_updated.tenant_id,
      'warrantyId', v_updated.certificate_id,
      'projectId', v_updated.project_id,
      'reportedByUserId', v_updated.reported_by_user_id,
      'reportedByContact', v_updated.reported_by_contact,
      'ticketNumber', v_updated.ticket_number,
      'reportedDate', v_updated.reported_date,
      'customerReport', v_updated.customer_report,
      'roomZoneName', v_updated.room_zone_name,
      'itemName', v_updated.item_name,
      'defectCategory', v_updated.defect_category,
      'priority', v_updated.priority,
      'status', v_updated.status,
      'assignedTechnician', v_updated.assigned_technician,
      'scheduledFixDate', v_updated.scheduled_fix_date,
      'resolvedDate', v_updated.resolved_date,
      'resolutionDetails', v_updated.resolution_details,
      'supplierChargebackEligible', v_updated.supplier_chargeback_eligible,
      'updatedAt', v_updated.updated_at
    );
END;
$$;
ALTER FUNCTION public.interior_update_warranty_ticket(uuid, text, text, date, text, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.interior_update_warranty_ticket(uuid, text, text, date, text, boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.interior_update_warranty_ticket(uuid, text, text, date, text, boolean) TO authenticated;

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
    'CREATE',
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

CREATE OR REPLACE FUNCTION public.interior_update_room_installation(
  p_room_id uuid,
  p_status text,
  p_progress_percent integer,
  p_installer_team_leader text DEFAULT NULL,
  p_target_install_date date DEFAULT NULL
)
RETURNS TABLE(status text, reason text, room jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_tenant uuid := public.interior_actor_tenant();
  v_actor uuid := auth.uid();
  v_room public.interior_site_room_installations%ROWTYPE;
  v_updated public.interior_site_room_installations%ROWTYPE;
  v_project_id uuid;
  v_overall integer;
  v_effective_progress integer;
  v_now timestamptz := statement_timestamp();
BEGIN
  IF v_tenant IS NULL OR v_actor IS NULL OR COALESCE(auth.jwt()->>'role', '') <> 'authenticated' THEN
    RETURN QUERY SELECT 'DENIED'::text, 'ACTIVE_ACTOR_REQUIRED'::text, NULL::jsonb;
    RETURN;
  END IF;

  IF p_room_id IS NULL
     OR p_status IS NULL
     OR p_status NOT IN ('not_delivered', 'pending', 'installing', 'in_progress', 'punch_listed', 'completed')
     OR p_progress_percent IS NULL OR p_progress_percent < 0 OR p_progress_percent > 100
     OR (p_installer_team_leader IS NOT NULL AND length(trim(p_installer_team_leader)) > 160) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'INVALID_ROOM_INSTALLATION_INPUT'::text, NULL::jsonb;
    RETURN;
  END IF;

  SELECT r.id, r.tenant_id, r.plan_id, r.room_zone_id, r.room_zone_name,
         r.status, r.installer_team_leader, r.progress_percent, r.target_install_date,
         r.completed_date, p.project_id
  INTO v_room.id, v_room.tenant_id, v_room.plan_id, v_room.room_zone_id, v_room.room_zone_name,
       v_room.status, v_room.installer_team_leader, v_room.progress_percent, v_room.target_install_date,
       v_room.completed_date, v_project_id
  FROM public.interior_site_room_installations r
  JOIN public.interior_site_installation_plans p
    ON p.id = r.plan_id AND p.tenant_id = r.tenant_id
  WHERE r.id = p_room_id AND r.tenant_id = v_tenant
  FOR UPDATE OF r;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'DENIED'::text, 'ROOM_INSTALLATION_NOT_FOUND'::text, NULL::jsonb;
    RETURN;
  END IF;

  IF NOT public.interior_has_permission('interior:installation:update', v_tenant, v_project_id, NULL) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'INSTALLATION_UPDATE_PERMISSION_REQUIRED'::text, NULL::jsonb;
    RETURN;
  END IF;

  v_effective_progress := CASE WHEN p_status = 'completed' THEN 100 ELSE p_progress_percent END;

  UPDATE public.interior_site_room_installations r
  SET
    status = p_status,
    progress_percent = v_effective_progress,
    installer_team_leader = COALESCE(NULLIF(trim(COALESCE(p_installer_team_leader, '')), ''), r.installer_team_leader),
    target_install_date = COALESCE(p_target_install_date, r.target_install_date),
    completed_date = CASE
      WHEN p_status = 'completed' THEN COALESCE(r.completed_date, v_now)
      ELSE NULL
    END
  WHERE r.id = v_room.id AND r.tenant_id = v_tenant
  RETURNING * INTO v_updated;

  SELECT COALESCE(ROUND(AVG(r.progress_percent))::integer, 0)
  INTO v_overall
  FROM public.interior_site_room_installations r
  WHERE r.tenant_id = v_tenant AND r.plan_id = v_room.plan_id;

  UPDATE public.interior_site_installation_plans p
  SET overall_progress_percent = v_overall
  WHERE p.id = v_room.plan_id AND p.tenant_id = v_tenant;

  INSERT INTO public.audit_logs(tenant_id, table_name, record_id, action, old_data, new_data, changed_by_id, created_at)
  VALUES (
    v_tenant,
    'interior_site_room_installations',
    v_updated.id,
    'UPDATE',
    jsonb_build_object('status', v_room.status, 'progress_percent', v_room.progress_percent,
      'installer_team_leader', v_room.installer_team_leader, 'target_install_date', v_room.target_install_date),
    jsonb_build_object('status', v_updated.status, 'progress_percent', v_updated.progress_percent,
      'installer_team_leader', v_updated.installer_team_leader, 'target_install_date', v_updated.target_install_date,
      'overall_progress_percent', v_overall),
    v_actor,
    v_now
  );

  RETURN QUERY SELECT
    'COMMITTED'::text,
    'ROOM_INSTALLATION_UPDATED'::text,
    jsonb_build_object(
      'id', v_updated.id,
      'tenantId', v_updated.tenant_id,
      'planId', v_updated.plan_id,
      'projectId', v_project_id,
      'roomZoneId', v_updated.room_zone_id,
      'roomZoneName', v_updated.room_zone_name,
      'status', v_updated.status,
      'installerTeamLeader', v_updated.installer_team_leader,
      'progressPercent', v_updated.progress_percent,
      'targetInstallDate', v_updated.target_install_date,
      'completedDate', v_updated.completed_date,
      'overallProgressPercent', v_overall
    );
END;
$$;
ALTER FUNCTION public.interior_update_room_installation(uuid, text, integer, text, date) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.interior_update_room_installation(uuid, text, integer, text, date) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.interior_update_room_installation(uuid, text, integer, text, date) TO authenticated;

COMMIT;
