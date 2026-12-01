-- Require existing persisted evidence for the zero-defect final inspection path.
-- Function-only change: no business-row mutation, table grants, or schema changes.

CREATE OR REPLACE FUNCTION public.interior_decide_acceptance_session(
  p_session_id uuid,p_decision text,p_approval_notes text DEFAULT NULL,p_rejection_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_tenant uuid; v_actor uuid:=auth.uid(); v_session public.interior_acceptance_sessions%ROWTYPE;
BEGIN
  IF v_actor IS NULL OR COALESCE(auth.jwt()->>'role','')<>'authenticated' THEN RAISE EXCEPTION 'UNAUTHENTICATED'; END IF;
  v_tenant:=public.interior_actor_tenant();
  IF v_tenant IS NULL THEN RAISE EXCEPTION 'INTERIOR_TENANT_REQUIRED'; END IF;
  SELECT * INTO v_session FROM public.interior_acceptance_sessions
    WHERE id=p_session_id AND tenant_id=v_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACCEPTANCE_SESSION_NOT_FOUND'; END IF;
  IF NOT COALESCE(public.interior_has_permission('interior:acceptance:approve',v_tenant,v_session.project_id,NULL),false) THEN
    RAISE EXCEPTION 'INTERIOR_PERMISSION_DENIED: interior:acceptance:approve';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('APPROVED','REJECTED') THEN RAISE EXCEPTION 'INVALID_ACCEPTANCE_DECISION'; END IF;
  IF v_session.approval_status<>'PENDING' THEN RAISE EXCEPTION 'ACCEPTANCE_SESSION_ALREADY_DECIDED'; END IF;
  IF p_decision='REJECTED' AND NULLIF(btrim(p_rejection_reason),'') IS NULL THEN
    RAISE EXCEPTION 'REJECTION_REASON_REQUIRED';
  END IF;
  IF p_decision='APPROVED'
     AND v_session.session_type='FINAL_HANDOVER'
     AND v_session.inspection_result='ACCEPTED_WITHOUT_ISSUES'
     AND NOT EXISTS (
       SELECT 1 FROM public.interior_acceptance_evidence_objects e
       WHERE e.tenant_id=v_tenant AND e.session_id=v_session.id
         AND e.note_id IS NULL
         AND e.evidence_category IN ('OVERALL','DETAIL','COMPLETED_PRODUCT')
     ) THEN
    RAISE EXCEPTION 'INTERIOR_ACCEPTANCE_CLEAN_EVIDENCE_REQUIRED';
  END IF;
  UPDATE public.interior_acceptance_sessions SET
    approval_status=p_decision,approved_by_actor_id=v_actor,approved_at=statement_timestamp(),
    approval_notes=NULLIF(btrim(p_approval_notes),''),
    rejection_reason=CASE WHEN p_decision='REJECTED' THEN NULLIF(btrim(p_rejection_reason),'') ELSE NULL END,
    updated_at=statement_timestamp()
  WHERE id=v_session.id AND tenant_id=v_tenant RETURNING * INTO v_session;
  INSERT INTO public.interior_acceptance_approval_audit(tenant_id,session_id,actor_id,prior_status,decision,
    approval_notes,rejection_reason)
  VALUES(v_tenant,v_session.id,v_actor,'PENDING',p_decision,v_session.approval_notes,v_session.rejection_reason);
  RETURN to_jsonb(v_session);
END;
$$;
REVOKE ALL ON FUNCTION public.interior_decide_acceptance_session(uuid,text,text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.interior_decide_acceptance_session(uuid,text,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.interior_request_handover_acceptance(
  p_project_id UUID,
  p_contract_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant UUID := public.interior_actor_tenant();
  v_actor UUID := auth.uid();
  v_project public.interior_projects%ROWTYPE;
  v_contract public.interior_contracts%ROWTYPE;
  v_dossier public.interior_handover_dossiers%ROWTYPE;
  v_request public.interior_handover_acceptance_requests%ROWTYPE;
  v_total INTEGER;
  v_open INTEGER;
  v_contract_count INTEGER;
  v_actor_name TEXT;
  v_inspection public.interior_acceptance_sessions%ROWTYPE;
BEGIN
  IF v_tenant IS NULL OR v_actor IS NULL THEN
    RAISE EXCEPTION 'AuthorizationViolation: active Interior actor is required';
  END IF;
  SELECT actor.full_name INTO v_actor_name
  FROM public.platform_current_actor_profile() actor
  WHERE actor.id = v_actor AND actor.tenant_id = v_tenant;
  IF NOT FOUND OR NULLIF(btrim(v_actor_name), '') IS NULL
     OR length(btrim(v_actor_name)) > 200 THEN
    RAISE EXCEPTION 'AuthorizationViolation: canonical active actor name is required';
  END IF;
  IF p_project_id IS NULL THEN
    RAISE EXCEPTION 'INTERIOR_HANDOVER_REQUEST_INVALID';
  END IF;
  IF NOT public.interior_has_permission('interior:handover:approve', v_tenant, p_project_id, NULL) THEN
    RAISE EXCEPTION 'AuthorizationViolation: scoped handover permission is required';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_tenant::TEXT || ':' || p_project_id::TEXT, 0)
  );
  SELECT * INTO v_project FROM public.interior_projects p
  WHERE p.tenant_id = v_tenant AND p.id = p_project_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'INTERIOR_HANDOVER_PROJECT_NOT_FOUND'; END IF;
  IF NULLIF(btrim(v_project.customer_name), '') IS NULL
     OR NULLIF(btrim(v_project.customer_phone), '') IS NULL THEN
    RAISE EXCEPTION 'INTERIOR_HANDOVER_CUSTOMER_CONTACT_REQUIRED';
  END IF;
  IF p_contract_id IS NULL THEN
    SELECT count(*)::INTEGER INTO v_contract_count FROM public.interior_contracts c
    WHERE c.tenant_id = v_tenant AND c.project_id = p_project_id AND c.status IN ('signed', 'active');
    IF v_contract_count = 0 THEN RAISE EXCEPTION 'INTERIOR_HANDOVER_SIGNED_CONTRACT_REQUIRED'; END IF;
    IF v_contract_count > 1 THEN RAISE EXCEPTION 'INTERIOR_HANDOVER_CONTRACT_AMBIGUOUS'; END IF;
    SELECT * INTO v_contract FROM public.interior_contracts c
    WHERE c.tenant_id = v_tenant AND c.project_id = p_project_id AND c.status IN ('signed', 'active')
    FOR UPDATE;
  ELSE
    SELECT * INTO v_contract FROM public.interior_contracts c
    WHERE c.tenant_id = v_tenant AND c.project_id = p_project_id
      AND c.id = p_contract_id AND c.status IN ('signed', 'active') FOR UPDATE;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'INTERIOR_HANDOVER_SIGNED_CONTRACT_REQUIRED'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.interior_handover_dossiers h
    WHERE h.tenant_id = v_tenant AND h.project_id = p_project_id
      AND h.contract_id = v_contract.id AND h.client_accepted
      AND h.customer_acceptance_request_id IS NULL
  ) THEN
    RAISE EXCEPTION 'INTERIOR_HANDOVER_LEGACY_ACCEPTANCE_UNVERIFIED';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.interior_handover_dossiers h
    WHERE h.tenant_id = v_tenant AND h.project_id = p_project_id
      AND h.contract_id = v_contract.id AND h.client_accepted
  ) THEN
    RAISE EXCEPTION 'INTERIOR_HANDOVER_ALREADY_COMPLETED';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.interior_qc_punch_list_items q
    WHERE q.tenant_id = v_tenant AND q.project_id = p_project_id
      AND q.severity IN ('critical', 'major') AND q.status <> 'verified'
  ) THEN
    RAISE EXCEPTION 'INTERIOR_HANDOVER_OPEN_QC_ITEMS_REMAIN';
  END IF;

  SELECT count(*)::INTEGER,
         count(*) FILTER (WHERE q.status <> 'verified')::INTEGER
    INTO v_total, v_open
  FROM public.interior_qc_punch_list_items q
  WHERE q.tenant_id = v_tenant AND q.project_id = p_project_id;

  -- Empty punch lists require an independent, approved final inspection.
  -- Projects with punch items retain the existing conditional handover path.
  IF v_total = 0 THEN
    SELECT * INTO v_inspection FROM public.interior_acceptance_sessions s
    WHERE s.tenant_id = v_tenant AND s.project_id = p_project_id
      AND s.session_type = 'FINAL_HANDOVER'
    ORDER BY s.inspection_date DESC, s.created_at DESC, s.id DESC
    LIMIT 1 FOR SHARE;
    IF NOT FOUND
       OR v_inspection.inspection_result IS DISTINCT FROM 'ACCEPTED_WITHOUT_ISSUES'
       OR v_inspection.approval_status IS DISTINCT FROM 'APPROVED'
       OR NOT EXISTS (
         SELECT 1 FROM public.interior_acceptance_evidence_objects e
         WHERE e.tenant_id = v_tenant AND e.session_id = v_inspection.id
           AND e.note_id IS NULL
           AND e.evidence_category IN ('OVERALL', 'DETAIL', 'COMPLETED_PRODUCT')
       ) THEN
      RAISE EXCEPTION 'INTERIOR_HANDOVER_CLEAN_QC_EVIDENCE_REQUIRED';
    END IF;
  END IF;

  SELECT * INTO v_dossier FROM public.interior_handover_dossiers h
  WHERE h.tenant_id = v_tenant AND h.project_id = p_project_id
    AND h.contract_id = v_contract.id AND NOT h.client_accepted
  ORDER BY h.created_at DESC, h.id DESC LIMIT 1 FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.interior_handover_dossiers (
      tenant_id, project_id, contract_id, handover_date, status,
      total_punch_list_items, open_punch_list_items, client_accepted,
      client_signoff_name, final_settlement_value, created_by_user_id,
      approved_by_user_id, created_at
    ) VALUES (
      v_tenant, p_project_id, v_contract.id, clock_timestamp(), 'pending_customer_acceptance',
      v_total, v_open, FALSE, NULL, v_contract.current_contract_value,
      v_actor, NULL, clock_timestamp()
    ) RETURNING * INTO v_dossier;
  ELSE
    UPDATE public.interior_handover_dossiers h
    SET status = 'pending_customer_acceptance',
        total_punch_list_items = v_total,
        open_punch_list_items = v_open,
        final_settlement_value = v_contract.current_contract_value
    WHERE h.tenant_id = v_tenant AND h.id = v_dossier.id
    RETURNING * INTO v_dossier;
  END IF;

  SELECT * INTO v_request FROM public.interior_handover_acceptance_requests r
  WHERE r.tenant_id = v_tenant AND r.dossier_id = v_dossier.id
    AND r.status = 'pending' AND r.expires_at > clock_timestamp()
  FOR UPDATE;
  IF FOUND AND (
    v_request.final_settlement_value IS DISTINCT FROM v_contract.current_contract_value
    OR v_request.total_punch_list_items IS DISTINCT FROM v_total
    OR v_request.open_punch_list_items IS DISTINCT FROM v_open
  ) THEN
    UPDATE public.interior_handover_acceptance_requests r
    SET status = 'expired', responded_at = clock_timestamp()
    WHERE r.id = v_request.id AND r.tenant_id = v_tenant;
    v_request := NULL;
  END IF;
  IF v_request.id IS NULL THEN
    UPDATE public.interior_handover_acceptance_requests r
    SET status = 'expired', responded_at = clock_timestamp()
    WHERE r.tenant_id = v_tenant AND r.dossier_id = v_dossier.id
      AND r.status = 'pending' AND r.expires_at <= clock_timestamp();
    INSERT INTO public.interior_handover_acceptance_requests (
      tenant_id, project_id, dossier_id, contract_id, status,
      customer_representative, customer_contact, final_settlement_value,
      total_punch_list_items, open_punch_list_items, requested_by_actor_id,
      requested_by_actor_name, expires_at
    ) VALUES (
      v_tenant, p_project_id, v_dossier.id, v_contract.id, 'pending',
      v_project.customer_name, v_project.customer_phone, v_contract.current_contract_value,
      v_total, v_open, v_actor,
      btrim(v_actor_name), clock_timestamp() + INTERVAL '30 days'
    ) RETURNING * INTO v_request;
  END IF;

  UPDATE public.interior_handover_dossiers h
  SET customer_acceptance_request_id = v_request.id
  WHERE h.tenant_id = v_tenant AND h.id = v_dossier.id;

  RETURN jsonb_build_object(
    'status', 'COMMITTED',
    'reason', 'CUSTOMER_ACCEPTANCE_REQUESTED',
    'dossier', jsonb_build_object(
      'id', v_dossier.id,
      'tenantId', v_dossier.tenant_id,
      'projectId', v_dossier.project_id,
      'contractId', v_dossier.contract_id,
      'handoverDate', v_dossier.handover_date,
      'status', v_dossier.status,
      'clientAccepted', v_dossier.client_accepted,
      'totalPunchListItems', v_dossier.total_punch_list_items,
      'openPunchListItems', v_dossier.open_punch_list_items,
      'finalSettlementValue', v_dossier.final_settlement_value
    ),
    'approval', jsonb_build_object(
      'id', v_request.id,
      'token', v_request.approval_token,
      'expiresAt', v_request.expires_at,
      'status', v_request.status
    )
  );
