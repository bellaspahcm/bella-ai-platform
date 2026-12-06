BEGIN;
-- Correct audit contract to the deployed audit_logs schema; fail atomically on audit error.
CREATE OR REPLACE FUNCTION public.accounting_post_idempotent_journal(
 p_tenant_id uuid,p_source_key text,p_description text,p_reference_type text,p_reference_id uuid,
 p_entry_date date,p_lines jsonb,p_actor_id uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_request jsonb; v_lines jsonb; v_prior public.accounting_posting_requests;
 v_id uuid; v_period uuid; v_debit numeric; v_credit numeric; v_count integer; v_line jsonb;
BEGIN
 IF p_tenant_id IS NULL OR p_reference_id IS NULL OR p_actor_id IS NULL OR p_entry_date IS NULL
   OR p_source_key IS NULL OR length(p_source_key) NOT BETWEEN 1 AND 250
   OR coalesce(length(trim(p_description)),0)=0
   OR p_reference_type NOT IN('INTERIOR_PAYMENT','INTERIOR_HANDOVER','INTERIOR_RECLASSIFICATION')
   OR p_reference_type IS NULL OR jsonb_typeof(p_lines) IS DISTINCT FROM 'array'
   OR jsonb_array_length(p_lines) NOT BETWEEN 2 AND 100 THEN
   RAISE EXCEPTION 'ACCOUNTING_REQUEST_INVALID' USING ERRCODE='22023';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_actor_id AND tenant_id=p_tenant_id AND status='active') THEN
   RAISE EXCEPTION 'ACCOUNTING_ACTOR_INVALID' USING ERRCODE='42501'; END IF;
 FOR v_line IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
   IF jsonb_typeof(v_line)<>'object' OR jsonb_typeof(v_line->'accountCode') IS DISTINCT FROM 'string'
     OR jsonb_typeof(v_line->'debit') IS DISTINCT FROM 'number' OR jsonb_typeof(v_line->'credit') IS DISTINCT FROM 'number'
     OR (v_line->>'debit')::numeric<0 OR (v_line->>'credit')::numeric<0
     OR ((v_line->>'debit')::numeric>0)=((v_line->>'credit')::numeric>0)
     OR round((v_line->>'debit')::numeric,2)<>(v_line->>'debit')::numeric
     OR round((v_line->>'credit')::numeric,2)<>(v_line->>'credit')::numeric THEN
     RAISE EXCEPTION 'ACCOUNTING_LINE_INVALID' USING ERRCODE='22023'; END IF;
 END LOOP;
 SELECT jsonb_agg(value ORDER BY value->>'accountCode',value->>'debit',value->>'credit'),
   sum((value->>'debit')::numeric),sum((value->>'credit')::numeric),count(*)
 INTO v_lines,v_debit,v_credit,v_count FROM jsonb_array_elements(p_lines);
 IF v_debit<=0 OR v_debit<>v_credit THEN RAISE EXCEPTION 'ACCOUNTING_UNBALANCED' USING ERRCODE='22023'; END IF;
 v_request:=jsonb_build_object('description',p_description,'type',p_reference_type,'reference',p_reference_id,'date',p_entry_date,'lines',v_lines);
 PERFORM pg_advisory_xact_lock(hashtextextended(p_tenant_id::text||':'||p_source_key,0));
 SELECT * INTO v_prior FROM public.accounting_posting_requests WHERE tenant_id=p_tenant_id AND source_key=p_source_key;
 IF FOUND THEN
   IF v_prior.request IS DISTINCT FROM v_request THEN RAISE EXCEPTION 'ACCOUNTING_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
   IF NOT EXISTS(SELECT 1 FROM public.journal_entries WHERE id=v_prior.journal_id AND tenant_id=p_tenant_id AND status='POSTED') THEN
     RAISE EXCEPTION 'ACCOUNTING_POSTED_EVIDENCE_MISSING'; END IF;
   RETURN v_prior.journal_id;
 END IF;
 IF EXISTS(SELECT 1 FROM public.journal_entries WHERE tenant_id=p_tenant_id AND idempotency_key=p_source_key) THEN
   RAISE EXCEPTION 'ACCOUNTING_SOURCE_KEY_COLLISION' USING ERRCODE='23505'; END IF;
 IF EXISTS(SELECT 1 FROM public.accounting_periods WHERE tenant_id=p_tenant_id
   AND p_entry_date BETWEEN start_date AND end_date AND status<>'OPEN') THEN
   RAISE EXCEPTION 'ACCOUNTING_PERIOD_NOT_OPEN'; END IF;
 v_period:=public.ensure_open_period(p_tenant_id,p_entry_date);
 PERFORM 1 FROM public.accounting_periods WHERE id=v_period AND tenant_id=p_tenant_id AND status='OPEN' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNTING_PERIOD_NOT_OPEN'; END IF;
 IF (SELECT count(*) FROM jsonb_array_elements(v_lines) l JOIN public.accounting_accounts a
   ON a.tenant_id=p_tenant_id AND a.account_code=l.value->>'accountCode' AND a.is_active)<>v_count THEN
   RAISE EXCEPTION 'ACCOUNTING_ACTIVE_ACCOUNT_REQUIRED'; END IF;
 INSERT INTO public.journal_entries(tenant_id,entry_date,description,reference_type,reference_id,status,period_id,created_by,idempotency_key)
 VALUES(p_tenant_id,p_entry_date,p_description,p_reference_type,p_reference_id,'DRAFT',v_period,p_actor_id,p_source_key) RETURNING id INTO v_id;
 INSERT INTO public.journal_lines(entry_id,account_id,debit_amount,credit_amount)
 SELECT v_id,a.id,(l.value->>'debit')::numeric,(l.value->>'credit')::numeric
 FROM jsonb_array_elements(v_lines) l JOIN public.accounting_accounts a
 ON a.tenant_id=p_tenant_id AND a.account_code=l.value->>'accountCode' AND a.is_active;
 UPDATE public.journal_entries SET status='POSTED' WHERE id=v_id;
 INSERT INTO public.accounting_posting_requests(tenant_id,source_key,request,journal_id,created_by)
 VALUES(p_tenant_id,p_source_key,v_request,v_id,p_actor_id);
 -- Mandatory audit is in the same transaction; no best-effort exception swallowing.
 INSERT INTO public.audit_logs(action,table_name,record_id,changed_by_id,tenant_id,new_data)
 VALUES('INSERT','journal_entries',v_id,p_actor_id,p_tenant_id,
   jsonb_build_object('operation','ACCOUNTING_ATOMIC_POST','source_key',p_source_key,'request',v_request));
 RETURN v_id;
