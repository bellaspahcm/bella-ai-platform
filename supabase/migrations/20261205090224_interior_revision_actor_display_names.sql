-- Record and resolve human display names for design revision creators & approvers
-- instead of exposing raw auth UUIDs while keeping *_user_id UUID FKs intact.

CREATE OR REPLACE FUNCTION public.interior_create_design_revision(
  p_project_id uuid,
  p_title text,
  p_version_number integer
)
RETURNS TABLE(status text, reason text, revision_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_tenant uuid := public.interior_actor_tenant();
  v_actor_name text;
  v_revision_id uuid;
BEGIN
  IF v_actor IS NULL OR v_tenant IS NULL THEN
    RETURN QUERY SELECT 'DENIED'::text, 'ACTIVE_ACTOR_REQUIRED'::text, NULL::uuid;
    RETURN;
  END IF;
  IF p_project_id IS NULL OR p_version_number IS NULL OR p_version_number < 1
    OR p_version_number > 10000 OR p_title IS NULL OR length(trim(p_title)) NOT BETWEEN 1 AND 300 THEN
    RETURN QUERY SELECT 'DENIED'::text, 'INVALID_REVISION_INPUT'::text, NULL::uuid;
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.interior_projects p
    WHERE p.id = p_project_id AND p.tenant_id = v_tenant
  ) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'PROJECT_NOT_FOUND'::text, NULL::uuid;
    RETURN;
  END IF;
  IF NOT public.interior_has_permission('interior:design:create', v_tenant, p_project_id, NULL) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'DESIGN_CREATE_PERMISSION_REQUIRED'::text, NULL::uuid;
    RETURN;
  END IF;

  SELECT COALESCE(
    NULLIF(btrim(u.full_name), ''),
    NULLIF(btrim(au.raw_user_meta_data->>'full_name'), ''),
    NULLIF(btrim(u.email), ''),
    NULLIF(btrim(au.email), ''),
    v_actor::text
  )
  INTO v_actor_name
  FROM auth.users au
  LEFT JOIN public.users u
    ON u.id = au.id
   AND u.tenant_id = v_tenant
  WHERE au.id = v_actor;
  v_actor_name := COALESCE(NULLIF(btrim(v_actor_name), ''), v_actor::text);

  BEGIN
    INSERT INTO public.interior_design_revisions(
      tenant_id, project_id, version_number, title, status,
      submitted_by, submitted_by_user_id, submitted_at
    ) VALUES (
      v_tenant, p_project_id, p_version_number, trim(p_title), 'draft',
      v_actor_name, v_actor, statement_timestamp()
    )
    RETURNING id INTO v_revision_id;
  EXCEPTION WHEN unique_violation THEN
    RETURN QUERY SELECT 'DENIED'::text, 'REVISION_NUMBER_ALREADY_EXISTS'::text, NULL::uuid;
    RETURN;
  END;

  INSERT INTO public.audit_logs(
    tenant_id, table_name, record_id, action, old_data, new_data, changed_by_id, created_at
  ) VALUES (
    v_tenant, 'interior_design_revisions', v_revision_id, 'INSERT', NULL,
    jsonb_build_object(
      'project_id', p_project_id,
      'version_number', p_version_number,
      'title', trim(p_title),
      'status', 'draft',
      'submitted_by', v_actor_name,
      'submitted_by_user_id', v_actor
    ),
    v_actor, statement_timestamp()
  );
  RETURN QUERY SELECT 'COMMITTED'::text, 'DESIGN_REVISION_CREATED'::text, v_revision_id;
END;
$$;

