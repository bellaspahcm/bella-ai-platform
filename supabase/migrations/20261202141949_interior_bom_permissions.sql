-- BOM permissions are separate from production-order release. The existing
-- Interior RBAC resolver applies tenant/project/branch scope and the existing
-- owner-only direct-grant workflow can delegate these specific permissions.
INSERT INTO public.interior_permissions
  (permission_id, module_key, action_key, description, sensitive)
VALUES
  ('interior:bom:create', 'bom', 'CREATE', 'Lập phiên bản định mức vật tư', true),
  ('interior:bom:approve', 'bom', 'APPROVE', 'Duyệt phiên bản định mức vật tư', true)
ON CONFLICT (permission_id) DO NOTHING;

INSERT INTO public.interior_role_permissions (role_key, permission_id)
VALUES
  ('OWNER', 'interior:bom:create'),
  ('OWNER', 'interior:bom:approve'),
  ('ADMIN', 'interior:bom:create'),
  ('ADMIN', 'interior:bom:approve')
ON CONFLICT (role_key, permission_id) DO NOTHING;

-- Production order release is a workflow-level authority reserved to Admin
-- and Owner. Historical role assignments (including PM) must not retain it.
INSERT INTO public.interior_role_permissions (role_key, permission_id)
VALUES
  ('OWNER', 'interior:production_order:release'),
  ('ADMIN', 'interior:production_order:release')
ON CONFLICT (role_key, permission_id) DO NOTHING;

DELETE FROM public.interior_role_permissions
WHERE permission_id = 'interior:production_order:release'
  AND role_key NOT IN ('OWNER', 'ADMIN');

