BEGIN;
SET LOCAL lock_timeout='5s';
CREATE OR REPLACE FUNCTION public.interior_read_finance_posting_sources(p_project_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_tenant uuid:=public.interior_actor_tenant(); v_sources jsonb; v_acceptance jsonb; v_can boolean; v_journals jsonb;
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
 WITH documents AS (
  SELECT 'INTERIOR_PAYMENT' kind,(s->>'id')::uuid reference FROM jsonb_array_elements(v_sources) s
  UNION ALL SELECT 'INTERIOR_RECLASSIFICATION',(s->>'id')::uuid FROM jsonb_array_elements(v_sources) s
  UNION ALL SELECT 'INTERIOR_HANDOVER',(s->>'contractId')::uuid FROM jsonb_array_elements(v_acceptance) s
 ), evidence AS (
  SELECT d.kind,d.reference,e.value entry FROM documents d
  CROSS JOIN LATERAL jsonb_array_elements(public.accounting_read_document_journals(v_tenant,d.kind,d.reference)) e
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',entry->'id','tenant_id',v_tenant,'reference_type',kind,
  'reference_id',reference,'status',entry->'status','journal_lines',(
    SELECT jsonb_agg(jsonb_build_object('debit_amount',l->'debit','credit_amount',l->'credit',
     'accounting_accounts',jsonb_build_object('account_code',l->'accountCode')))
    FROM jsonb_array_elements(entry->'lines') l
  ))),'[]') INTO v_journals FROM evidence;
 IF jsonb_array_length(v_journals)>=1000 THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_READ_LIMIT'; END IF;
 RETURN jsonb_build_object('sources',v_sources,'acceptance',v_acceptance,'canReconcile',v_can,'journals',v_journals);
END;
$$;

-- Enforce source identity even if another trusted owning writer uses a different request key.
-- zero-downtime: allow blocking-index - owner-reviewed historical Production migration already applied; valid unique index verified; recorded Production version is not replayed; isolated E2E replay only
CREATE UNIQUE INDEX idx_interior_accounting_document_once ON public.journal_entries(tenant_id,reference_type,reference_id)
 WHERE reference_type IN('INTERIOR_PAYMENT','INTERIOR_RECLASSIFICATION','INTERIOR_HANDOVER') AND reference_id IS NOT NULL AND status<>'CANCELED';
-- Retain the active-account decision until journal lines and POSTED status commit.
DO $$
DECLARE d text; old_text text;
BEGIN
 d:=pg_get_functiondef('public.accounting_post_idempotent_journal(uuid,text,text,text,uuid,date,jsonb,uuid)'::regprocedure);
 old_text:=' IF (SELECT count(*) FROM jsonb_array_elements(v_lines) l JOIN public.accounting_accounts a';
 IF position(old_text IN d)=0 THEN RAISE EXCEPTION 'ACCOUNTING_OWNER_DEFINITION_DRIFT'; END IF;
 EXECUTE replace(d,old_text,' PERFORM a.id FROM public.accounting_accounts a JOIN jsonb_array_elements(v_lines) l
 ON a.tenant_id=p_tenant_id AND a.account_code=l.value->>''accountCode'' AND a.is_active FOR SHARE OF a;
'||old_text);
END;
$$;
COMMIT;
