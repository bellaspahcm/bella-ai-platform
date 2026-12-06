-- Product orchestration calls the owning accounting public contracts only.
-- Mapping evidence: implementation-artifacts/interior-accounting-policy-evidence.md.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE FUNCTION public.interior_post_contract_accounting(p_tenant uuid,p_contract uuid,p_actor uuid,p_dry_run boolean,p_repair_legacy boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.interior_contracts; t public.interior_payment_transactions; o public.interior_finance_outbox;
 q public.interior_quotations; h public.interior_handover_dossiers;
 v_entries jsonb; v_adjustments jsonb; v_lines jsonb; v_credit text; v_cash text;
 v_id uuid; v_date date; v_plan jsonb:='[]'; v_before jsonb; v_issues jsonb:='[]'; v_recognized jsonb;
BEGIN
 -- One contract is the concurrency boundary for both receipts and recognition.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_tenant::text||':interior-accounting:'||p_contract::text,0));
 SELECT * INTO c FROM public.interior_contracts WHERE tenant_id=p_tenant AND id=p_contract FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_CONTRACT_NOT_FOUND'; END IF;
 FOR t IN SELECT * FROM public.interior_payment_transactions WHERE tenant_id=p_tenant AND contract_id=c.id ORDER BY id LOOP
  v_before:=v_plan;
  BEGIN
   SELECT * INTO o FROM public.interior_finance_outbox WHERE tenant_id=p_tenant AND reference_type='PAYMENT_TRANSACTION'
     AND event_type='INTERIOR_PAYMENT_TRANSACTION_RECORDED' AND reference_id=t.id::text FOR UPDATE;
   IF NOT FOUND THEN
    IF c.status NOT IN('signed','active','completed') THEN CONTINUE; END IF;
    o.id:=gen_random_uuid();
    IF NOT p_dry_run THEN
     INSERT INTO public.interior_finance_outbox(id,tenant_id,event_type,reference_type,reference_id,payload)
     VALUES(o.id,p_tenant,'INTERIOR_PAYMENT_TRANSACTION_RECORDED','PAYMENT_TRANSACTION',t.id::text,
       jsonb_build_object('contract_id',c.id,'transaction_id',t.id,'source','accounting_source_recovery'));
    END IF;
   END IF;
   v_entries:=public.accounting_read_document_journals(p_tenant,'INTERIOR_PAYMENT',o.id);
   v_adjustments:=public.accounting_read_document_journals(p_tenant,'INTERIOR_RECLASSIFICATION',o.id);
   v_cash:=CASE t.payment_method WHEN 'cash' THEN '1111' WHEN 'bank_transfer' THEN '1121' ELSE NULL END;
   IF v_cash IS NULL OR t.amount<=0 THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_PAYMENT_METHOD_OR_AMOUNT_UNSUPPORTED'; END IF;
   IF jsonb_array_length(v_entries)>1 THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_DUPLICATE_JOURNAL'; END IF;
   IF jsonb_array_length(v_entries)=0 THEN
    IF c.status NOT IN('signed','active','completed') THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_UNSIGNED_RECEIPT'; END IF;
    v_lines:=jsonb_build_array(jsonb_build_object('accountCode',v_cash,'debit',t.amount,'credit',0),
      jsonb_build_object('accountCode','131','debit',0,'credit',t.amount));
    IF NOT p_dry_run THEN
     v_id:=public.accounting_post_idempotent_journal(p_tenant,'interior:receipt:'||t.id,'Thu tiền Interior '||t.reference_code,
       'INTERIOR_PAYMENT',o.id,current_date,v_lines,p_actor);
    END IF;
    v_plan:=v_plan||jsonb_build_array(jsonb_build_object('kind','receipt','receiptId',t.id,'outboxId',o.id,'amount',t.amount,'lines',v_lines));
   ELSE
    IF v_entries->0->>'status'<>'POSTED' OR jsonb_array_length(v_entries->0->'lines')<>2 THEN
      RAISE EXCEPTION 'INTERIOR_ACCOUNTING_EXISTING_JOURNAL_INVALID'; END IF;
    SELECT value->>'accountCode' INTO v_credit FROM jsonb_array_elements(v_entries->0->'lines')
      WHERE (value->>'credit')::numeric=t.amount AND (value->>'debit')::numeric=0 AND value->>'accountCode' IN('131','5113');
    IF v_credit IS NULL OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_entries->0->'lines')
      WHERE value->>'accountCode'=v_cash AND (value->>'debit')::numeric=t.amount AND (value->>'credit')::numeric=0) THEN
      RAISE EXCEPTION 'INTERIOR_ACCOUNTING_EXISTING_JOURNAL_MISMATCH'; END IF;
    IF v_credit='5113' THEN
     IF NOT p_repair_legacy AND jsonb_array_length(v_adjustments)=0 THEN
       RAISE EXCEPTION 'INTERIOR_ACCOUNTING_LEGACY_REVIEW_REQUIRED'; END IF;
     v_lines:=jsonb_build_array(jsonb_build_object('accountCode','5113','debit',t.amount,'credit',0),
       jsonb_build_object('accountCode','131','debit',0,'credit',t.amount));
     IF jsonb_array_length(v_adjustments)>1 THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_DUPLICATE_ADJUSTMENT'; END IF;
     v_date:=coalesce((v_adjustments->0->>'date')::date,current_date);
     IF NOT p_dry_run THEN
      v_id:=public.accounting_post_idempotent_journal(p_tenant,'interior:receipt-reclass:'||t.id,
        'Điều chỉnh doanh thu thu tiền seed Interior '||t.reference_code,'INTERIOR_RECLASSIFICATION',o.id,v_date,v_lines,p_actor);
     END IF;
     IF jsonb_array_length(v_adjustments)=0 THEN
      v_plan:=v_plan||jsonb_build_array(jsonb_build_object('kind','reclassification','receiptId',t.id,'outboxId',o.id,
        'originalJournalId',v_entries->0->>'id','amount',t.amount,'lines',v_lines));
     END IF;
    ELSIF jsonb_array_length(v_adjustments)>0 THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_UNEXPECTED_ADJUSTMENT';
    END IF;
   END IF;
   IF NOT p_dry_run THEN
    -- Journal post and outbox acknowledgement share this transaction/subtransaction.
    UPDATE public.interior_finance_outbox SET status='COMPLETED',processed_at=coalesce(processed_at,now()),last_error=NULL
      WHERE tenant_id=p_tenant AND id=o.id;
   END IF;
  EXCEPTION WHEN OTHERS THEN
   v_plan:=v_before;
   v_issues:=v_issues||jsonb_build_array(jsonb_build_object('receiptId',t.id,'code',SQLERRM));
  END;
 END LOOP;

 -- Full, customer-signed settlement only. Partial acceptance and untaxed addenda
 -- require their own approved monetary lineage; never infer a tax rate or amount.
 SELECT hd.* INTO h FROM public.interior_handover_dossiers hd
 JOIN public.interior_handover_acceptance_requests r ON r.id=hd.customer_acceptance_request_id
   AND r.tenant_id=hd.tenant_id AND r.dossier_id=hd.id AND r.contract_id=hd.contract_id AND r.project_id=hd.project_id
 WHERE hd.tenant_id=p_tenant AND hd.contract_id=c.id AND hd.project_id=c.project_id
   AND hd.status='completed' AND hd.client_accepted AND hd.open_punch_list_items=0
   AND r.status='approved' AND r.responded_at IS NOT NULL AND r.signature_storage_path IS NOT NULL
   AND r.signature_file_size_bytes>0 AND r.signature_uploaded_at IS NOT NULL AND length(r.signature_sha256_hash)=64
   AND NOT EXISTS(SELECT 1 FROM public.interior_qc_punch_list_items i WHERE i.tenant_id=p_tenant AND i.project_id=c.project_id AND i.status<>'verified')
   AND (EXISTS(SELECT 1 FROM public.interior_qc_punch_list_items i WHERE i.tenant_id=p_tenant AND i.project_id=c.project_id)
     OR EXISTS(SELECT 1 FROM public.interior_acceptance_sessions s
       WHERE s.tenant_id=p_tenant AND s.project_id=c.project_id AND s.session_type='FINAL_HANDOVER'
         AND s.inspection_result='ACCEPTED_WITHOUT_ISSUES' AND s.approval_status='APPROVED'
         AND EXISTS(SELECT 1 FROM public.interior_acceptance_evidence_objects e WHERE e.tenant_id=p_tenant AND e.session_id=s.id
           AND e.note_id IS NULL AND e.evidence_category IN('OVERALL','DETAIL','COMPLETED_PRODUCT'))))
 ORDER BY hd.created_at DESC,hd.id DESC LIMIT 1 FOR SHARE OF hd,r;
 IF FOUND THEN
  BEGIN
   IF c.status NOT IN('signed','active','completed') OR h.final_settlement_value<>c.current_contract_value
     OR h.final_settlement_value<=0 OR jsonb_array_length(v_issues)>0 THEN
     RAISE EXCEPTION 'INTERIOR_ACCOUNTING_SETTLEMENT_OR_RECEIPT_REVIEW_REQUIRED'; END IF;
   SELECT * INTO q FROM public.interior_quotations WHERE id=c.quotation_id AND tenant_id=p_tenant AND project_id=c.project_id FOR SHARE;
   IF NOT FOUND OR q.status NOT IN('accepted','approved_by_client') OR q.grand_total<>c.current_contract_value
     OR q.subtotal-q.discount_amount<=0 OR q.vat_amount<0
     OR q.subtotal-q.discount_amount+q.vat_amount<>q.grand_total THEN
     RAISE EXCEPTION 'INTERIOR_ACCOUNTING_APPROVED_TAX_BASIS_REQUIRED'; END IF;
   v_lines:=jsonb_build_array(jsonb_build_object('accountCode','131','debit',q.grand_total,'credit',0),
     jsonb_build_object('accountCode','5113','debit',0,'credit',q.subtotal-q.discount_amount));
   IF q.vat_amount>0 THEN v_lines:=v_lines||jsonb_build_array(jsonb_build_object('accountCode','3331','debit',0,'credit',q.vat_amount)); END IF;
   v_recognized:=public.accounting_read_document_journals(p_tenant,'INTERIOR_HANDOVER',c.id);
   IF jsonb_array_length(v_recognized)>1 THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_DUPLICATE_RECOGNITION'; END IF;
   v_date:=coalesce((v_recognized->0->>'date')::date,current_date);
   IF NOT p_dry_run THEN
    v_id:=public.accounting_post_idempotent_journal(p_tenant,'interior:handover:'||c.id,
      'Nghiệm thu Interior '||c.contract_number||' / '||h.id,'INTERIOR_HANDOVER',c.id,v_date,v_lines,p_actor);
   END IF;
   IF jsonb_array_length(v_recognized)=0 THEN
    v_plan:=v_plan||jsonb_build_array(jsonb_build_object('kind','recognition','contractId',c.id,'dossierId',h.id,'amount',q.grand_total,'lines',v_lines));
   END IF;
  EXCEPTION WHEN OTHERS THEN v_issues:=v_issues||jsonb_build_array(jsonb_build_object('contractId',c.id,'code',SQLERRM)); END;
 END IF;
 RETURN jsonb_build_object('contractId',c.id,'projectId',c.project_id,'plan',v_plan,'issues',v_issues);