REVOKE ALL ON FUNCTION public.interior_create_design_revision(uuid, text, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.interior_create_design_revision(uuid, text, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.interior_approve_design_revision(
  p_revision_id uuid,
  p_approval_notes text DEFAULT NULL
)
RETURNS TABLE(status text, reason text, revision_id uuid, approved_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_tenant uuid := public.interior_actor_tenant();
  v_actor_name text;
  v_revision public.interior_design_revisions%ROWTYPE;
  v_project public.interior_projects%ROWTYPE;
  v_drawing_asset_id uuid;
  v_approved_at timestamptz := statement_timestamp();
BEGIN
  IF v_actor IS NULL OR v_tenant IS NULL THEN
    RETURN QUERY SELECT 'DENIED'::text, 'ACTIVE_ACTOR_REQUIRED'::text, NULL::uuid, NULL::timestamptz;
    RETURN;
  END IF;
  IF p_revision_id IS NULL OR (p_approval_notes IS NOT NULL AND length(trim(p_approval_notes)) > 2000) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'INVALID_APPROVAL_INPUT'::text, NULL::uuid, NULL::timestamptz;
    RETURN;
  END IF;

  SELECT * INTO v_revision
  FROM public.interior_design_revisions r
  WHERE r.id = p_revision_id AND r.tenant_id = v_tenant
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'DENIED'::text, 'REVISION_NOT_FOUND'::text, NULL::uuid, NULL::timestamptz;
    RETURN;
  END IF;
  IF NOT public.interior_has_permission('interior:design:approve', v_tenant, v_revision.project_id, NULL) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'DESIGN_APPROVAL_PERMISSION_REQUIRED'::text, NULL::uuid, NULL::timestamptz;
    RETURN;
  END IF;
  IF v_revision.status = 'approved' THEN
    RETURN QUERY SELECT 'DENIED'::text, 'REVISION_ALREADY_APPROVED'::text, v_revision.id, NULL::timestamptz;
    RETURN;
  END IF;
  IF v_revision.status NOT IN ('draft', 'in_review', 'client_review') THEN
    RETURN QUERY SELECT 'DENIED'::text, 'REVISION_STATE_NOT_APPROVABLE'::text, v_revision.id, NULL::timestamptz;
    RETURN;
  END IF;
  IF (v_revision.submitted_by_user_id IS NULL OR v_revision.submitted_by_user_id = v_actor)
     AND NOT public.interior_actor_is_scoped_owner_admin(v_tenant, v_revision.project_id) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'DESIGNER_CANNOT_APPROVE_OWN_REVISION'::text, v_revision.id, NULL::timestamptz;
    RETURN;
  END IF;

  SELECT a.id INTO v_drawing_asset_id
  FROM public.interior_design_assets a
  WHERE a.tenant_id = v_tenant AND a.revision_id = v_revision.id
    AND nullif(trim(a.file_url), '') IS NOT NULL
    AND (
      lower(trim(a.asset_type)) = ANY(ARRAY[
        'technical_2d', 'cad_dwg', 'pdf_drawing', 'technical_drawing', '2d_cad', 'technical', 'cad', 'dwg', 'dxf'
      ]::text[])
      OR lower(substring(
        split_part(split_part(trim(a.file_url), '?', 1), '#', 1)
        FROM '[.]([a-z0-9]{1,10})$'
      )) = ANY(ARRAY['dwg', 'dxf']::text[])
    )
  ORDER BY a.created_at, a.id
  LIMIT 1
  FOR SHARE OF a;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'DENIED'::text, 'TECHNICAL_DRAWING_REQUIRED'::text, v_revision.id, NULL::timestamptz;
    RETURN;
  END IF;

  SELECT * INTO v_project
  FROM public.interior_projects p
  WHERE p.id = v_revision.project_id AND p.tenant_id = v_tenant
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'DENIED'::text, 'PROJECT_NOT_FOUND'::text, v_revision.id, NULL::timestamptz;
    RETURN;
  END IF;

  SELECT COALESCE(
    NULLIF(btrim(u.full_name), ''),
    NULLIF(btrim(au.raw_user_meta_data->>'full_name'), ''),
    NULLIF(btrim(u.email), ''),
    NULLIF(btrim(au.email), ''),
    v_actor::text
  )
  INTO v_actor_name
  FROM auth.users au
  LEFT JOIN public.users u
    ON u.id = au.id
   AND u.tenant_id = v_tenant
  WHERE au.id = v_actor;
  v_actor_name := COALESCE(NULLIF(btrim(v_actor_name), ''), v_actor::text);

  UPDATE public.interior_design_revisions SET
    status = 'approved',
    approved_by = v_actor_name,
    approved_at = v_approved_at,
    approved_by_user_id = v_actor,
    change_summary = coalesce(nullif(trim(p_approval_notes), ''), v_revision.change_summary, 'Approved for production')
  WHERE id = v_revision.id AND tenant_id = v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Interior design revision approval update failed';
  END IF;

  UPDATE public.interior_projects SET
    active_approved_revision_id = v_revision.id,
    updated_at = v_approved_at
  WHERE id = v_project.id AND tenant_id = v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Interior active revision pointer update failed';
  END IF;

  INSERT INTO public.audit_logs(
    tenant_id, table_name, record_id, action, old_data, new_data, changed_by_id, created_at
  ) VALUES (
    v_tenant, 'interior_design_revisions', v_revision.id, 'UPDATE', to_jsonb(v_revision),
    jsonb_build_object(
      'id', v_revision.id,
      'status', 'approved',
      'approved_by', v_actor_name,
      'approved_by_user_id', v_actor,
      'approved_at', v_approved_at,
      'change_summary', coalesce(nullif(trim(p_approval_notes), ''), v_revision.change_summary, 'Approved for production')
    ),
    v_actor, v_approved_at
  );
  INSERT INTO public.audit_logs(
    tenant_id, table_name, record_id, action, old_data, new_data, changed_by_id, created_at
  ) VALUES (
    v_tenant, 'interior_projects', v_project.id, 'UPDATE', to_jsonb(v_project),
    jsonb_build_object(
      'id', v_project.id,
      'active_approved_revision_id', v_revision.id,
      'updated_at', v_approved_at
    ),
    v_actor, v_approved_at
  );
  RETURN QUERY SELECT 'COMMITTED'::text, 'DESIGN_REVISION_APPROVED'::text, v_revision.id, v_approved_at;
END;
$$;

REVOKE ALL ON FUNCTION public.interior_approve_design_revision(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.interior_approve_design_revision(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.interior_list_design_revisions(p_project_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.interior_actor_tenant();
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL OR p_project_id IS NULL THEN
    RAISE EXCEPTION 'AuthorizationViolation: active Interior tenant and project are required';
  END IF;
  IF NOT COALESCE(public.interior_has_permission('interior:design:read', v_tenant, p_project_id, NULL), false) THEN
    RAISE EXCEPTION 'AuthorizationViolation: scoped design read is required';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'tenantId', r.tenant_id,
    'projectId', r.project_id,
    'versionNumber', r.version_number,
    'title', r.title,
    'status', r.status,
    'changeSummary', r.change_summary,
    'submittedBy', CASE
      WHEN NULLIF(btrim(r.submitted_by), '') IS NOT NULL
       AND btrim(r.submitted_by) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN btrim(r.submitted_by)
      ELSE COALESCE(
        NULLIF(btrim(u_sub.full_name), ''),
        NULLIF(btrim(au_sub.raw_user_meta_data->>'full_name'), ''),
        NULLIF(btrim(u_sub.email), ''),
        NULLIF(btrim(au_sub.email), ''),
        r.submitted_by
      )
    END,
    'submittedByUserId', COALESCE(
      r.submitted_by_user_id,
      CASE
        WHEN r.submitted_by ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN btrim(r.submitted_by)::uuid
        ELSE NULL
      END
    ),
    'submittedAt', r.submitted_at,
    'approvedBy', CASE
      WHEN NULLIF(btrim(r.approved_by), '') IS NOT NULL
       AND btrim(r.approved_by) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN btrim(r.approved_by)
      ELSE COALESCE(
        NULLIF(btrim(u_app.full_name), ''),
        NULLIF(btrim(au_app.raw_user_meta_data->>'full_name'), ''),
        NULLIF(btrim(u_app.email), ''),
        NULLIF(btrim(au_app.email), ''),
        r.approved_by
      )
    END,
    'approvedByUserId', COALESCE(
      r.approved_by_user_id,
      CASE
        WHEN r.approved_by ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN btrim(r.approved_by)::uuid
        ELSE NULL
      END
    ),
    'approvedAt', r.approved_at,
    'clientSignoffName', r.client_signoff_name,
    'clientSignoffDate', r.client_signoff_date,
    'isActiveRevision', r.id = p.active_approved_revision_id,
    'assets', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', a.id, 'tenantId', a.tenant_id, 'revisionId', a.revision_id, 'type', a.asset_type,
        'title', a.title, 'fileUrl', a.file_url, 'roomZoneId', a.room_zone_id, 'notes', a.notes, 'createdAt', a.created_at
      ) ORDER BY a.created_at, a.id)
      FROM public.interior_design_assets a
      WHERE a.tenant_id = v_tenant AND a.revision_id = r.id
    ), '[]'::jsonb),
    'materialSpecs', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', m.id, 'tenantId', m.tenant_id, 'revisionId', m.revision_id, 'itemCategory', m.item_category,
        'brand', m.brand, 'code', m.code, 'name', m.name, 'colorTone', m.color_tone,
        'specDescription', m.spec_description, 'approvedForUse', m.approved_for_use,
        'createdAt', m.created_at, 'imageObjectKey', m.image_object_key
      ) ORDER BY m.created_at, m.id)
      FROM public.interior_design_material_specs m
      WHERE m.tenant_id = v_tenant AND m.revision_id = r.id
    ), '[]'::jsonb)
  ) ORDER BY r.version_number), '[]'::jsonb)
  INTO v_result
  FROM public.interior_design_revisions r
  JOIN public.interior_projects p
    ON p.id = r.project_id AND p.tenant_id = r.tenant_id
  LEFT JOIN public.users u_sub
    ON u_sub.tenant_id = v_tenant
   AND u_sub.id = COALESCE(
     r.submitted_by_user_id,
     CASE
       WHEN r.submitted_by ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         THEN btrim(r.submitted_by)::uuid
       ELSE NULL
     END
   )
  LEFT JOIN auth.users au_sub
    ON au_sub.id = COALESCE(
     r.submitted_by_user_id,
     CASE
       WHEN r.submitted_by ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         THEN btrim(r.submitted_by)::uuid
       ELSE NULL
     END
   )
  LEFT JOIN public.users u_app
    ON u_app.tenant_id = v_tenant
   AND u_app.id = COALESCE(
     r.approved_by_user_id,
     CASE
       WHEN r.approved_by ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         THEN btrim(r.approved_by)::uuid
       ELSE NULL
     END
   )
  LEFT JOIN auth.users au_app
    ON au_app.id = COALESCE(
     r.approved_by_user_id,
     CASE
       WHEN r.approved_by ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         THEN btrim(r.approved_by)::uuid
       ELSE NULL
     END
   )
  WHERE r.tenant_id = v_tenant AND r.project_id = p_project_id;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.interior_list_design_revisions(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.interior_list_design_revisions(uuid) TO authenticated;

-- Backfill existing UUID strings stored in approved_by / submitted_by with resolved user names
-- without modifying status (so approval guard trigger is preserved cleanly).
UPDATE public.interior_design_revisions r
SET
  approved_by_user_id = COALESCE(
    r.approved_by_user_id,
    CASE
      WHEN r.approved_by ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN btrim(r.approved_by)::uuid
      ELSE NULL
    END
  ),
  approved_by = COALESCE(
    NULLIF(btrim(u_app.full_name), ''),
    NULLIF(btrim(au_app.raw_user_meta_data->>'full_name'), ''),
    NULLIF(btrim(u_app.email), ''),
    NULLIF(btrim(au_app.email), ''),
    r.approved_by
  )
FROM auth.users au_app
LEFT JOIN public.users u_app
  ON u_app.id = au_app.id
WHERE (
  r.approved_by_user_id IS NOT NULL
  OR r.approved_by ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
)
AND au_app.id = COALESCE(
  r.approved_by_user_id,
  CASE
    WHEN r.approved_by ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN btrim(r.approved_by)::uuid
    ELSE NULL
  END
)
AND (u_app.tenant_id IS NULL OR u_app.tenant_id = r.tenant_id)
AND (
  r.approved_by IS NULL
  OR btrim(r.approved_by) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
);

UPDATE public.interior_design_revisions r
SET
  submitted_by_user_id = COALESCE(
    r.submitted_by_user_id,
    CASE
      WHEN r.submitted_by ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN btrim(r.submitted_by)::uuid
      ELSE NULL
    END
  ),
  submitted_by = COALESCE(
    NULLIF(btrim(u_sub.full_name), ''),
    NULLIF(btrim(au_sub.raw_user_meta_data->>'full_name'), ''),
    NULLIF(btrim(u_sub.email), ''),
    NULLIF(btrim(au_sub.email), ''),
    r.submitted_by
  )
FROM auth.users au_sub
LEFT JOIN public.users u_sub
  ON u_sub.id = au_sub.id
WHERE (
  r.submitted_by_user_id IS NOT NULL
  OR r.submitted_by ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
)
AND au_sub.id = COALESCE(
  r.submitted_by_user_id,
  CASE
    WHEN r.submitted_by ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN btrim(r.submitted_by)::uuid
    ELSE NULL
  END
)
AND (u_sub.tenant_id IS NULL OR u_sub.tenant_id = r.tenant_id)
AND btrim(r.submitted_by) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