-- Keep delegated permission grants useful for BOM drafting/approval, while
-- making production release role-only, even if older direct grants exist.
CREATE OR REPLACE FUNCTION public.interior_has_permission(
  p_permission_id text,
  p_tenant_id uuid,
  p_project_id uuid DEFAULT NULL,
  p_branch_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_actor_tenant_id uuid;
  v_project_branch_id uuid;
  v_branch_id uuid;
  v_project_exists boolean := false;
BEGIN
  IF v_user_id IS NULL OR p_permission_id IS NULL OR p_tenant_id IS NULL THEN RETURN false; END IF;
  v_actor_tenant_id := public.interior_actor_tenant();
  IF v_actor_tenant_id IS NULL OR v_actor_tenant_id IS DISTINCT FROM p_tenant_id THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.interior_permissions WHERE permission_id=p_permission_id) THEN RETURN false; END IF;

  IF p_project_id IS NOT NULL THEN
    SELECT true, branch_id INTO v_project_exists,v_project_branch_id
    FROM public.interior_projects WHERE id=p_project_id AND tenant_id=p_tenant_id;
    IF NOT v_project_exists THEN RETURN false; END IF;
    IF p_branch_id IS NOT NULL AND p_branch_id IS DISTINCT FROM v_project_branch_id THEN RETURN false; END IF;
    v_branch_id := v_project_branch_id;
  ELSIF p_branch_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.org_units
                   WHERE id=p_branch_id AND tenant_id=p_tenant_id AND unit_type='branch' AND is_active) THEN
      RETURN false;
    END IF;
    v_branch_id := p_branch_id;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.interior_user_roles ur
    JOIN public.interior_role_permissions rp ON rp.role_key=ur.role_key
    WHERE ur.tenant_id=p_tenant_id AND ur.user_id=v_user_id AND ur.status='ACTIVE'
      AND rp.permission_id=p_permission_id
      AND CASE ur.scope_type
        WHEN 'TENANT' THEN true
        WHEN 'BRANCH' THEN (v_branch_id IS NOT NULL AND ur.scope_id=v_branch_id)
        WHEN 'PROJECT' THEN (p_project_id IS NOT NULL AND ur.scope_id=p_project_id)
        WHEN 'SELF' THEN
          (p_project_id IS NULL AND p_permission_id='interior:project:create')
          OR (p_project_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.interior_user_project_assignments a
            WHERE a.tenant_id=p_tenant_id AND a.user_id=v_user_id
              AND a.project_id=p_project_id AND a.status='ACTIVE'
          ))
        ELSE false
      END
  ) OR (
    p_permission_id <> 'interior:production_order:release'
    AND EXISTS (
      SELECT 1 FROM public.interior_user_permission_grants g
      WHERE g.tenant_id=p_tenant_id AND g.user_id=v_user_id
        AND g.permission_id=p_permission_id AND g.status='ACTIVE'
        AND CASE g.scope_type
          WHEN 'TENANT' THEN true
          WHEN 'BRANCH' THEN (v_branch_id IS NOT NULL AND g.scope_id=v_branch_id)
          WHEN 'PROJECT' THEN (p_project_id IS NOT NULL AND g.scope_id=p_project_id)
          WHEN 'SELF' THEN
            (p_project_id IS NULL AND p_permission_id='interior:project:create')
            OR (p_project_id IS NOT NULL AND EXISTS (
              SELECT 1 FROM public.interior_user_project_assignments a
              WHERE a.tenant_id=p_tenant_id AND a.user_id=v_user_id
                AND a.project_id=p_project_id AND a.status='ACTIVE'
            ))
          ELSE false
        END
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.interior_has_permission(text,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interior_has_permission(text,uuid,uuid,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.interior_grant_direct_permission(
  p_target_user_id uuid,p_permission_id text,p_scope_type text,p_scope_id uuid DEFAULT NULL
)
RETURNS TABLE(status text,reason text,grant_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_actor uuid:=auth.uid(); v_tenant uuid:=public.interior_actor_tenant(); v_id uuid;
BEGIN
  IF v_actor IS NULL OR v_tenant IS NULL OR NOT public.interior_is_owner(v_tenant,v_actor) THEN
    RETURN QUERY SELECT 'DENIED'::text,'OWNER_ONLY'::text,NULL::uuid; RETURN;
  END IF;
  IF p_permission_id IN ('interior:users:manage','interior:roles:assign','interior:roles:manage',
      'interior:company:manage','interior:branch:manage','interior:audit:read','interior:audit:read_limited',
      'interior:production_order:release')
     OR NOT EXISTS (SELECT 1 FROM public.interior_permissions WHERE permission_id=p_permission_id)
     OR p_scope_type IS NULL OR p_scope_type NOT IN ('TENANT','BRANCH','PROJECT','SELF')
     OR (p_scope_type IN ('TENANT','SELF') AND p_scope_id IS NOT NULL)
     OR (p_scope_type IN ('BRANCH','PROJECT') AND p_scope_id IS NULL) THEN
    RETURN QUERY SELECT 'DENIED'::text,'INVALID_DIRECT_GRANT'::text,NULL::uuid; RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u JOIN auth.users au ON au.id=u.id
    WHERE u.id=p_target_user_id AND u.tenant_id=v_tenant AND u.status='active'
      AND au.deleted_at IS NULL AND (au.banned_until IS NULL OR au.banned_until<=now())) THEN
    RETURN QUERY SELECT 'DENIED'::text,'TARGET_NOT_ACTIVE_IN_TENANT'::text,NULL::uuid; RETURN;
  END IF;
  IF p_scope_type='BRANCH' AND NOT EXISTS (SELECT 1 FROM public.org_units b
    WHERE b.id=p_scope_id AND b.tenant_id=v_tenant AND b.unit_type='branch' AND b.is_active) THEN
    RETURN QUERY SELECT 'DENIED'::text,'INVALID_SCOPE'::text,NULL::uuid; RETURN;
  END IF;
  IF p_scope_type='PROJECT' AND NOT EXISTS (SELECT 1 FROM public.interior_projects p
    WHERE p.id=p_scope_id AND p.tenant_id=v_tenant) THEN
    RETURN QUERY SELECT 'DENIED'::text,'INVALID_SCOPE'::text,NULL::uuid; RETURN;
  END IF;
  INSERT INTO public.interior_user_permission_grants(tenant_id,user_id,permission_id,scope_type,scope_id,granted_by)
  VALUES(v_tenant,p_target_user_id,p_permission_id,p_scope_type,p_scope_id,v_actor) RETURNING id INTO v_id;
  INSERT INTO public.interior_permission_audit_logs(tenant_id,actor_user_id,target_user_id,event_type,assignment_id,permission_id,scope_type,scope_id,after_state)
  VALUES(v_tenant,v_actor,p_target_user_id,'DIRECT_PERMISSION_GRANTED',v_id,p_permission_id,p_scope_type,p_scope_id,jsonb_build_object('status','ACTIVE'));
  RETURN QUERY SELECT 'COMMITTED'::text,'GRANTED'::text,v_id;
EXCEPTION WHEN unique_violation THEN RETURN QUERY SELECT 'DENIED'::text,'ALREADY_GRANTED'::text,NULL::uuid;
END;
$$;

REVOKE ALL ON FUNCTION public.interior_grant_direct_permission(uuid,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interior_grant_direct_permission(uuid,text,text,uuid) TO authenticated;

-- Defense in depth for any privileged path that attempts to create a direct
-- production-release grant outside the role matrix.
CREATE OR REPLACE FUNCTION public.interior_block_direct_production_release_grant()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
  IF NEW.permission_id = 'interior:production_order:release' THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='PRODUCTION_RELEASE_ROLE_ONLY';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.interior_block_direct_production_release_grant() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS trg_interior_block_direct_production_release_grant ON public.interior_user_permission_grants;
CREATE TRIGGER trg_interior_block_direct_production_release_grant
  BEFORE INSERT OR UPDATE OF permission_id ON public.interior_user_permission_grants
  FOR EACH ROW EXECUTE FUNCTION public.interior_block_direct_production_release_grant();
