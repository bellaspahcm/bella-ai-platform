-- Bella Interior: Complete warranty certificate issuance readiness & confirmation
-- 1. Seed missing interior:warranty:issue permission to OWNER, ADMIN, WARRANTY roles
-- 2. Enrich interior_list_warranty_certificates with projectName, projectCode, issuedByName, and D13 issuance readiness flags
-- 3. Fix rpc_issue_interior_warranty to accept signed contracts, O4 FINAL_HANDOVER approvals, atomic terms confirmation, and return the updated certificate row

INSERT INTO public.interior_role_permissions (role_key, permission_id)
SELECT role_key, 'interior:warranty:issue'
FROM (VALUES ('OWNER'), ('ADMIN'), ('WARRANTY')) AS r(role_key)
WHERE EXISTS (
  SELECT 1 FROM public.interior_permissions WHERE permission_id = 'interior:warranty:issue'
)
ON CONFLICT (role_key, permission_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.interior_list_warranty_certificates(p_project_id uuid DEFAULT NULL::uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_tenant uuid := public.interior_actor_tenant();
  v_result jsonb;
BEGIN
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'AuthorizationViolation: active Interior tenant is required';
  END IF;
  IF p_project_id IS NOT NULL AND NOT public.interior_has_permission('interior:warranty:read', v_tenant, p_project_id, NULL) THEN
    RAISE EXCEPTION 'AuthorizationViolation: scoped warranty read is required';
  END IF;
  IF p_project_id IS NULL AND NOT public.interior_has_permission('interior:warranty:read', v_tenant, NULL, NULL) THEN
    RAISE EXCEPTION 'AuthorizationViolation: tenant warranty read is required';
  END IF;

  SELECT coalesce(
    jsonb_agg(
      jsonb_strip_nulls(
        jsonb_build_object(
          'id', w.id,
          'tenantId', w.tenant_id,
          'projectId', w.project_id,
          'projectName', p.name,
          'projectCode', p.code,
          'contractId', w.contract_id,
          'contractStatus', c.status,
          'certificateNumber', w.certificate_number,
          'customerName', CASE WHEN public.interior_has_permission('interior:customer:read', v_tenant, w.project_id, NULL) THEN w.customer_name END,
          'siteAddress', CASE WHEN public.interior_has_permission('interior:customer:read', v_tenant, w.project_id, NULL) THEN w.site_address END,
          'effectiveDate', w.effective_date,
          'expirationDate', w.expiration_date,
          'woodworkWarrantyMonths', w.woodwork_warranty_months,
          'hardwareWarrantyMonths', w.hardware_warranty_months,
          'stoneWarrantyMonths', w.stone_warranty_months,
          'termsSummary', w.terms_summary,
          'warrantyTermsStatus', w.warranty_terms_status,
          'issuedAt', w.issued_at,
          'issuedById', w.issued_by_id,
          'issuedByName', COALESCE(u.full_name, u.email),
          'issuanceReadiness', jsonb_build_object(
            'contractReady', (c.id IS NOT NULL AND c.status IN ('signed', 'active', 'executed', 'completed')),
            'contractStatus', c.status,
            'hasAcceptedHandover', EXISTS (
              SELECT 1
              FROM public.interior_handover_dossiers hd
              WHERE hd.contract_id = w.contract_id
                AND hd.tenant_id = w.tenant_id
                AND hd.client_accepted = true
                AND hd.status = 'completed'
            ),
            'hasPassedInternalApproval', (
              EXISTS (
                SELECT 1
                FROM public.interior_internal_approvals iia
                WHERE iia.tenant_id = w.tenant_id
                  AND iia.subject_id = w.contract_id
                  AND iia.approval_stage = 'handover_review'
                  AND iia.status = 'approved'
                  AND iia.is_superseded = false
              ) OR EXISTS (
                SELECT 1
                FROM public.interior_acceptance_sessions ias
                WHERE ias.tenant_id = w.tenant_id
                  AND ias.project_id = w.project_id
                  AND ias.session_type = 'FINAL_HANDOVER'
                  AND ias.inspection_result = 'ACCEPTED_WITHOUT_ISSUES'
                  AND ias.approval_status = 'APPROVED'
              )
            ),
            'canIssueWarranty', public.interior_has_permission('interior:warranty:issue', v_tenant, w.project_id, NULL)
          )
        )
      )
      ORDER BY w.effective_date DESC, w.id
    ),
    '[]'::jsonb
  )
  INTO v_result
  FROM public.interior_warranty_certificates w
  LEFT JOIN public.interior_projects p
    ON p.id = w.project_id AND p.tenant_id = w.tenant_id
  LEFT JOIN public.interior_contracts c
    ON c.id = w.contract_id AND c.tenant_id = w.tenant_id
  LEFT JOIN public.users u
    ON u.id = w.issued_by_id AND u.tenant_id = w.tenant_id
  WHERE w.tenant_id = v_tenant
    AND (p_project_id IS NULL OR w.project_id = p_project_id)
    AND public.interior_has_permission('interior:warranty:read', v_tenant, w.project_id, NULL);

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.interior_list_warranty_certificates(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.interior_list_warranty_certificates(uuid) TO authenticated;

-- zero-downtime: allow drop-object - replace broken void return type of rpc_issue_interior_warranty with TABLE row expected by POST /api/interior/warranty/issue
DROP FUNCTION IF EXISTS public.rpc_issue_interior_warranty(uuid, uuid, jsonb);

CREATE FUNCTION public.rpc_issue_interior_warranty(
  p_tenant_id uuid,
  p_certificate_id uuid,
  p_warranty_snapshot jsonb
)
RETURNS TABLE(
  id uuid,
  certificate_number text,
  warranty_terms_status text,
  issued_at timestamptz,
  issued_by_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor_tenant_id uuid;
  v_cert public.interior_warranty_certificates%ROWTYPE;
  v_contract public.interior_contracts%ROWTYPE;
  v_has_accepted_handover boolean;
  v_has_passed_internal boolean;
  v_woodwork_months integer;
  v_hardware_months integer;
  v_stone_months integer;
  v_terms_summary text;
  v_expiration_date timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'AuthorizationViolation: authenticated actor required';
  END IF;

  v_actor_tenant_id := public.interior_actor_tenant();
  IF v_actor_tenant_id IS NULL OR v_actor_tenant_id IS DISTINCT FROM p_tenant_id THEN
    RAISE EXCEPTION 'TenantIsolationViolation';
  END IF;

  SELECT *
  INTO v_cert
  FROM public.interior_warranty_certificates w
  WHERE w.id = p_certificate_id
    AND w.tenant_id = v_actor_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NotFound: warranty certificate % not found', p_certificate_id;
  END IF;

  IF NOT public.interior_has_permission('interior:warranty:issue', p_tenant_id, v_cert.project_id, NULL) THEN
    RAISE EXCEPTION 'AuthorizationViolation: interior:warranty:issue permission required (D13)';
  END IF;

  IF v_cert.issued_at IS NOT NULL THEN
    RAISE EXCEPTION 'BusinessRuleViolation: warranty certificate already issued at % (D13)', v_cert.issued_at;
  END IF;

  IF p_warranty_snapshot IS NULL
     OR jsonb_typeof(p_warranty_snapshot) <> 'object'
     OR p_warranty_snapshot = '{}'::jsonb THEN
    RAISE EXCEPTION 'BusinessRuleViolation: warranty_snapshot cannot be empty (D13)';
  END IF;

  IF (p_warranty_snapshot ? 'termsConfirmed') AND (p_warranty_snapshot->>'termsConfirmed') = 'false' THEN
    RAISE EXCEPTION 'BusinessRuleViolation: warranty_terms_status is PENDING_TERMS — confirm terms before issuance (D13)';
  END IF;

  SELECT *
  INTO v_contract
  FROM public.interior_contracts c
  WHERE c.id = v_cert.contract_id
    AND c.tenant_id = v_actor_tenant_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'BusinessRuleViolation: no contract found for this warranty certificate (D13)';
  END IF;

  IF v_contract.status NOT IN ('signed', 'active', 'executed', 'completed') THEN
    RAISE EXCEPTION 'BusinessRuleViolation: contract must be signed/active/executed/completed. Current: % (D13)', v_contract.status;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.interior_handover_dossiers hd
    WHERE hd.contract_id = v_cert.contract_id
      AND hd.tenant_id = v_actor_tenant_id
      AND hd.client_accepted = true
      AND hd.status = 'completed'
  ) INTO v_has_accepted_handover;

  IF NOT v_has_accepted_handover THEN
    RAISE EXCEPTION 'BusinessRuleViolation: no customer-accepted handover dossier found. Warranty cannot be issued before handover (D13)';
  END IF;

  SELECT (
    EXISTS (
      SELECT 1
      FROM public.interior_internal_approvals iia
      WHERE iia.tenant_id = v_actor_tenant_id
        AND iia.subject_id = v_cert.contract_id
        AND iia.approval_stage = 'handover_review'
        AND iia.status = 'approved'
        AND iia.is_superseded = false
    ) OR EXISTS (
      SELECT 1
      FROM public.interior_acceptance_sessions ias
      WHERE ias.tenant_id = v_actor_tenant_id
        AND ias.project_id = v_cert.project_id
        AND ias.session_type = 'FINAL_HANDOVER'
        AND ias.inspection_result = 'ACCEPTED_WITHOUT_ISSUES'
        AND ias.approval_status = 'APPROVED'
    )
  ) INTO v_has_passed_internal;

  IF NOT v_has_passed_internal THEN
    RAISE EXCEPTION 'BusinessRuleViolation: no passed internal handover approval found. Internal acceptance required (D13)';
  END IF;

  v_woodwork_months := v_cert.woodwork_warranty_months;
  IF (p_warranty_snapshot ? 'woodworkWarrantyMonths')
     AND (p_warranty_snapshot->>'woodworkWarrantyMonths') ~ '^[0-9]+$'
     AND (p_warranty_snapshot->>'woodworkWarrantyMonths')::integer BETWEEN 1 AND 240 THEN
    v_woodwork_months := (p_warranty_snapshot->>'woodworkWarrantyMonths')::integer;
  END IF;

  v_hardware_months := v_cert.hardware_warranty_months;
  IF (p_warranty_snapshot ? 'hardwareWarrantyMonths')
     AND (p_warranty_snapshot->>'hardwareWarrantyMonths') ~ '^[0-9]+$'
     AND (p_warranty_snapshot->>'hardwareWarrantyMonths')::integer BETWEEN 1 AND 240 THEN
    v_hardware_months := (p_warranty_snapshot->>'hardwareWarrantyMonths')::integer;
  END IF;

  v_stone_months := v_cert.stone_warranty_months;
  IF (p_warranty_snapshot ? 'stoneWarrantyMonths')
     AND (p_warranty_snapshot->>'stoneWarrantyMonths') ~ '^[0-9]+$'
     AND (p_warranty_snapshot->>'stoneWarrantyMonths')::integer BETWEEN 1 AND 240 THEN
    v_stone_months := (p_warranty_snapshot->>'stoneWarrantyMonths')::integer;
  END IF;

  v_terms_summary := v_cert.terms_summary;
  IF (p_warranty_snapshot ? 'termsSummary')
     AND length(trim(coalesce(p_warranty_snapshot->>'termsSummary', ''))) > 0 THEN
    v_terms_summary := trim(p_warranty_snapshot->>'termsSummary');
  END IF;

  v_expiration_date := CASE
    WHEN v_woodwork_months IS DISTINCT FROM v_cert.woodwork_warranty_months
      THEN v_cert.effective_date + make_interval(months => v_woodwork_months)
    ELSE v_cert.expiration_date
  END;

  RETURN QUERY
  UPDATE public.interior_warranty_certificates w
  SET
    woodwork_warranty_months = v_woodwork_months,
    hardware_warranty_months = v_hardware_months,
    stone_warranty_months = v_stone_months,
    terms_summary = v_terms_summary,
    expiration_date = v_expiration_date,
    warranty_terms_snapshot = p_warranty_snapshot,
    warranty_terms_status = 'CONFIRMED',
    issued_by_id = auth.uid(),
    issued_at = timezone('utc', now())
  WHERE w.id = p_certificate_id
    AND w.tenant_id = v_actor_tenant_id
  RETURNING
    w.id,
    w.certificate_number,
    w.warranty_terms_status,
    w.issued_at,
    w.issued_by_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_issue_interior_warranty(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_issue_interior_warranty(uuid, uuid, jsonb) TO authenticated;