END;
$$;
REVOKE ALL ON FUNCTION public.interior_request_handover_acceptance(UUID, UUID)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.interior_request_handover_acceptance(UUID, UUID)
  TO authenticated;


CREATE OR REPLACE FUNCTION public.interior_transition_public_handover_acceptance(
  p_approval_id UUID,
  p_approval_token UUID,
  p_target_status TEXT,
  p_rejection_reason TEXT,
  p_customer_notes TEXT,
  p_signature_storage_path TEXT,
  p_signature_mime_type TEXT,
  p_signature_file_size_bytes BIGINT,
  p_signature_sha256_hash TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_request public.interior_handover_acceptance_requests%ROWTYPE;
  v_project public.interior_projects%ROWTYPE;
  v_contract public.interior_contracts%ROWTYPE;
  v_dossier public.interior_handover_dossiers%ROWTYPE;
  v_now TIMESTAMPTZ := clock_timestamp();
  v_certificate_number TEXT;
  v_total INTEGER;
  v_open INTEGER;
  v_inspection public.interior_acceptance_sessions%ROWTYPE;
BEGIN
  IF p_target_status NOT IN ('approved', 'rejected')
     OR length(COALESCE(p_rejection_reason, '')) > 2000
     OR length(COALESCE(p_customer_notes, '')) > 2000 THEN
    RAISE EXCEPTION 'INTERIOR_HANDOVER_RESPONSE_INVALID';
  END IF;
  IF p_target_status = 'rejected'
     AND NULLIF(btrim(p_rejection_reason), '') IS NULL THEN
    RAISE EXCEPTION 'INTERIOR_HANDOVER_REJECTION_REASON_REQUIRED';
  END IF;
  IF p_target_status = 'rejected' AND (
    p_signature_storage_path IS NOT NULL OR p_signature_mime_type IS NOT NULL
    OR p_signature_file_size_bytes IS NOT NULL OR p_signature_sha256_hash IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'INTERIOR_HANDOVER_REJECTION_MUST_NOT_INCLUDE_SIGNATURE';
  END IF;

  -- Read identifiers without a row lock, then lock project -> contract ->
  -- dossier -> request, matching the staff request path and avoiding cycles.
  SELECT * INTO v_request FROM public.interior_handover_acceptance_requests r
  WHERE r.id = p_approval_id AND r.approval_token = p_approval_token;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_request.tenant_id::TEXT || ':' || v_request.project_id::TEXT, 0)
  );
  SELECT * INTO v_project FROM public.interior_projects p
  WHERE p.tenant_id = v_request.tenant_id AND p.id = v_request.project_id FOR UPDATE;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  SELECT * INTO v_contract FROM public.interior_contracts c
  WHERE c.tenant_id = v_request.tenant_id AND c.project_id = v_request.project_id
    AND c.id = v_request.contract_id FOR UPDATE;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  SELECT * INTO v_dossier FROM public.interior_handover_dossiers h
  WHERE h.tenant_id = v_request.tenant_id AND h.project_id = v_request.project_id
    AND h.contract_id = v_request.contract_id AND h.id = v_request.dossier_id FOR UPDATE;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  IF v_dossier.client_accepted THEN RETURN FALSE; END IF;
  SELECT * INTO v_request FROM public.interior_handover_acceptance_requests r
  WHERE r.id = p_approval_id AND r.approval_token = p_approval_token FOR UPDATE;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  IF v_request.status <> 'pending' THEN RETURN FALSE; END IF;
  IF v_request.expires_at <= v_now THEN
    UPDATE public.interior_handover_acceptance_requests r
    SET status = 'expired', responded_at = v_now
    WHERE r.id = p_approval_id AND r.tenant_id = v_request.tenant_id;
    RETURN FALSE;
  END IF;

  IF p_target_status = 'approved' THEN
    IF v_contract.status NOT IN ('signed', 'active')
       OR v_dossier.status <> 'pending_customer_acceptance' THEN
      RETURN FALSE;
    END IF;
    IF p_signature_storage_path IS NULL
       OR p_signature_mime_type IS NULL
       OR p_signature_mime_type NOT IN ('application/pdf', 'image/jpeg', 'image/png')
       OR p_signature_file_size_bytes IS NULL
       OR p_signature_file_size_bytes NOT BETWEEN 1 AND 5242880
       OR p_signature_sha256_hash IS NULL
       OR p_signature_sha256_hash !~ '^[0-9a-f]{64}$'
       OR p_signature_storage_path NOT LIKE v_request.tenant_id::TEXT || '/' || v_request.id::TEXT || '/%' THEN
      RAISE EXCEPTION 'INTERIOR_HANDOVER_SIGNATURE_EVIDENCE_INVALID';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM storage.objects o
      WHERE o.bucket_id = 'interior-customer-signatures'
        AND o.name = p_signature_storage_path
    ) THEN
      RAISE EXCEPTION 'INTERIOR_HANDOVER_SIGNATURE_OBJECT_NOT_FOUND';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.interior_qc_punch_list_items q
      WHERE q.tenant_id = v_request.tenant_id AND q.project_id = v_request.project_id
        AND q.severity IN ('critical', 'major') AND q.status <> 'verified'
    ) THEN
      RAISE EXCEPTION 'INTERIOR_HANDOVER_OPEN_QC_ITEMS_REMAIN';
    END IF;
    SELECT count(*)::INTEGER,
           count(*) FILTER (WHERE q.status <> 'verified')::INTEGER
      INTO v_total, v_open
    FROM public.interior_qc_punch_list_items q
    WHERE q.tenant_id = v_request.tenant_id AND q.project_id = v_request.project_id;
    -- Recheck current QC truth when the customer signs, not just at request time.
    IF v_total = 0 THEN
      SELECT * INTO v_inspection FROM public.interior_acceptance_sessions s
      WHERE s.tenant_id = v_request.tenant_id AND s.project_id = v_request.project_id
        AND s.session_type = 'FINAL_HANDOVER'
      ORDER BY s.inspection_date DESC, s.created_at DESC, s.id DESC
      LIMIT 1 FOR SHARE;
      IF NOT FOUND
         OR v_inspection.inspection_result IS DISTINCT FROM 'ACCEPTED_WITHOUT_ISSUES'
         OR v_inspection.approval_status IS DISTINCT FROM 'APPROVED'
         OR NOT EXISTS (
           SELECT 1 FROM public.interior_acceptance_evidence_objects e
           WHERE e.tenant_id = v_request.tenant_id AND e.session_id = v_inspection.id
             AND e.note_id IS NULL
             AND e.evidence_category IN ('OVERALL', 'DETAIL', 'COMPLETED_PRODUCT')
         ) THEN
        RAISE EXCEPTION 'INTERIOR_HANDOVER_CLEAN_QC_EVIDENCE_REQUIRED';
      END IF;
    END IF;
    IF v_contract.current_contract_value IS DISTINCT FROM v_request.final_settlement_value
       OR v_total IS DISTINCT FROM v_request.total_punch_list_items
       OR v_open IS DISTINCT FROM v_request.open_punch_list_items THEN
      UPDATE public.interior_handover_acceptance_requests r
      SET status = 'expired', responded_at = v_now
      WHERE r.id = v_request.id AND r.tenant_id = v_request.tenant_id;
      RETURN FALSE;
    END IF;

    UPDATE public.interior_handover_acceptance_requests r
    SET status = 'approved', responded_at = v_now, customer_notes = NULLIF(btrim(p_customer_notes), ''),
        signature_storage_path = p_signature_storage_path,
        signature_mime_type = p_signature_mime_type,
        signature_file_size_bytes = p_signature_file_size_bytes,
        signature_sha256_hash = lower(p_signature_sha256_hash),
        signature_uploaded_at = v_now
    WHERE r.id = v_request.id AND r.tenant_id = v_request.tenant_id;

    UPDATE public.interior_handover_dossiers h
    SET status = 'completed', handover_date = v_now,
        client_accepted = TRUE, client_signoff_name = v_request.customer_representative,
        final_settlement_value = v_request.final_settlement_value,
        customer_acceptance_request_id = v_request.id,
        total_punch_list_items = (
          SELECT count(*)::INTEGER FROM public.interior_qc_punch_list_items q
          WHERE q.tenant_id = v_request.tenant_id AND q.project_id = v_request.project_id
        ),
        open_punch_list_items = (
          SELECT count(*)::INTEGER FROM public.interior_qc_punch_list_items q
          WHERE q.tenant_id = v_request.tenant_id AND q.project_id = v_request.project_id
            AND q.status <> 'verified'
        )
    WHERE h.tenant_id = v_request.tenant_id AND h.id = v_request.dossier_id;

    v_certificate_number := 'WAR-' || v_project.code || '-'
      || EXTRACT(YEAR FROM v_now)::INTEGER::TEXT || '-'
      || substring(replace(v_dossier.id::TEXT, '-', '') FROM 1 FOR 8);
    INSERT INTO public.interior_warranty_certificates (
      tenant_id, project_id, contract_id, certificate_number,
      customer_name, site_address, effective_date, expiration_date,
      woodwork_warranty_months, hardware_warranty_months, stone_warranty_months,
      terms_summary
    ) VALUES (
      v_request.tenant_id, v_request.project_id, v_request.contract_id, v_certificate_number,
      v_project.customer_name, v_project.site_address, v_now, v_now + INTERVAL '24 months',
      24, 60, 120,
      'Bảo hành kết cấu gỗ 24 tháng, phụ kiện bản lề/ray trượt 60 tháng, mặt đá 120 tháng.'
    );
    UPDATE public.interior_projects p
    SET status = 'warranty'
    WHERE p.tenant_id = v_request.tenant_id AND p.id = v_request.project_id;
  ELSE
    UPDATE public.interior_handover_acceptance_requests r
    SET status = 'rejected', responded_at = v_now,
        rejection_reason = btrim(p_rejection_reason),
        customer_notes = NULLIF(btrim(p_customer_notes), '')
    WHERE r.id = v_request.id AND r.tenant_id = v_request.tenant_id;
  END IF;

  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.interior_transition_public_handover_acceptance(
  UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, BIGINT, TEXT
) FROM PUBLIC, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.interior_transition_public_handover_acceptance(
  UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, BIGINT, TEXT
) TO service_role;
