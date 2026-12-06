-- Invoke inside a transaction with test.interior_tenant and test.interior_actor set.
-- Synthetic journals and the CLOSED-period fixture are always rolled back by caller.
DO $$
DECLARE t uuid:=current_setting('test.interior_tenant')::uuid;
 a uuid:=current_setting('test.interior_actor')::uuid;
 k text:='rollback-check:'||gen_random_uuid(); r uuid:=gen_random_uuid(); j uuid; j2 uuid;
 n bigint; p uuid; lines jsonb:='[{"accountCode":"1121","debit":100,"credit":0},{"accountCode":"131","debit":0,"credit":100}]';
BEGIN
 SELECT count(*) INTO n FROM public.journal_entries WHERE tenant_id=t;
 j:=public.accounting_post_idempotent_journal(t,k,'ROLLBACK TEST','INTERIOR_PAYMENT',r,current_date,lines,a);
 j2:=public.accounting_post_idempotent_journal(t,k,'ROLLBACK TEST','INTERIOR_PAYMENT',r,current_date,
   jsonb_build_array(lines->1,lines->0),a);
 IF j<>j2 OR (SELECT count(*) FROM public.journal_entries WHERE tenant_id=t)<>n+1 THEN RAISE EXCEPTION 'RETRY_DUPLICATED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE record_id=j AND action='INSERT' AND new_data->>'operation'='ACCOUNTING_ATOMIC_POST' AND changed_by_id=a AND tenant_id=t) THEN RAISE EXCEPTION 'AUDIT_MISSING'; END IF;
 BEGIN
  PERFORM public.accounting_post_idempotent_journal(t,k,'CHANGED','INTERIOR_PAYMENT',r,current_date,lines,a);
  RAISE EXCEPTION 'CONFLICT_NOT_REJECTED';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
  PERFORM public.accounting_post_idempotent_journal(t,k||':different-key','ROLLBACK TEST','INTERIOR_PAYMENT',r,current_date,lines,a);
  RAISE EXCEPTION 'SOURCE_DOCUMENT_NOT_UNIQUE';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
  PERFORM public.accounting_post_idempotent_journal(t,k||':unbalanced','ROLLBACK TEST','INTERIOR_PAYMENT',r,current_date,
    '[{"accountCode":"1121","debit":100,"credit":0},{"accountCode":"131","debit":0,"credit":99}]',a);
  RAISE EXCEPTION 'UNBALANCED_NOT_REJECTED';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
  PERFORM public.accounting_post_idempotent_journal(t,k||':account','ROLLBACK TEST','INTERIOR_PAYMENT',r,current_date,
    '[{"accountCode":"MISSING-ACCOUNT-ROLLBACK","debit":100,"credit":0},{"accountCode":"131","debit":0,"credit":100}]',a);
  RAISE EXCEPTION 'ACCOUNT_NOT_REJECTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'ACCOUNTING_ACTIVE_ACCOUNT_REQUIRED' THEN RAISE; END IF; END;
 p:=public.ensure_open_period(t,'2100-01-01');
 UPDATE public.accounting_periods SET status='CLOSED' WHERE id=p;
 BEGIN
  PERFORM public.accounting_post_idempotent_journal(t,k||':closed','ROLLBACK TEST','INTERIOR_PAYMENT',r,'2100-01-01',lines,a);
  RAISE EXCEPTION 'CLOSED_NOT_REJECTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'ACCOUNTING_PERIOD_NOT_OPEN' THEN RAISE; END IF; END;
 IF (SELECT count(*) FROM public.journal_entries WHERE tenant_id=t)<>n+1
   OR (SELECT count(*) FROM public.accounting_posting_requests WHERE tenant_id=t AND source_key LIKE k||'%')<>1 THEN
   RAISE EXCEPTION 'ATOMIC_ROLLBACK_FAILED'; END IF;
END;
$$;
