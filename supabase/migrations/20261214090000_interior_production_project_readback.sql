BEGIN;

-- Production screens need the projects visible to the actor's production scope.
-- The generic project-list RPC only exposes projects with project:read, which
-- can leave a production user with released orders but an empty dashboard.
CREATE OR REPLACE FUNCTION public.interior_list_production_projects()
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_tenant UUID := public.interior_actor_tenant();
  v_result JSONB;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL THEN
    RAISE EXCEPTION 'INTERIOR_UNAUTHENTICATED' USING ERRCODE='42501';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', project.id,
    'tenant_id', project.tenant_id,
    'code', project.code,
    'name', project.name,
    'customer_name', CASE
      WHEN public.interior_has_permission('interior:customer:read', v_tenant, project.id, project.branch_id)
        THEN project.customer_name
      ELSE NULL
    END,
    'status', project.status,
    'created_at', project.created_at
  ) ORDER BY project.created_at DESC, project.id), '[]'::JSONB)
  INTO v_result
  FROM public.interior_projects project
  WHERE project.tenant_id = v_tenant
    AND public.interior_has_permission(
      'interior:production:read', v_tenant, project.id, project.branch_id
    );

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.interior_list_production_projects() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.interior_list_production_projects() TO authenticated;

COMMIT;
