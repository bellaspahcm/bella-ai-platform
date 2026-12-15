-- Bella Interior security audit hardening (M1, M2, L1)
-- M1: Enforce interior:customer:read RBAC on interior_customer_aliases & interior_customer_merge_logs SELECT
-- M2: Add read-only pre-check RPC interior_can_invite_user before dispatching auth invitation emails
-- L1: Revoke anon/PUBLIC EXECUTE on manufacturing_factory_access_allowed

DROP POLICY IF EXISTS interior_customer_aliases_select ON public.interior_customer_aliases;
CREATE POLICY interior_customer_aliases_select
  ON public.interior_customer_aliases
  FOR SELECT
  TO authenticated
  USING (public.interior_has_permission('interior:customer:read'::text, tenant_id, NULL::uuid, NULL::uuid));

DROP POLICY IF EXISTS interior_customer_merge_logs_select ON public.interior_customer_merge_logs;
CREATE POLICY interior_customer_merge_logs_select
  ON public.interior_customer_merge_logs
  FOR SELECT
  TO authenticated
  USING (public.interior_has_permission('interior:customer:read'::text, tenant_id, NULL::uuid, NULL::uuid));

CREATE OR REPLACE FUNCTION public.interior_can_invite_user(
  p_role_key text,
  p_scope_type text,
  p_scope_id uuid DEFAULT NULL
)
RETURNS TABLE(allowed boolean, reason text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_tenant uuid := public.interior_actor_tenant();
  v_is_owner boolean;
BEGIN
  IF v_actor IS NULL OR v_tenant IS NULL OR NOT public.interior_actor_can_manage_roles(v_tenant) THEN
    RETURN QUERY SELECT false, 'USER_MANAGEMENT_DENIED'::text; RETURN;
  END IF;
  IF p_role_key IS NULL OR p_scope_type IS NULL
     OR p_scope_type NOT IN ('TENANT','BRANCH','PROJECT','SELF')
     OR NOT EXISTS(SELECT 1 FROM public.interior_roles r WHERE r.role_key = p_role_key) THEN
    RETURN QUERY SELECT false, 'INVALID_USER_ROLE_OR_SCOPE'::text; RETURN;
  END IF;
  v_is_owner := public.interior_is_owner(v_tenant, v_actor);
  IF p_role_key = 'OWNER' AND (NOT v_is_owner OR p_scope_type <> 'TENANT') THEN
    RETURN QUERY SELECT false, 'OWNER_ONLY_TENANT_SCOPE'::text; RETURN;
  END IF;
  IF NOT v_is_owner AND NOT EXISTS (
    SELECT 1 FROM public.interior_admin_role_delegations d
    WHERE d.tenant_id = v_tenant AND d.admin_user_id = v_actor AND d.role_key = p_role_key AND d.status = 'ACTIVE'
  ) THEN
    RETURN QUERY SELECT false, 'ROLE_NOT_DELEGATED'::text; RETURN;
  END IF;
  IF (p_scope_type IN ('TENANT','SELF') AND p_scope_id IS NOT NULL)
     OR (p_scope_type = 'BRANCH' AND NOT EXISTS (
       SELECT 1 FROM public.org_units b WHERE b.id = p_scope_id AND b.tenant_id = v_tenant
         AND b.unit_type = 'branch' AND b.is_active
     ))
     OR (p_scope_type = 'PROJECT' AND NOT EXISTS (
       SELECT 1 FROM public.interior_projects p WHERE p.id = p_scope_id AND p.tenant_id = v_tenant
     )) THEN
    RETURN QUERY SELECT false, 'INVALID_SCOPE'::text; RETURN;
  END IF;
  RETURN QUERY SELECT true, 'ALLOWED'::text;
END;
$$;

REVOKE ALL ON FUNCTION public.interior_can_invite_user(text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.interior_can_invite_user(text, text, uuid) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.manufacturing_factory_access_allowed(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.manufacturing_factory_access_allowed(uuid, uuid) TO authenticated, bella_interior_manufacturing_runtime;
