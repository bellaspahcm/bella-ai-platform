-- Accounting owner contract. Explicit approval: proposal-interior-accounting-posting-contract.md.
-- No F1 changes, client ledger grants, policy rewrites, or mutation of posted lines.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE TABLE public.accounting_posting_requests (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  source_key text NOT NULL CHECK(length(source_key) BETWEEN 1 AND 250),
  request jsonb NOT NULL,
  journal_id uuid NOT NULL REFERENCES public.journal_entries(id),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(tenant_id,source_key), UNIQUE(journal_id)
);
ALTER TABLE public.accounting_posting_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_posting_requests FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.accounting_read_document_journals(p_tenant_id uuid,p_reference_type text,p_reference_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'date',e.entry_date,'status',e.status,
   'sourceKey',e.idempotency_key,'lines',(
     SELECT jsonb_agg(jsonb_build_object('accountCode',a.account_code,'debit',l.debit_amount,'credit',l.credit_amount) ORDER BY a.account_code)
     FROM public.journal_lines l JOIN public.accounting_accounts a ON a.id=l.account_id AND a.tenant_id=e.tenant_id
     WHERE l.entry_id=e.id
   )) ORDER BY e.id),'[]'::jsonb)
 FROM public.journal_entries e WHERE e.tenant_id=p_tenant_id
   AND e.reference_type=p_reference_type AND e.reference_id=p_reference_id AND e.status<>'CANCELED'
$$;
REVOKE ALL ON FUNCTION public.accounting_read_document_journals(uuid,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.accounting_read_document_journals(uuid,text,uuid) TO service_role;

CREATE FUNCTION public.accounting_post_idempotent_journal(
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
 INSERT INTO public.audit_logs(action,table_name,record_id,user_id,tenant_id,new_data)
 VALUES('ACCOUNTING_ATOMIC_POST','journal_entries',v_id,p_actor_id,p_tenant_id,
   jsonb_build_object('source_key',p_source_key,'request',v_request));
 RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.accounting_post_idempotent_journal(uuid,text,text,text,uuid,date,jsonb,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.accounting_post_idempotent_journal(uuid,text,text,text,uuid,date,jsonb,uuid) TO service_role;
COMMIT;
