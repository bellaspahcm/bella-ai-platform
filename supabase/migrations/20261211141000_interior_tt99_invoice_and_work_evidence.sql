-- Bella Interior TT99 source events; no Finance F1 or client ledger grants.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

ALTER TABLE public.interior_contracts
  ADD COLUMN IF NOT EXISTS accounting_basis text,
  ADD COLUMN IF NOT EXISTS accounting_basis_evidence_reference text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_interior_contract_accounting_basis') THEN
    ALTER TABLE public.interior_contracts ADD CONSTRAINT chk_interior_contract_accounting_basis
      CHECK (accounting_basis IS NULL OR accounting_basis IN ('planned_payment_schedule','actual_work_quantity'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_interior_contract_accounting_basis_evidence') THEN
    ALTER TABLE public.interior_contracts ADD CONSTRAINT chk_interior_contract_accounting_basis_evidence
      CHECK ((accounting_basis IS NULL AND accounting_basis_evidence_reference IS NULL)
        OR (accounting_basis IS NOT NULL AND coalesce(length(btrim(accounting_basis_evidence_reference)),0) BETWEEN 4 AND 1000));
  END IF;
END $$;

CREATE TABLE public.interior_contract_work_measurements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  project_id uuid NOT NULL, contract_id uuid NOT NULL, period_end date NOT NULL,
  measured_net_amount numeric(15,2) NOT NULL CHECK (measured_net_amount>0),
  evidence_reference text NOT NULL CHECK (length(btrim(evidence_reference)) BETWEEN 4 AND 1000),
  created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(tenant_id,contract_id,period_end),
  FOREIGN KEY(tenant_id,project_id) REFERENCES public.interior_projects(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY(tenant_id,contract_id) REFERENCES public.interior_contracts(tenant_id,id) ON DELETE CASCADE
);
ALTER TABLE public.interior_contract_work_measurements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.interior_contract_work_measurements FROM PUBLIC,anon,authenticated,service_role;
-- zero-downtime: allow blocking-index - new product table scoped lookup
CREATE INDEX idx_interior_work_measurements_project_period ON public.interior_contract_work_measurements(tenant_id,project_id,period_end DESC);

CREATE TABLE public.interior_accounting_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  project_id uuid NOT NULL, contract_id uuid NOT NULL,
  milestone_id uuid NOT NULL REFERENCES public.interior_payment_milestones(id) ON DELETE RESTRICT,
  accounting_basis text NOT NULL CHECK (accounting_basis IN ('planned_payment_schedule','actual_work_quantity')),
  invoice_number text NOT NULL CHECK (length(btrim(invoice_number)) BETWEEN 1 AND 120),
  issue_date date NOT NULL, due_date date,
  net_amount numeric(15,2) NOT NULL CHECK (net_amount>0), measured_work_net_amount numeric(15,2), vat_rate numeric(5,2) NOT NULL CHECK (vat_rate BETWEEN 0 AND 100),
  vat_amount numeric(15,2) NOT NULL CHECK (vat_amount>=0), gross_amount numeric(15,2) NOT NULL CHECK (gross_amount>0 AND gross_amount=net_amount+vat_amount),
  work_evidence_reference text CHECK (work_evidence_reference IS NULL OR length(btrim(work_evidence_reference)) BETWEEN 4 AND 1000),
  invoice_evidence_reference text NOT NULL CHECK (length(btrim(invoice_evidence_reference)) BETWEEN 4 AND 1000),
  created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,invoice_number), UNIQUE(tenant_id,milestone_id),
  FOREIGN KEY(tenant_id,project_id) REFERENCES public.interior_projects(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY(tenant_id,contract_id) REFERENCES public.interior_contracts(tenant_id,id) ON DELETE CASCADE,
  CHECK (due_date IS NULL OR due_date>=issue_date),
  CHECK (accounting_basis<>'actual_work_quantity' OR (measured_work_net_amount IS NOT NULL AND work_evidence_reference IS NOT NULL))
);
ALTER TABLE public.interior_accounting_invoices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.interior_accounting_invoices FROM PUBLIC,anon,authenticated,service_role;
-- zero-downtime: allow blocking-index - new product table scoped lookup
CREATE INDEX idx_interior_accounting_invoices_project_date ON public.interior_accounting_invoices(tenant_id,project_id,issue_date DESC);

CREATE FUNCTION public.interior_prevent_accounting_source_mutation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_SOURCE_IMMUTABLE' USING ERRCODE='23514'; END; $$;
REVOKE ALL ON FUNCTION public.interior_prevent_accounting_source_mutation() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER interior_work_measurement_immutable BEFORE UPDATE OR DELETE ON public.interior_contract_work_measurements FOR EACH ROW EXECUTE FUNCTION public.interior_prevent_accounting_source_mutation();
CREATE TRIGGER interior_accounting_invoice_immutable BEFORE UPDATE OR DELETE ON public.interior_accounting_invoices FOR EACH ROW EXECUTE FUNCTION public.interior_prevent_accounting_source_mutation();
CREATE FUNCTION public.interior_guard_contract_accounting_basis_update() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN
  IF OLD.accounting_basis IS NOT NULL AND (NEW.accounting_basis IS DISTINCT FROM OLD.accounting_basis
    OR NEW.accounting_basis_evidence_reference IS DISTINCT FROM OLD.accounting_basis_evidence_reference) THEN
    RAISE EXCEPTION 'INTERIOR_ACCOUNTING_BASIS_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.interior_guard_contract_accounting_basis_update() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER interior_contract_accounting_basis_guard BEFORE UPDATE ON public.interior_contracts
  FOR EACH ROW EXECUTE FUNCTION public.interior_guard_contract_accounting_basis_update();

CREATE FUNCTION public.interior_set_contract_accounting_basis(p_project_id uuid,p_contract_id uuid,p_accounting_basis text,p_evidence_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_tenant uuid:=public.interior_actor_tenant(); v_contract public.interior_contracts%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL OR p_accounting_basis NOT IN ('planned_payment_schedule','actual_work_quantity')
    OR length(btrim(coalesce(p_evidence_reference,''))) NOT BETWEEN 4 AND 1000
    OR NOT public.interior_has_permission('interior:finance:write',v_tenant,p_project_id,NULL)
    OR NOT public.interior_actor_is_scoped_owner_admin(v_tenant,p_project_id) THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_BASIS_DENIED_OR_INVALID' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_contract FROM public.interior_contracts c WHERE c.tenant_id=v_tenant AND c.project_id=p_project_id AND c.id=p_contract_id FOR UPDATE;
  IF NOT FOUND OR v_contract.status NOT IN ('signed','active','completed') THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_SIGNED_CONTRACT_REQUIRED' USING ERRCODE='23514'; END IF;
  IF v_contract.accounting_basis IS NOT NULL THEN
    IF v_contract.accounting_basis=p_accounting_basis AND v_contract.accounting_basis_evidence_reference=btrim(p_evidence_reference)
      THEN RETURN jsonb_build_object('contractId',p_contract_id,'accountingBasis',p_accounting_basis,'status','already_set'); END IF;
    RAISE EXCEPTION 'INTERIOR_ACCOUNTING_BASIS_ALREADY_LOCKED' USING ERRCODE='23514';
  END IF;
  IF EXISTS(SELECT 1 FROM public.interior_accounting_invoices i WHERE i.tenant_id=v_tenant AND i.contract_id=p_contract_id)
    OR EXISTS(SELECT 1 FROM public.interior_contract_work_measurements m WHERE m.tenant_id=v_tenant AND m.contract_id=p_contract_id)
    OR jsonb_array_length(public.accounting_read_document_journals(v_tenant,'INTERIOR_HANDOVER',p_contract_id))>0 THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_SOURCE_ALREADY_POSTED' USING ERRCODE='23514'; END IF;
  UPDATE public.interior_contracts SET accounting_basis=p_accounting_basis,accounting_basis_evidence_reference=btrim(p_evidence_reference),updated_at=now()
    WHERE tenant_id=v_tenant AND id=p_contract_id;
  INSERT INTO public.audit_logs(action,table_name,record_id,changed_by_id,tenant_id,new_data) VALUES('UPDATE','interior_contracts',p_contract_id,auth.uid(),v_tenant,
    jsonb_build_object('operation','INTERIOR_ACCOUNTING_BASIS_SET','projectId',p_project_id,'accountingBasis',p_accounting_basis,'evidenceReference',btrim(p_evidence_reference)));
  RETURN jsonb_build_object('contractId',p_contract_id,'accountingBasis',p_accounting_basis,'status','set');
END;
$$;
REVOKE ALL ON FUNCTION public.interior_set_contract_accounting_basis(uuid,uuid,text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.interior_set_contract_accounting_basis(uuid,uuid,text,text) TO authenticated;
CREATE FUNCTION public.interior_record_work_measurement(p_project_id uuid,p_contract_id uuid,p_period_end date,p_measured_net_amount numeric,p_evidence_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_tenant uuid:=public.interior_actor_tenant(); v_contract public.interior_contracts%ROWTYPE; v_quote public.interior_quotations%ROWTYPE;
  v_net_limit numeric; v_existing public.interior_contract_work_measurements%ROWTYPE; v_id uuid; v_actor uuid:=auth.uid();
BEGIN
  IF v_actor IS NULL OR v_tenant IS NULL OR p_period_end IS NULL OR p_period_end>current_date
    OR p_measured_net_amount IS NULL OR p_measured_net_amount<=0 OR p_measured_net_amount<>round(p_measured_net_amount,2)
    OR length(btrim(coalesce(p_evidence_reference,''))) NOT BETWEEN 4 AND 1000
    OR NOT public.interior_has_permission('interior:finance:write',v_tenant,p_project_id,NULL) THEN RAISE EXCEPTION 'INTERIOR_WORK_MEASUREMENT_INPUT_OR_PERMISSION_INVALID' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_contract FROM public.interior_contracts c WHERE c.tenant_id=v_tenant AND c.project_id=p_project_id AND c.id=p_contract_id FOR UPDATE;
  IF NOT FOUND OR v_contract.status NOT IN ('signed','active') OR v_contract.accounting_basis IS DISTINCT FROM 'planned_payment_schedule'
    OR length(btrim(coalesce(v_contract.accounting_basis_evidence_reference,'')))<4 THEN RAISE EXCEPTION 'INTERIOR_WORK_MEASUREMENT_ACCOUNTING_BASIS_REQUIRED' USING ERRCODE='23514'; END IF;
  SELECT * INTO v_quote FROM public.interior_quotations q WHERE q.tenant_id=v_tenant AND q.project_id=p_project_id AND q.id=v_contract.quotation_id FOR SHARE;
  IF NOT FOUND OR v_quote.status NOT IN ('accepted','approved_by_client') OR v_quote.grand_total<>v_contract.current_contract_value
    OR v_quote.subtotal-v_quote.discount_amount<=0 OR v_quote.subtotal-v_quote.discount_amount+v_quote.vat_amount<>v_quote.grand_total
    OR EXISTS(SELECT 1 FROM public.interior_contract_addenda a WHERE a.tenant_id=v_tenant AND a.contract_id=p_contract_id AND a.status='approved') THEN RAISE EXCEPTION 'INTERIOR_WORK_MEASUREMENT_COMMERCIAL_BASIS_UNVERIFIED' USING ERRCODE='23514'; END IF;
  v_net_limit:=v_quote.subtotal-v_quote.discount_amount;
  SELECT * INTO v_existing FROM public.interior_contract_work_measurements m WHERE m.tenant_id=v_tenant AND m.contract_id=p_contract_id AND m.period_end=p_period_end FOR UPDATE;
  IF FOUND THEN
    IF v_existing.measured_net_amount=p_measured_net_amount AND v_existing.evidence_reference=btrim(p_evidence_reference) THEN RETURN jsonb_build_object('id',v_existing.id,'status','already_recorded'); END IF;
    RAISE EXCEPTION 'INTERIOR_WORK_MEASUREMENT_PERIOD_CONFLICT' USING ERRCODE='23505';
  END IF;
  IF (SELECT coalesce(sum(m.measured_net_amount),0) FROM public.interior_contract_work_measurements m WHERE m.tenant_id=v_tenant AND m.contract_id=p_contract_id)+p_measured_net_amount>v_net_limit
    THEN RAISE EXCEPTION 'INTERIOR_WORK_MEASUREMENT_EXCEEDS_SIGNED_NET_VALUE' USING ERRCODE='23514'; END IF;
  INSERT INTO public.interior_contract_work_measurements(tenant_id,project_id,contract_id,period_end,measured_net_amount,evidence_reference,created_by)
    VALUES(v_tenant,p_project_id,p_contract_id,p_period_end,round(p_measured_net_amount,2),btrim(p_evidence_reference),v_actor) RETURNING id INTO v_id;
  INSERT INTO public.interior_finance_outbox(tenant_id,event_type,reference_type,reference_id,payload)
    VALUES(v_tenant,'INTERIOR_WORK_MEASUREMENT_CONFIRMED','WORK_MEASUREMENT',v_id::text,jsonb_build_object('project_id',p_project_id,'contract_id',p_contract_id));
  INSERT INTO public.audit_logs(action,table_name,record_id,changed_by_id,tenant_id,new_data) VALUES('INSERT','interior_contract_work_measurements',v_id,v_actor,v_tenant,
    jsonb_build_object('projectId',p_project_id,'contractId',p_contract_id,'periodEnd',p_period_end,'measuredNetAmount',p_measured_net_amount,'evidenceReference',btrim(p_evidence_reference)));
  RETURN jsonb_build_object('id',v_id,'status','recorded');
END;
$$;
REVOKE ALL ON FUNCTION public.interior_record_work_measurement(uuid,uuid,date,numeric,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.interior_record_work_measurement(uuid,uuid,date,numeric,text) TO authenticated;

CREATE FUNCTION public.interior_issue_accounting_invoice(p_project_id uuid,p_contract_id uuid,p_milestone_id uuid,p_invoice_number text,p_issue_date date,p_due_date date,
  p_net_amount numeric,p_vat_rate numeric,p_vat_amount numeric,p_gross_amount numeric,p_measured_work_net_amount numeric,
  p_work_evidence_reference text,p_invoice_evidence_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_tenant uuid:=public.interior_actor_tenant(); v_contract public.interior_contracts%ROWTYPE; v_quote public.interior_quotations%ROWTYPE; v_milestone public.interior_payment_milestones%ROWTYPE;
  v_existing public.interior_accounting_invoices%ROWTYPE; v_id uuid; v_actor uuid:=auth.uid();
BEGIN
  IF v_actor IS NULL OR v_tenant IS NULL OR p_issue_date IS NULL OR p_net_amount IS NULL OR p_net_amount<=0 OR p_net_amount<>round(p_net_amount,2)
    OR p_vat_rate IS NULL OR p_vat_rate<0 OR p_vat_rate>100 OR p_vat_rate<>round(p_vat_rate,2)
    OR p_vat_amount IS NULL OR p_vat_amount<0 OR p_vat_amount<>round(p_vat_amount,2)
    OR p_gross_amount IS NULL OR p_gross_amount<>round(p_gross_amount,2) OR p_gross_amount<>p_net_amount+p_vat_amount
    OR length(btrim(coalesce(p_invoice_number,''))) NOT BETWEEN 1 AND 120
    OR length(btrim(coalesce(p_invoice_evidence_reference,''))) NOT BETWEEN 4 AND 1000
    OR NOT public.interior_has_permission('interior:finance:write',v_tenant,p_project_id,NULL) THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_INVOICE_INPUT_OR_PERMISSION_INVALID' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_contract FROM public.interior_contracts c WHERE c.tenant_id=v_tenant AND c.project_id=p_project_id AND c.id=p_contract_id FOR UPDATE;
  IF NOT FOUND OR v_contract.status NOT IN ('signed','active','completed') OR v_contract.accounting_basis IS NULL
    OR length(btrim(coalesce(v_contract.accounting_basis_evidence_reference,'')))<4 THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_BASIS_REQUIRED' USING ERRCODE='23514'; END IF;
  SELECT * INTO v_quote FROM public.interior_quotations q WHERE q.tenant_id=v_tenant AND q.project_id=p_project_id AND q.id=v_contract.quotation_id FOR SHARE;
  IF NOT FOUND OR v_quote.status NOT IN ('accepted','approved_by_client') OR v_quote.grand_total<>v_contract.current_contract_value
    OR v_quote.subtotal-v_quote.discount_amount<=0 OR v_quote.subtotal-v_quote.discount_amount+v_quote.vat_amount<>v_quote.grand_total
    OR EXISTS(SELECT 1 FROM public.interior_contract_addenda a WHERE a.tenant_id=v_tenant AND a.contract_id=p_contract_id AND a.status='approved')
    THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_INVOICE_COMMERCIAL_BASIS_UNVERIFIED' USING ERRCODE='23514'; END IF;
  SELECT * INTO v_milestone FROM public.interior_payment_milestones m WHERE m.tenant_id=v_tenant AND m.contract_id=p_contract_id AND m.id=p_milestone_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_INVOICE_MILESTONE_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  SELECT * INTO v_existing FROM public.interior_accounting_invoices i WHERE i.tenant_id=v_tenant AND i.milestone_id=p_milestone_id FOR UPDATE;
  IF FOUND THEN
    IF v_existing.contract_id=p_contract_id AND v_existing.invoice_number=btrim(p_invoice_number) AND v_existing.issue_date=p_issue_date
      AND v_existing.due_date IS NOT DISTINCT FROM p_due_date AND v_existing.net_amount=p_net_amount AND v_existing.vat_rate=p_vat_rate
      AND v_existing.vat_amount=p_vat_amount AND v_existing.gross_amount=p_gross_amount
      AND v_existing.measured_work_net_amount IS NOT DISTINCT FROM p_measured_work_net_amount
      AND v_existing.work_evidence_reference IS NOT DISTINCT FROM nullif(btrim(p_work_evidence_reference),'')
      AND v_existing.invoice_evidence_reference=btrim(p_invoice_evidence_reference)
      THEN RETURN jsonb_build_object('id',v_existing.id,'status','already_issued'); END IF;
    RAISE EXCEPTION 'INTERIOR_ACCOUNTING_INVOICE_MILESTONE_ALREADY_ISSUED' USING ERRCODE='23505';
  END IF;
  IF EXISTS(SELECT 1 FROM public.interior_accounting_invoices i WHERE i.tenant_id=v_tenant AND i.invoice_number=btrim(p_invoice_number))
    THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_INVOICE_NUMBER_DUPLICATE' USING ERRCODE='23505'; END IF;
  IF (SELECT coalesce(sum(i.gross_amount),0) FROM public.interior_accounting_invoices i WHERE i.tenant_id=v_tenant AND i.contract_id=p_contract_id)+p_gross_amount>v_contract.current_contract_value
    THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_INVOICE_EXCEEDS_SIGNED_GROSS_VALUE' USING ERRCODE='23514'; END IF;
  IF v_contract.accounting_basis='actual_work_quantity' AND (
    p_measured_work_net_amount IS DISTINCT FROM p_net_amount OR p_measured_work_net_amount IS NULL
    OR btrim(p_work_evidence_reference) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    OR NOT EXISTS(SELECT 1 FROM public.interior_handover_dossiers hd
      JOIN public.interior_handover_acceptance_requests r ON r.id=hd.customer_acceptance_request_id AND r.tenant_id=hd.tenant_id
        AND r.dossier_id=hd.id AND r.contract_id=hd.contract_id AND r.project_id=hd.project_id
      WHERE hd.tenant_id=v_tenant AND hd.project_id=p_project_id AND hd.contract_id=p_contract_id
        AND hd.id::text=btrim(p_work_evidence_reference) AND hd.status='completed' AND hd.client_accepted AND hd.open_punch_list_items=0
        AND r.status='approved' AND r.responded_at IS NOT NULL AND r.signature_storage_path IS NOT NULL
        AND r.signature_file_size_bytes>0 AND r.signature_uploaded_at IS NOT NULL AND length(r.signature_sha256_hash)=64)
  ) THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_ACTUAL_QUANTITY_EVIDENCE_INVALID' USING ERRCODE='23514'; END IF;
  INSERT INTO public.interior_accounting_invoices(tenant_id,project_id,contract_id,milestone_id,accounting_basis,invoice_number,issue_date,due_date,
    net_amount,measured_work_net_amount,vat_rate,vat_amount,gross_amount,work_evidence_reference,invoice_evidence_reference,created_by)
  VALUES(v_tenant,p_project_id,p_contract_id,p_milestone_id,v_contract.accounting_basis,btrim(p_invoice_number),p_issue_date,p_due_date,
    round(p_net_amount,2),p_measured_work_net_amount,p_vat_rate,round(p_vat_amount,2),round(p_gross_amount,2),btrim(p_work_evidence_reference),btrim(p_invoice_evidence_reference),v_actor)
  RETURNING id INTO v_id;
  INSERT INTO public.interior_finance_outbox(tenant_id,event_type,reference_type,reference_id,payload)
    VALUES(v_tenant,'INTERIOR_INVOICE_ISSUED','INTERIOR_INVOICE',v_id::text,jsonb_build_object('project_id',p_project_id,'contract_id',p_contract_id,'milestone_id',p_milestone_id));
  INSERT INTO public.audit_logs(action,table_name,record_id,changed_by_id,tenant_id,new_data) VALUES('INSERT','interior_accounting_invoices',v_id,v_actor,v_tenant,
    jsonb_build_object('projectId',p_project_id,'contractId',p_contract_id,'milestoneId',p_milestone_id,'invoiceNumber',btrim(p_invoice_number),
      'issueDate',p_issue_date,'netAmount',p_net_amount,'vatRate',p_vat_rate,'vatAmount',p_vat_amount,'grossAmount',p_gross_amount,
      'measuredWorkNetAmount',p_measured_work_net_amount,'basis',v_contract.accounting_basis,
      'workEvidenceReference',btrim(p_work_evidence_reference),'invoiceEvidenceReference',btrim(p_invoice_evidence_reference)));
  RETURN jsonb_build_object('id',v_id,'status','issued','accountingBasis',v_contract.accounting_basis);
END;
$$;
REVOKE ALL ON FUNCTION public.interior_issue_accounting_invoice(uuid,uuid,uuid,text,date,date,numeric,numeric,numeric,numeric,numeric,text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.interior_issue_accounting_invoice(uuid,uuid,uuid,text,date,date,numeric,numeric,numeric,numeric,numeric,text,text) TO authenticated;

CREATE FUNCTION public.interior_read_finance_receivables(p_project_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_tenant uuid:=public.interior_actor_tenant(); v_contracts jsonb; v_invoices jsonb; v_measurements jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL THEN RAISE EXCEPTION 'ACTIVE_ACTOR_REQUIRED' USING ERRCODE='42501'; END IF;
  IF p_project_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.interior_projects p WHERE p.id=p_project_id AND p.tenant_id=v_tenant
    AND public.interior_has_permission('interior:finance:read',v_tenant,p.id,p.branch_id)) THEN RAISE EXCEPTION 'FINANCE_PROJECT_ACCESS_DENIED' USING ERRCODE='42501'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('contractId',c.id,'projectId',p.id,'contractNumber',c.contract_number,'contractValue',c.current_contract_value,
    'accountingBasis',c.accounting_basis,'basisEvidenceReference',c.accounting_basis_evidence_reference,
    'canWrite',public.interior_has_permission('interior:finance:write',v_tenant,p.id,p.branch_id),
    'canSetBasis',public.interior_has_permission('interior:finance:write',v_tenant,p.id,p.branch_id) AND public.interior_actor_is_scoped_owner_admin(v_tenant,p.id)) ORDER BY c.contract_number),'[]'::jsonb) INTO v_contracts
  FROM public.interior_contracts c JOIN public.interior_projects p ON p.id=c.project_id AND p.tenant_id=c.tenant_id
  WHERE c.tenant_id=v_tenant AND c.status IN ('signed','active','completed') AND (p_project_id IS NULL OR p.id=p_project_id)
    AND public.interior_has_permission('interior:finance:read',v_tenant,p.id,p.branch_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'projectId',i.project_id,'contractId',i.contract_id,'milestoneId',i.milestone_id,
    'invoiceNumber',i.invoice_number,'issueDate',i.issue_date,'dueDate',i.due_date,'netAmount',i.net_amount,'vatRate',i.vat_rate,'vatAmount',i.vat_amount,
    'grossAmount',i.gross_amount,'accountingBasis',i.accounting_basis,'workEvidenceReference',i.work_evidence_reference,
    'invoiceEvidenceReference',i.invoice_evidence_reference,'milestoneName',m.name,'milestoneAmount',m.amount,
    'appliedReceipts',coalesce(pay.paid,0),'receivable',greatest(i.gross_amount-coalesce(pay.paid,0),0),
    'accountingStatus',coalesce(o.status,'PENDING'),'recognizedRevenue',coalesce(revenue.amount,0),'journalCount',coalesce(jc.count,0))
    ORDER BY i.issue_date DESC,i.invoice_number),'[]'::jsonb) INTO v_invoices
  FROM public.interior_accounting_invoices i JOIN public.interior_payment_milestones m ON m.id=i.milestone_id AND m.tenant_id=i.tenant_id AND m.contract_id=i.contract_id
  JOIN public.interior_projects p ON p.id=i.project_id AND p.tenant_id=i.tenant_id
  LEFT JOIN LATERAL(SELECT sum(t.amount) AS paid FROM public.interior_payment_transactions t WHERE t.tenant_id=i.tenant_id AND t.contract_id=i.contract_id AND t.milestone_id=i.milestone_id) pay ON true
  LEFT JOIN public.interior_finance_outbox o ON o.tenant_id=i.tenant_id AND o.event_type='INTERIOR_INVOICE_ISSUED' AND o.reference_type='INTERIOR_INVOICE' AND o.reference_id=i.id::text
  LEFT JOIN LATERAL(SELECT count(*) FROM jsonb_array_elements(public.accounting_read_document_journals(i.tenant_id,'INTERIOR_INVOICE',i.id)) journals(value)) jc ON true
  LEFT JOIN LATERAL(SELECT sum((line.value->>'credit')::numeric) AS amount FROM jsonb_array_elements(public.accounting_read_document_journals(i.tenant_id,'INTERIOR_INVOICE',i.id)) journals(value)
    CROSS JOIN LATERAL jsonb_array_elements(journals.value->'lines') line(value) WHERE journals.value->>'status'='POSTED' AND line.value->>'accountCode'='511') revenue ON true
  WHERE i.tenant_id=v_tenant AND (p_project_id IS NULL OR p.id=p_project_id) AND public.interior_has_permission('interior:finance:read',v_tenant,p.id,p.branch_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'projectId',m.project_id,'contractId',m.contract_id,'periodEnd',m.period_end,
    'amount',m.measured_net_amount,'evidenceReference',m.evidence_reference,'accountingStatus',coalesce(o.status,'PENDING')) ORDER BY m.period_end DESC),'[]'::jsonb) INTO v_measurements
  FROM public.interior_contract_work_measurements m JOIN public.interior_projects p ON p.id=m.project_id AND p.tenant_id=m.tenant_id
  LEFT JOIN public.interior_finance_outbox o ON o.tenant_id=m.tenant_id AND o.event_type='INTERIOR_WORK_MEASUREMENT_CONFIRMED' AND o.reference_type='WORK_MEASUREMENT' AND o.reference_id=m.id::text
  WHERE m.tenant_id=v_tenant AND (p_project_id IS NULL OR p.id=p_project_id) AND public.interior_has_permission('interior:finance:read',v_tenant,p.id,p.branch_id);
  RETURN jsonb_build_object('contracts',v_contracts,'invoices',v_invoices,'measurements',v_measurements);
END;
$$;
REVOKE ALL ON FUNCTION public.interior_read_finance_receivables(uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.interior_read_finance_receivables(uuid) TO authenticated;
DO $$ DECLARE d text; old_text text; new_text text; BEGIN
  d:=pg_get_functiondef('public.interior_post_contract_accounting(uuid,uuid,uuid,boolean,boolean)'::regprocedure);
  old_text:='ORDER BY hd.created_at DESC,hd.id DESC LIMIT 1 FOR SHARE OF hd,r;'||E'\n IF FOUND THEN\n  BEGIN';
  new_text:='ORDER BY hd.created_at DESC,hd.id DESC LIMIT 1 FOR SHARE OF hd,r;'||E'\n IF FOUND AND c.accounting_basis IS NULL THEN\n  BEGIN';
  IF position(old_text IN d)=0 THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_HANDOVER_DEFINITION_DRIFT'; END IF;
  EXECUTE replace(d,old_text,new_text);
  d:=pg_get_functiondef('public.interior_process_accounting_queue(integer)'::regprocedure);
  old_text:='IF o.event_type=''INTERIOR_HANDOVER_ACCEPTED'' AND jsonb_array_length(public.accounting_read_document_journals(o.tenant_id,''INTERIOR_HANDOVER'',v_contract))<>1 THEN';
  new_text:='IF o.event_type=''INTERIOR_HANDOVER_ACCEPTED'' AND (SELECT c.accounting_basis IS NULL FROM public.interior_contracts c WHERE c.tenant_id=o.tenant_id AND c.id=v_contract) AND jsonb_array_length(public.accounting_read_document_journals(o.tenant_id,''INTERIOR_HANDOVER'',v_contract))<>1 THEN';
  IF position(old_text IN d)=0 THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_QUEUE_DEFINITION_DRIFT'; END IF;
  EXECUTE replace(d,old_text,new_text);
END $$;
-- Extend the already-approved narrow source type allowlist; abort on definition drift.
DO $$ DECLARE d text; old_text text; new_text text; BEGIN
  d:=pg_get_functiondef('public.accounting_post_idempotent_journal(uuid,text,text,text,uuid,date,jsonb,uuid)'::regprocedure);
  old_text:='p_reference_type NOT IN(''INTERIOR_PAYMENT'',''INTERIOR_HANDOVER'',''INTERIOR_RECLASSIFICATION'')';
  new_text:='p_reference_type NOT IN(''INTERIOR_PAYMENT'',''INTERIOR_HANDOVER'',''INTERIOR_RECLASSIFICATION'',''INTERIOR_INVOICE'',''INTERIOR_WORK_MEASUREMENT'')';
  IF position(old_text IN d)=0 THEN RAISE EXCEPTION 'ACCOUNTING_OWNER_DEFINITION_DRIFT'; END IF;
  EXECUTE replace(d,old_text,new_text);
END $$;

CREATE FUNCTION public.interior_process_tt99_source_queue(p_limit integer DEFAULT 20)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.interior_finance_outbox; v_measure public.interior_contract_work_measurements%ROWTYPE;
  v_invoice public.interior_accounting_invoices%ROWTYPE; v_contract public.interior_contracts%ROWTYPE;
  v_lines jsonb; v_id uuid; v_actor uuid; v_journals jsonb; v_success integer:=0; v_failed integer:=0;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_BATCH_INVALID'; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('interior-accounting-tt99-source',0)) THEN RETURN jsonb_build_object('completed',0,'failed',0,'busy',true); END IF;
  FOR o IN SELECT * FROM public.interior_finance_outbox WHERE status IN('PENDING','FAILED') AND retry_count<max_retries
    AND next_retry_at<=now() AND event_type IN('INTERIOR_WORK_MEASUREMENT_CONFIRMED','INTERIOR_INVOICE_ISSUED')
    ORDER BY next_retry_at,id LIMIT p_limit FOR UPDATE SKIP LOCKED LOOP
    BEGIN
      v_actor:=NULL;
      IF o.event_type='INTERIOR_WORK_MEASUREMENT_CONFIRMED' AND o.reference_type='WORK_MEASUREMENT' THEN
        SELECT * INTO v_measure FROM public.interior_contract_work_measurements m WHERE m.tenant_id=o.tenant_id AND m.id::text=o.reference_id FOR SHARE;
        IF NOT FOUND THEN RAISE EXCEPTION 'INTERIOR_WORK_MEASUREMENT_NOT_FOUND'; END IF;
        SELECT * INTO v_contract FROM public.interior_contracts c WHERE c.tenant_id=o.tenant_id AND c.id=v_measure.contract_id FOR SHARE;
        IF NOT FOUND OR v_contract.accounting_basis IS DISTINCT FROM 'planned_payment_schedule' THEN RAISE EXCEPTION 'INTERIOR_WORK_MEASUREMENT_BASIS_MISMATCH'; END IF;
        v_actor:=v_measure.created_by;
        v_lines:=jsonb_build_array(jsonb_build_object('accountCode','337','debit',v_measure.measured_net_amount,'credit',0),
          jsonb_build_object('accountCode','511','debit',0,'credit',v_measure.measured_net_amount));
        v_id:=public.accounting_post_idempotent_journal(o.tenant_id,'interior:work-measurement:'||v_measure.id,
          'Doanh thu khối lượng hoàn thành Interior đến '||v_measure.period_end,'INTERIOR_WORK_MEASUREMENT',v_measure.id,v_measure.period_end,v_lines,v_actor);
        v_journals:=public.accounting_read_document_journals(o.tenant_id,'INTERIOR_WORK_MEASUREMENT',v_measure.id);
        IF jsonb_array_length(v_journals)<>1 OR v_journals->0->>'status'<>'POSTED' OR v_journals->0->>'sourceKey'<>'interior:work-measurement:'||v_measure.id
          THEN RAISE EXCEPTION 'INTERIOR_WORK_MEASUREMENT_JOURNAL_EVIDENCE_INVALID'; END IF;
      ELSIF o.event_type='INTERIOR_INVOICE_ISSUED' AND o.reference_type='INTERIOR_INVOICE' THEN
        SELECT * INTO v_invoice FROM public.interior_accounting_invoices i WHERE i.tenant_id=o.tenant_id AND i.id::text=o.reference_id FOR SHARE;
        IF NOT FOUND THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_INVOICE_NOT_FOUND'; END IF;
        SELECT * INTO v_contract FROM public.interior_contracts c WHERE c.tenant_id=o.tenant_id AND c.id=v_invoice.contract_id FOR SHARE;
        IF NOT FOUND OR v_contract.accounting_basis IS DISTINCT FROM v_invoice.accounting_basis THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_INVOICE_BASIS_MISMATCH'; END IF;
        v_actor:=v_invoice.created_by;
        IF v_invoice.accounting_basis='planned_payment_schedule' THEN
          v_lines:=jsonb_build_array(jsonb_build_object('accountCode','131','debit',v_invoice.gross_amount,'credit',0),
            jsonb_build_object('accountCode','337','debit',0,'credit',v_invoice.net_amount));
        ELSE
          IF v_invoice.measured_work_net_amount IS DISTINCT FROM v_invoice.net_amount OR length(btrim(v_invoice.work_evidence_reference))<4
            THEN RAISE EXCEPTION 'INTERIOR_ACTUAL_QUANTITY_EVIDENCE_REQUIRED'; END IF;
          v_lines:=jsonb_build_array(jsonb_build_object('accountCode','131','debit',v_invoice.gross_amount,'credit',0),
            jsonb_build_object('accountCode','511','debit',0,'credit',v_invoice.net_amount));
        END IF;
        IF v_invoice.vat_amount>0 THEN v_lines:=v_lines||jsonb_build_array(jsonb_build_object('accountCode','3331','debit',0,'credit',v_invoice.vat_amount)); END IF;
        v_id:=public.accounting_post_idempotent_journal(o.tenant_id,'interior:invoice:'||v_invoice.id,
          'Hóa đơn Interior '||v_invoice.invoice_number,'INTERIOR_INVOICE',v_invoice.id,v_invoice.issue_date,v_lines,v_actor);
        v_journals:=public.accounting_read_document_journals(o.tenant_id,'INTERIOR_INVOICE',v_invoice.id);
        IF jsonb_array_length(v_journals)<>1 OR v_journals->0->>'status'<>'POSTED' OR v_journals->0->>'sourceKey'<>'interior:invoice:'||v_invoice.id
          THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_INVOICE_JOURNAL_EVIDENCE_INVALID'; END IF;
      ELSE RAISE EXCEPTION 'INTERIOR_ACCOUNTING_SOURCE_EVENT_INVALID'; END IF;
      IF v_actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.tenants WHERE id=o.tenant_id AND status='active') THEN RAISE EXCEPTION 'INTERIOR_ACCOUNTING_SOURCE_ACTOR_REQUIRED'; END IF;
      UPDATE public.interior_finance_outbox SET status='COMPLETED',processed_at=coalesce(processed_at,now()),last_error=NULL WHERE id=o.id;
      v_success:=v_success+1;
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.interior_finance_outbox SET retry_count=retry_count+1,status=CASE WHEN retry_count+1>=max_retries THEN 'DEAD' ELSE 'FAILED' END,
        last_error=SQLERRM,next_retry_at=now()+interval '5 minutes' WHERE id=o.id;
      v_failed:=v_failed+1;
    END;
  END LOOP;
  RETURN jsonb_build_object('completed',v_success,'failed',v_failed);
END;
$$;
REVOKE ALL ON FUNCTION public.interior_process_tt99_source_queue(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.interior_process_tt99_source_queue(integer) TO service_role;
SELECT cron.alter_job(cron.schedule('interior-tt99-source-worker','* * * * *','SELECT public.interior_process_tt99_source_queue(20)'),active:=false);
SELECT cron.alter_job(jobid,active:=true) FROM cron.job WHERE jobname='interior-tt99-source-worker';
COMMIT;