END;
$$;
CREATE OR REPLACE FUNCTION public.interior_read_finance_posting_sources(p_project_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_tenant uuid:=public.interior_actor_tenant(); v_sources jsonb; v_acceptance jsonb; v_can boolean;
BEGIN
 IF v_tenant IS NULL OR auth.uid() IS NULL THEN RAISE EXCEPTION 'ACTIVE_ACTOR_REQUIRED' USING ERRCODE='42501'; END IF;
 IF p_project_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.interior_projects p WHERE p.id=p_project_id AND p.tenant_id=v_tenant
   AND public.interior_has_permission('interior:finance:read',v_tenant,p.id,p.branch_id)) THEN
   RAISE EXCEPTION 'FINANCE_PROJECT_ACCESS_DENIED' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.id,'receiptId',t.id,'projectId',c.project_id,'contractId',c.id,'status',o.status) ORDER BY o.id),'[]')
 INTO v_sources FROM public.interior_finance_outbox o
 JOIN public.interior_payment_transactions t ON t.tenant_id=o.tenant_id AND t.id::text=o.reference_id
 JOIN public.interior_contracts c ON c.tenant_id=t.tenant_id AND c.id=t.contract_id
 JOIN public.interior_projects p ON p.tenant_id=c.tenant_id AND p.id=c.project_id
 WHERE o.tenant_id=v_tenant AND o.event_type='INTERIOR_PAYMENT_TRANSACTION_RECORDED' AND o.reference_type='PAYMENT_TRANSACTION'
   AND (p_project_id IS NULL OR p.id=p_project_id) AND public.interior_has_permission('interior:finance:read',v_tenant,p.id,p.branch_id);
 SELECT coalesce(jsonb_agg(jsonb_build_object('contractId',c.id,'projectId',p.id,'customerAcceptanceVerified',EXISTS(
   SELECT 1 FROM public.interior_handover_dossiers h
   JOIN public.interior_handover_acceptance_requests r ON r.tenant_id=h.tenant_id AND r.id=h.customer_acceptance_request_id
    AND r.dossier_id=h.id AND r.contract_id=h.contract_id AND r.project_id=h.project_id
   WHERE h.tenant_id=v_tenant AND h.contract_id=c.id AND h.project_id=p.id AND h.client_accepted AND h.status='completed'
    AND h.open_punch_list_items=0 AND r.status='approved' AND r.responded_at IS NOT NULL AND r.signature_storage_path IS NOT NULL
    AND r.signature_file_size_bytes>0 AND r.signature_uploaded_at IS NOT NULL AND length(r.signature_sha256_hash)=64
    AND NOT EXISTS(SELECT 1 FROM public.interior_qc_punch_list_items q WHERE q.tenant_id=v_tenant AND q.project_id=p.id AND q.status<>'verified')
    AND (EXISTS(SELECT 1 FROM public.interior_qc_punch_list_items q WHERE q.tenant_id=v_tenant AND q.project_id=p.id)
      OR EXISTS(SELECT 1 FROM public.interior_acceptance_sessions s WHERE s.tenant_id=v_tenant AND s.project_id=p.id
       AND s.session_type='FINAL_HANDOVER' AND s.inspection_result='ACCEPTED_WITHOUT_ISSUES' AND s.approval_status='APPROVED'
       AND EXISTS(SELECT 1 FROM public.interior_acceptance_evidence_objects e WHERE e.tenant_id=v_tenant AND e.session_id=s.id
        AND e.note_id IS NULL AND e.evidence_category IN('OVERALL','DETAIL','COMPLETED_PRODUCT'))))
 )) ORDER BY c.id),'[]') INTO v_acceptance
 FROM public.interior_contracts c JOIN public.interior_projects p ON p.tenant_id=c.tenant_id AND p.id=c.project_id
 WHERE c.tenant_id=v_tenant AND c.status IN('signed','active','completed') AND (p_project_id IS NULL OR p.id=p_project_id)
  AND public.interior_has_permission('interior:finance:read',v_tenant,p.id,p.branch_id);
 SELECT EXISTS(SELECT 1 FROM public.interior_projects p WHERE p.tenant_id=v_tenant AND (p_project_id IS NULL OR p.id=p_project_id)
   AND public.interior_has_permission('interior:finance:write',v_tenant,p.id,p.branch_id)
   AND public.interior_actor_is_scoped_owner_admin(v_tenant,p.id)) INTO v_can;
 RETURN jsonb_build_object('sources',v_sources,'acceptance',v_acceptance,'canReconcile',v_can);
END;
$$;
-- The original authenticated-only ACL remains unchanged by CREATE OR REPLACE.
-- Worker activation is a separate migration after source verification.
COMMIT;
