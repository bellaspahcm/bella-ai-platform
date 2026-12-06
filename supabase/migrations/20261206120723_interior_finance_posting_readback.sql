BEGIN;
CREATE OR REPLACE FUNCTION public.interior_read_finance_posting_sources(p_project_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_tenant uuid:=public.interior_actor_tenant(); v_sources jsonb; v_acceptance jsonb;
BEGIN
  IF v_tenant IS NULL OR auth.uid() IS NULL THEN
    RAISE EXCEPTION 'ACTIVE_ACTOR_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF p_project_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.interior_projects p WHERE p.id=p_project_id AND p.tenant_id=v_tenant
      AND public.interior_has_permission('interior:finance:read',v_tenant,p.id,p.branch_id)
  ) THEN RAISE EXCEPTION 'FINANCE_PROJECT_ACCESS_DENIED' USING ERRCODE='42501'; END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.id,'receiptId',t.id,'projectId',c.project_id,
    'contractId',c.id,'status',o.status) ORDER BY o.id),'[]'::jsonb)
  INTO v_sources
  FROM public.interior_finance_outbox o
  JOIN public.interior_payment_transactions t ON t.tenant_id=o.tenant_id AND t.id::text=o.reference_id
  JOIN public.interior_contracts c ON c.tenant_id=t.tenant_id AND c.id=t.contract_id
  JOIN public.interior_projects p ON p.tenant_id=c.tenant_id AND p.id=c.project_id
  WHERE o.tenant_id=v_tenant AND o.event_type='INTERIOR_PAYMENT_TRANSACTION_RECORDED'
    AND o.reference_type='PAYMENT_TRANSACTION' AND (p_project_id IS NULL OR p.id=p_project_id)
    AND public.interior_has_permission('interior:finance:read',v_tenant,p.id,p.branch_id);

  SELECT coalesce(jsonb_agg(jsonb_build_object('contractId',c.id,'projectId',p.id,
    'customerAcceptanceVerified',EXISTS(
      SELECT 1 FROM public.interior_handover_dossiers h
      JOIN public.interior_handover_acceptance_requests r ON r.tenant_id=h.tenant_id
        AND r.id=h.customer_acceptance_request_id AND r.dossier_id=h.id
        AND r.contract_id=h.contract_id AND r.project_id=h.project_id
      WHERE h.tenant_id=v_tenant AND h.contract_id=c.id AND h.project_id=p.id
        AND h.client_accepted AND h.status='completed' AND h.open_punch_list_items=0
        AND r.status='approved' AND r.signature_storage_path IS NOT NULL
        AND r.signature_file_size_bytes>0 AND r.signature_uploaded_at IS NOT NULL
        AND length(r.signature_sha256_hash)=64
        AND NOT EXISTS(SELECT 1 FROM public.interior_qc_punch_list_items q
          WHERE q.tenant_id=v_tenant AND q.project_id=p.id AND q.status<>'verified')
    )) ORDER BY c.id),'[]'::jsonb)
  INTO v_acceptance
  FROM public.interior_contracts c JOIN public.interior_projects p ON p.tenant_id=c.tenant_id AND p.id=c.project_id
  WHERE c.tenant_id=v_tenant AND c.status IN('signed','active','completed')
    AND (p_project_id IS NULL OR p.id=p_project_id)
    AND public.interior_has_permission('interior:finance:read',v_tenant,p.id,p.branch_id);

  RETURN jsonb_build_object('sources',v_sources,'acceptance',v_acceptance);
END;
$$;
REVOKE ALL ON FUNCTION public.interior_read_finance_posting_sources(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interior_read_finance_posting_sources(uuid) TO authenticated;
COMMIT;
