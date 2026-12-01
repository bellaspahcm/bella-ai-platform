-- Guard each BOQ content edit with the exact persisted row timestamp. The
-- historical version_number is a revision number, not an edit sequence.
CREATE OR REPLACE FUNCTION public.interior_save_boq_if_current(
  p_tenant_id uuid,
  p_boq_header jsonb,
  p_boq_items jsonb,
  p_expected_updated_at timestamptz,
  p_idempotency_key text DEFAULT NULL,
  p_request_hash text DEFAULT NULL,
  p_audit_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_project_id uuid := (p_boq_header->>'project_id')::uuid;
  v_boq_id uuid := (p_boq_header->>'id')::uuid;
  v_authorization record;
  v_existing public.interior_boqs%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR public.interior_actor_tenant() IS DISTINCT FROM p_tenant_id THEN
    RAISE EXCEPTION 'AuthorizationViolation: active actor tenant is required';
  END IF;
  IF v_project_id IS NULL OR v_boq_id IS NULL OR p_expected_updated_at IS NULL THEN
    RAISE EXCEPTION 'BOQConcurrencyPreconditionRequired';
  END IF;
  SELECT a.status, a.reason INTO v_authorization
  FROM public.interior_authorize_boq_save(
    p_tenant_id, v_project_id, v_boq_id, COALESCE(p_boq_header->>'status', 'draft')
  ) a;
  IF v_authorization.status IS DISTINCT FROM 'ALLOW' THEN
    RAISE EXCEPTION 'AuthorizationViolation: BOQ save is not authorized';
  END IF;

  SELECT * INTO v_existing FROM public.interior_boqs b
  WHERE b.id = v_boq_id AND b.tenant_id = p_tenant_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'BOQNotFound';
  END IF;
  IF v_existing.project_id IS DISTINCT FROM v_project_id
     OR v_existing.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'ConcurrencyConflict: BOQ changed after it was loaded';
  END IF;

  RETURN public.save_interior_boq_atomic(
    p_tenant_id, p_boq_header, p_boq_items, v_existing.version_number,
    p_idempotency_key, p_request_hash, p_audit_actor_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.interior_save_boq_if_current(uuid, jsonb, jsonb, timestamptz, text, text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.interior_save_boq_if_current(uuid, jsonb, jsonb, timestamptz, text, text, uuid)
  TO authenticated;