END;
$$;
REVOKE ALL ON FUNCTION public.interior_post_contract_accounting(uuid,uuid,uuid,boolean,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.interior_reconcile_accounting(p_project_id uuid DEFAULT NULL,p_dry_run boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_tenant uuid:=public.interior_actor_tenant(); c record; v_result jsonb:='[]';
BEGIN
 IF v_tenant IS NULL OR auth.uid() IS NULL THEN RAISE EXCEPTION 'ACTIVE_ACTOR_REQUIRED' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.interior_projects p WHERE p.tenant_id=v_tenant
   AND (p_project_id IS NULL OR p.id=p_project_id)
   AND public.interior_has_permission('interior:finance:write',v_tenant,p.id,p.branch_id)
   AND public.interior_actor_is_scoped_owner_admin(v_tenant,p.id)) THEN
   RAISE EXCEPTION 'INTERIOR_ACCOUNTING_PROJECT_ACCESS_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('interior-accounting-batch',0));
 FOR c IN SELECT ct.id FROM public.interior_contracts ct JOIN public.interior_projects p ON p.id=ct.project_id AND p.tenant_id=ct.tenant_id
   WHERE ct.tenant_id=v_tenant AND (p_project_id IS NULL OR p.id=p_project_id)
     AND public.interior_has_permission('interior:finance:write',v_tenant,p.id,p.branch_id)
     AND public.interior_actor_is_scoped_owner_admin(v_tenant,p.id) ORDER BY ct.id LOOP
   v_result:=v_result||jsonb_build_array(public.interior_post_contract_accounting(v_tenant,c.id,auth.uid(),coalesce(p_dry_run,true),true));
 END LOOP;
 RETURN jsonb_build_object('dryRun',coalesce(p_dry_run,true),'contracts',v_result);
END;
$$;
REVOKE ALL ON FUNCTION public.interior_reconcile_accounting(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interior_reconcile_accounting(uuid,boolean) TO authenticated;

-- Durable events are enqueued in the source transaction; the separate worker
-- observes them only after COMMIT. No customer auth token is reused as staff identity.
CREATE FUNCTION public.interior_enqueue_accounting_source() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_TABLE_NAME='interior_payment_transactions' THEN
  INSERT INTO public.interior_finance_outbox(tenant_id,event_type,reference_type,reference_id,payload)
  VALUES(NEW.tenant_id,'INTERIOR_PAYMENT_TRANSACTION_RECORDED','PAYMENT_TRANSACTION',NEW.id::text,
    jsonb_build_object('transaction_id',NEW.id,'contract_id',NEW.contract_id)) ON CONFLICT DO NOTHING;
 ELSIF NEW.client_accepted AND NEW.status='completed' AND NEW.customer_acceptance_request_id IS NOT NULL THEN
  INSERT INTO public.interior_finance_outbox(tenant_id,event_type,reference_type,reference_id,payload)
  VALUES(NEW.tenant_id,'INTERIOR_HANDOVER_ACCEPTED','HANDOVER_DOSSIER',NEW.id::text,
    jsonb_build_object('contract_id',NEW.contract_id)) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.interior_enqueue_accounting_source() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER interior_enqueue_receipt_accounting AFTER INSERT ON public.interior_payment_transactions
 FOR EACH ROW EXECUTE FUNCTION public.interior_enqueue_accounting_source();
CREATE TRIGGER interior_enqueue_handover_accounting AFTER INSERT OR UPDATE OF client_accepted,status,customer_acceptance_request_id
 ON public.interior_handover_dossiers FOR EACH ROW EXECUTE FUNCTION public.interior_enqueue_accounting_source();

CREATE FUNCTION public.interior_process_accounting_queue(p_limit integer DEFAULT 20)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.interior_finance_outbox; v_contract uuid; v_actor uuid; v_result jsonb;
 v_success integer:=0; v_failed integer:=0;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_BATCH_INVALID'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('interior-accounting-batch',0)) THEN
   RETURN jsonb_build_object('completed',0,'failed',0,'busy',true); END IF;
 FOR o IN SELECT * FROM public.interior_finance_outbox WHERE status IN('PENDING','FAILED') AND retry_count<max_retries
   AND next_retry_at<=now() AND event_type IN('INTERIOR_PAYMENT_TRANSACTION_RECORDED','INTERIOR_HANDOVER_ACCEPTED')
   ORDER BY next_retry_at,id LIMIT p_limit FOR UPDATE SKIP LOCKED LOOP
  BEGIN
   v_contract:=NULL; v_actor:=NULL;
   IF o.event_type='INTERIOR_PAYMENT_TRANSACTION_RECORDED' AND o.reference_type='PAYMENT_TRANSACTION' THEN
    SELECT t.contract_id,coalesce(u.id,c.created_by_id) INTO v_contract,v_actor
     FROM public.interior_payment_transactions t JOIN public.interior_contracts c ON c.id=t.contract_id AND c.tenant_id=t.tenant_id
     LEFT JOIN public.users u ON u.tenant_id=t.tenant_id AND u.id::text=t.recorded_by AND u.status='active'
     WHERE t.tenant_id=o.tenant_id AND t.id::text=o.reference_id;
   ELSIF o.event_type='INTERIOR_HANDOVER_ACCEPTED' AND o.reference_type='HANDOVER_DOSSIER' THEN
    SELECT contract_id,coalesce(approved_by_user_id,created_by_user_id) INTO v_contract,v_actor
      FROM public.interior_handover_dossiers WHERE tenant_id=o.tenant_id AND id::text=o.reference_id;
   END IF;
   IF v_contract IS NULL OR v_actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.tenants WHERE id=o.tenant_id AND status='active') THEN
    RAISE EXCEPTION 'INTERIOR_ACCOUNTING_SOURCE_ACTOR_REQUIRED'; END IF;
   v_result:=public.interior_post_contract_accounting(o.tenant_id,v_contract,v_actor,false,false);
   IF jsonb_array_length(v_result->'issues')>0 THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_SOURCE_REVIEW_REQUIRED'; END IF;
   IF o.event_type='INTERIOR_HANDOVER_ACCEPTED' AND jsonb_array_length(public.accounting_read_document_journals(o.tenant_id,'INTERIOR_HANDOVER',v_contract))<>1 THEN
    RAISE EXCEPTION 'INTERIOR_ACCOUNTING_ACCEPTANCE_NOT_ELIGIBLE'; END IF;
   UPDATE public.interior_finance_outbox SET status='COMPLETED',processed_at=coalesce(processed_at,now()),last_error=NULL WHERE id=o.id;
   v_success:=v_success+1;
  EXCEPTION WHEN OTHERS THEN
   UPDATE public.interior_finance_outbox SET retry_count=retry_count+1,
     status=CASE WHEN retry_count+1>=max_retries THEN 'DEAD' ELSE 'FAILED' END,
     last_error=SQLERRM,next_retry_at=now()+interval '5 minutes' WHERE id=o.id;
   v_failed:=v_failed+1;
  END;
 END LOOP;
 RETURN jsonb_build_object('completed',v_success,'failed',v_failed);
END;
$$;
REVOKE ALL ON FUNCTION public.interior_process_accounting_queue(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.interior_process_accounting_queue(integer) TO service_role;
-- Reuse the installed DB scheduler. No HTTP secrets, F1 changes, or client access.
SELECT cron.alter_job(cron.schedule('interior-accounting-source-worker','* * * * *',
 'SELECT public.interior_process_accounting_queue(20)'),active:=false);
COMMIT;
