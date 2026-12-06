BEGIN;
-- Harden the newly introduced source contract before enabling scheduled execution.
DO $$
DECLARE d text; old_text text; new_text text;
BEGIN
 d:=pg_get_functiondef('public.accounting_post_idempotent_journal(uuid,text,text,text,uuid,date,jsonb,uuid)'::regprocedure);
 old_text:=' IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_actor_id AND tenant_id=p_tenant_id AND status=''active'') THEN';
 new_text:=' IF NOT EXISTS(SELECT 1 FROM public.tenants WHERE id=p_tenant_id AND status=''active'') THEN
   RAISE EXCEPTION ''ACCOUNTING_TENANT_INACTIVE'' USING ERRCODE=''42501''; END IF;
'||old_text;
 IF position(old_text IN d)=0 THEN RAISE EXCEPTION 'ACCOUNTING_OWNER_DEFINITION_DRIFT'; END IF;
 EXECUTE replace(d,old_text,new_text);
 d:=pg_get_functiondef('public.interior_post_contract_accounting(uuid,uuid,uuid,boolean,boolean)'::regprocedure);
 old_text:='     v_date:=coalesce((v_adjustments->0->>''date'')::date,current_date);';
 new_text:='     IF jsonb_array_length(v_adjustments)=1 AND (
       v_adjustments->0->>''status'' IS DISTINCT FROM ''POSTED''
       OR v_adjustments->0->>''sourceKey'' IS DISTINCT FROM ''interior:receipt-reclass:''||t.id
       OR jsonb_array_length(v_adjustments->0->''lines'')<>2
       OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_adjustments->0->''lines'') l
         WHERE l->>''accountCode''=''5113'' AND (l->>''debit'')::numeric=t.amount AND (l->>''credit'')::numeric=0)
       OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_adjustments->0->''lines'') l
         WHERE l->>''accountCode''=''131'' AND (l->>''credit'')::numeric=t.amount AND (l->>''debit'')::numeric=0)
      ) THEN RAISE EXCEPTION ''INTERIOR_ACCOUNTING_ADJUSTMENT_EVIDENCE_INVALID''; END IF;
'||old_text;
 IF position(old_text IN d)=0 THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_WORKER_DEFINITION_DRIFT'; END IF;
 EXECUTE replace(d,old_text,new_text);
END;
$$;
SELECT cron.alter_job(jobid,active:=true) FROM cron.job WHERE jobname='interior-accounting-source-worker';
COMMIT;
