BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE TABLE public.interior_workshop_payment_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  contract_id uuid NOT NULL,
  bom_revision_id uuid NOT NULL,
  factory_id uuid NOT NULL,
  source_location_id uuid NOT NULL,
  requested_by uuid NOT NULL,
  request_reason text NOT NULL CHECK (length(btrim(request_reason)) BETWEEN 10 AND 2000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','consumed')),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  consumed_by uuid,
  consumed_at timestamptz,
  consumed_order_id uuid,
  consumed_idempotency_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_iwpe_project FOREIGN KEY (tenant_id,project_id)
    REFERENCES public.interior_projects(tenant_id,id) ON DELETE CASCADE,
  CONSTRAINT fk_iwpe_contract FOREIGN KEY (tenant_id,contract_id)
    REFERENCES public.interior_contracts(tenant_id,id) ON DELETE CASCADE,
  CONSTRAINT chk_iwpe_decision CHECK (
    (status IN ('pending') AND decided_by IS NULL AND decided_at IS NULL)
    OR (status IN ('approved','rejected','consumed') AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
  ),
  CONSTRAINT chk_iwpe_consumption CHECK (
    (status='consumed' AND consumed_by IS NOT NULL AND consumed_at IS NOT NULL
      AND consumed_order_id IS NOT NULL AND consumed_idempotency_key IS NOT NULL)
    OR (status<>'consumed' AND consumed_by IS NULL AND consumed_at IS NULL
      AND consumed_order_id IS NULL AND consumed_idempotency_key IS NULL)
  )
);
ALTER TABLE public.interior_workshop_payment_exceptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.interior_workshop_payment_exceptions FROM PUBLIC,anon,authenticated,service_role;
-- zero-downtime: allow blocking-index - new product table scoped lookup
CREATE INDEX idx_iwpe_project_status_created
  ON public.interior_workshop_payment_exceptions(tenant_id,project_id,status,created_at DESC);
-- zero-downtime: allow blocking-index - one open exception per exact release source
CREATE UNIQUE INDEX uq_iwpe_open_release_source
  ON public.interior_workshop_payment_exceptions(tenant_id,project_id,contract_id,bom_revision_id,factory_id,source_location_id)
  WHERE status IN ('pending','approved');

CREATE FUNCTION public.interior_workshop_payment_gate_snapshot(
  p_project_id uuid,p_contract_id uuid,p_bom_revision_id uuid,p_factory_id uuid,p_source_location_id uuid
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_tenant uuid:=public.interior_actor_tenant();
  v_contract public.interior_contracts%ROWTYPE;
  v_first public.interior_payment_milestones%ROWTYPE;
  v_count integer:=0;
  v_schedule_amount numeric:=0;
  v_schedule_percent numeric:=0;
  v_paid numeric:=0;
  v_valid boolean:=false;
  v_exceptions jsonb:='[]'::jsonb;
BEGIN
  IF v_tenant IS NULL OR p_project_id IS NULL OR p_contract_id IS NULL
    OR p_bom_revision_id IS NULL OR p_factory_id IS NULL OR p_source_location_id IS NULL THEN
    RAISE EXCEPTION 'INTERIOR_PAYMENT_GATE_SCOPE_INVALID' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_contract FROM public.interior_contracts c
    WHERE c.tenant_id=v_tenant AND c.project_id=p_project_id AND c.id=p_contract_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'INTERIOR_PAYMENT_GATE_CONTRACT_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  SELECT count(*),coalesce(sum(m.amount),0),coalesce(sum(m.percentage),0)
    INTO v_count,v_schedule_amount,v_schedule_percent
    FROM public.interior_payment_milestones m
    WHERE m.tenant_id=v_tenant AND m.contract_id=p_contract_id;
  SELECT * INTO v_first FROM public.interior_payment_milestones m
    WHERE m.tenant_id=v_tenant AND m.contract_id=p_contract_id AND m.milestone_order=1;
  IF FOUND THEN
    SELECT coalesce(sum(t.amount),0) INTO v_paid FROM public.interior_payment_transactions t
      WHERE t.tenant_id=v_tenant AND t.contract_id=p_contract_id AND t.milestone_id=v_first.id;
    v_valid:=v_count>0 AND v_first.amount>0 AND v_contract.current_contract_value>0
      AND abs(v_schedule_amount-v_contract.current_contract_value)<=0.01
      AND abs(v_schedule_percent-100)<=0.01;
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',e.id,'status',e.status,'reason',e.request_reason,'requestedAt',e.created_at,
    'requestedBy',e.requested_by,'decidedBy',e.decided_by,'decidedAt',e.decided_at,
    'decisionNote',e.decision_note,'consumedOrderId',e.consumed_order_id
  ) ORDER BY e.created_at DESC),'[]'::jsonb)
    INTO v_exceptions
    FROM (SELECT * FROM public.interior_workshop_payment_exceptions e
      WHERE e.tenant_id=v_tenant AND e.project_id=p_project_id AND e.contract_id=p_contract_id
        AND e.bom_revision_id=p_bom_revision_id AND e.factory_id=p_factory_id
        AND e.source_location_id=p_source_location_id
      ORDER BY e.created_at DESC LIMIT 10) e;
  RETURN jsonb_build_object(
    'actorId',auth.uid(),'projectId',p_project_id,'contractId',p_contract_id,'contractStatus',v_contract.status,
    'scheduleValid',v_valid,'requiredAmount',CASE WHEN v_valid THEN v_first.amount ELSE NULL END,
    'requiredMilestone',CASE WHEN v_valid THEN v_first.name ELSE NULL END,
    'qualifyingPaidAmount',CASE WHEN v_valid THEN v_paid ELSE 0 END,
    'gateMet',v_valid AND v_paid>=v_first.amount,
    'exceptions',v_exceptions
  );
END;
$$;
REVOKE ALL ON FUNCTION public.interior_workshop_payment_gate_snapshot(uuid,uuid,uuid,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.interior_read_workshop_payment_gate(
  p_project_id uuid,p_contract_id uuid,p_bom_revision_id uuid,p_factory_id uuid,p_source_location_id uuid
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_tenant uuid:=public.interior_actor_tenant(); v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL
    OR NOT (public.interior_has_permission('interior:approval:read',v_tenant,p_project_id,NULL)
      OR public.interior_has_permission('interior:approval:submit',v_tenant,p_project_id,NULL)
      OR public.interior_has_permission('interior:approval:decide',v_tenant,p_project_id,NULL)
      OR public.interior_has_permission('interior:production_order:release',v_tenant,p_project_id,NULL)) THEN
    RAISE EXCEPTION 'INTERIOR_PAYMENT_GATE_READ_DENIED' USING ERRCODE='42501';
  END IF;
  v_result:=public.interior_workshop_payment_gate_snapshot(
    p_project_id,p_contract_id,p_bom_revision_id,p_factory_id,p_source_location_id);
  RETURN v_result||jsonb_build_object(
    'canSubmit',public.interior_has_permission('interior:approval:submit',v_tenant,p_project_id,NULL),
    'canDecide',public.interior_has_permission('interior:approval:decide',v_tenant,p_project_id,NULL),
    'canRelease',public.interior_has_permission('interior:production_order:release',v_tenant,p_project_id,NULL),
    'canSelfApprove',public.interior_actor_is_scoped_owner_admin(v_tenant,p_project_id)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.interior_read_workshop_payment_gate(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.interior_read_workshop_payment_gate(uuid,uuid,uuid,uuid,uuid) TO authenticated;

CREATE FUNCTION public.interior_request_workshop_payment_exception(
  p_project_id uuid,p_contract_id uuid,p_bom_revision_id uuid,p_factory_id uuid,
  p_source_location_id uuid,p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_tenant uuid:=public.interior_actor_tenant();
  v_existing public.interior_workshop_payment_exceptions%ROWTYPE;
  v_gate jsonb;
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL
    OR NOT public.interior_has_permission('interior:approval:submit',v_tenant,p_project_id,NULL)
    OR NOT public.manufacturing_factory_access_allowed(v_tenant,p_factory_id)
    OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 10 AND 2000 THEN
    RAISE EXCEPTION 'INTERIOR_PAYMENT_EXCEPTION_REQUEST_DENIED_OR_INVALID' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(
    SELECT 1 FROM public.interior_contracts c
    JOIN public.interior_projects p ON p.id=c.project_id AND p.tenant_id=c.tenant_id
    JOIN public.interior_manufacturing_bom_links l ON l.tenant_id=c.tenant_id AND l.project_id=c.project_id
    JOIN public.manufacturing_bom_revisions bom ON bom.tenant_id=l.tenant_id
      AND bom.id=l.manufacturing_bom_revision_id AND bom.status='approved'
    JOIN public.interior_boqs b ON b.id=l.boq_id AND b.tenant_id=l.tenant_id AND b.project_id=l.project_id
      AND b.snapshot_sealed_at IS NOT NULL AND b.status IN ('approved','locked_for_contract')
    JOIN public.interior_design_revisions d ON d.id=l.design_revision_id AND d.tenant_id=l.tenant_id
      AND d.project_id=l.project_id AND d.status='approved'
    JOIN public.interior_quotations q ON q.id=c.quotation_id AND q.tenant_id=c.tenant_id
      AND q.project_id=c.project_id AND q.status='accepted'
    JOIN public.interior_customer_approvals a ON a.id=c.customer_approval_id AND a.tenant_id=c.tenant_id
      AND a.project_id=c.project_id AND a.subject_type='contract' AND a.subject_id=c.id
      AND a.status='approved' AND a.approved_at IS NOT NULL AND length(btrim(a.signature_storage_path))>0
      AND a.signature_file_size_bytes>0 AND a.signature_sha256_hash ~* '^[0-9a-f]{64}$'
    WHERE c.tenant_id=v_tenant AND c.project_id=p_project_id AND c.id=p_contract_id
      AND c.status IN ('signed','active') AND l.manufacturing_bom_revision_id=p_bom_revision_id
      AND l.factory_org_unit_id=p_factory_id AND b.id=c.boq_id
      AND c.boq_version_number=b.version_number AND c.design_revision_id=d.id
      AND c.design_version_number=d.version_number AND q.boq_id=b.id
      AND q.boq_version_number=b.version_number AND q.version_number=c.quotation_version_number
      AND EXISTS(SELECT 1 FROM logistics.locations w WHERE w.id=p_source_location_id AND w.tenant_id=v_tenant AND w.location_type='WAREHOUSE' AND w.status='ACTIVE')
  ) THEN
    RAISE EXCEPTION 'MANUFACTURING_APPROVED_SOURCE_CHAIN_REQUIRED' USING ERRCODE='23514';
  END IF;
  v_gate:=public.interior_workshop_payment_gate_snapshot(
    p_project_id,p_contract_id,p_bom_revision_id,p_factory_id,p_source_location_id);
  IF coalesce((v_gate->>'gateMet')::boolean,false) THEN
    RAISE EXCEPTION 'INTERIOR_PAYMENT_GATE_ALREADY_MET' USING ERRCODE='23514';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    v_tenant::text || ':interior-payment-exception:' || p_project_id::text || ':' || p_contract_id::text
      || ':' || p_bom_revision_id::text || ':' || p_factory_id::text || ':' || p_source_location_id::text,0));
  SELECT * INTO v_existing FROM public.interior_workshop_payment_exceptions e
    WHERE e.tenant_id=v_tenant AND e.project_id=p_project_id AND e.contract_id=p_contract_id
      AND e.bom_revision_id=p_bom_revision_id AND e.factory_id=p_factory_id
      AND e.source_location_id=p_source_location_id AND e.status IN ('pending','approved')
    ORDER BY e.created_at DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    RETURN jsonb_build_object('id',v_existing.id,'status',v_existing.status,'reason',v_existing.request_reason);
  END IF;
  INSERT INTO public.interior_workshop_payment_exceptions(
    tenant_id,project_id,contract_id,bom_revision_id,factory_id,source_location_id,requested_by,request_reason)
  VALUES(v_tenant,p_project_id,p_contract_id,p_bom_revision_id,p_factory_id,p_source_location_id,auth.uid(),btrim(p_reason))
  RETURNING id INTO v_id;
  INSERT INTO public.audit_logs(action,table_name,record_id,changed_by_id,tenant_id,new_data)
  VALUES('INTERIOR_WORKSHOP_PAYMENT_EXCEPTION_REQUESTED','interior_workshop_payment_exceptions',
    v_id,auth.uid(),v_tenant,jsonb_build_object('projectId',p_project_id,'contractId',p_contract_id,
      'bomRevisionId',p_bom_revision_id,'factoryId',p_factory_id,'sourceLocationId',p_source_location_id,
      'reason',btrim(p_reason)));
  RETURN jsonb_build_object('id',v_id,'status','pending','reason',btrim(p_reason));
END;
$$;
REVOKE ALL ON FUNCTION public.interior_request_workshop_payment_exception(uuid,uuid,uuid,uuid,uuid,text)
  FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.interior_request_workshop_payment_exception(uuid,uuid,uuid,uuid,uuid,text)
  TO authenticated;

CREATE FUNCTION public.interior_decide_workshop_payment_exception(
  p_exception_id uuid,p_decision text,p_decision_note text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_tenant uuid:=public.interior_actor_tenant();
  v_exception public.interior_workshop_payment_exceptions%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL OR p_decision IS NULL OR p_decision NOT IN ('approved','rejected')
    OR (p_decision='rejected' AND length(btrim(coalesce(p_decision_note,'')))<5) THEN
    RAISE EXCEPTION 'INTERIOR_PAYMENT_EXCEPTION_DECISION_INVALID' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_exception FROM public.interior_workshop_payment_exceptions e
    WHERE e.tenant_id=v_tenant AND e.id=p_exception_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'INTERIOR_PAYMENT_EXCEPTION_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  IF NOT public.interior_has_permission('interior:approval:decide',v_tenant,v_exception.project_id,NULL) THEN
    RAISE EXCEPTION 'INTERIOR_PAYMENT_EXCEPTION_DECISION_DENIED' USING ERRCODE='42501';
  END IF;
  IF v_exception.status<>'pending' THEN RAISE EXCEPTION 'INTERIOR_PAYMENT_EXCEPTION_NOT_PENDING' USING ERRCODE='23514'; END IF;
  IF auth.uid()=v_exception.requested_by AND NOT (
    p_decision='approved' AND public.interior_actor_is_scoped_owner_admin(v_tenant,v_exception.project_id)
  ) THEN RAISE EXCEPTION 'INTERIOR_APPROVAL_SEPARATION_OF_DUTIES' USING ERRCODE='42501'; END IF;
  UPDATE public.interior_workshop_payment_exceptions SET
    status=p_decision,decided_by=auth.uid(),decided_at=now(),decision_note=nullif(btrim(p_decision_note),'')
    WHERE id=p_exception_id AND tenant_id=v_tenant;
  INSERT INTO public.audit_logs(action,table_name,record_id,changed_by_id,tenant_id,new_data)
  VALUES('INTERIOR_WORKSHOP_PAYMENT_EXCEPTION_'||upper(p_decision),'interior_workshop_payment_exceptions',
    p_exception_id,auth.uid(),v_tenant,jsonb_build_object('projectId',v_exception.project_id,
      'contractId',v_exception.contract_id,'decisionNote',nullif(btrim(p_decision_note),'')));
  RETURN jsonb_build_object('id',p_exception_id,'status',p_decision,'decidedAt',now());
END;
$$;
REVOKE ALL ON FUNCTION public.interior_decide_workshop_payment_exception(uuid,text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.interior_decide_workshop_payment_exception(uuid,text,text) TO authenticated;

CREATE FUNCTION public.manufacturing_release_interior_item_with_payment_exception(
  p_project_id uuid,p_bom_revision_id uuid,p_contract_id uuid,p_factory_id uuid,
  p_source_location_id uuid,p_idempotency_key text,p_payment_exception_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_tenant uuid:=public.interior_actor_tenant();
  v_gate jsonb;
  v_exception public.interior_workshop_payment_exceptions%ROWTYPE;
  v_existing public.manufacturing_interior_releases%ROWTYPE;
  v_result jsonb;
  v_consumed_count integer;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL
    OR NOT public.interior_has_permission('interior:production_order:release',v_tenant,p_project_id,NULL)
    OR NOT public.manufacturing_factory_access_allowed(v_tenant,p_factory_id)
    OR length(coalesce(p_idempotency_key,'')) NOT BETWEEN 1 AND 160 THEN
    RAISE EXCEPTION 'MANUFACTURING_INTERIOR_RELEASE_DENIED' USING ERRCODE='42501';
  END IF;
  -- Serialize the idempotency check with the underlying release command. This
  -- prevents a retry from consuming a second exception for an already-created
  -- order that used another approved exception.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_tenant::text || ':interior-production',0));
  SELECT * INTO v_existing FROM public.manufacturing_interior_releases r
    WHERE r.tenant_id=v_tenant AND r.idempotency_key=p_idempotency_key;
  IF FOUND THEN
    IF v_existing.payload_hash IS DISTINCT FROM md5(jsonb_build_array(
      p_project_id,p_bom_revision_id,p_contract_id,p_factory_id,p_source_location_id)::text) THEN
      RAISE EXCEPTION 'MANUFACTURING_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
    END IF;
    SELECT * INTO v_exception FROM public.interior_workshop_payment_exceptions e
      WHERE e.tenant_id=v_tenant AND e.consumed_idempotency_key=p_idempotency_key
        AND e.consumed_order_id=v_existing.production_order_id
      FOR UPDATE;
    IF p_payment_exception_id IS NOT NULL
      AND (NOT FOUND OR v_exception.id IS DISTINCT FROM p_payment_exception_id) THEN
      RAISE EXCEPTION 'INTERIOR_PAYMENT_EXCEPTION_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
    END IF;
    RETURN v_existing.result;
  END IF;
  v_gate:=public.interior_workshop_payment_gate_snapshot(
    p_project_id,p_contract_id,p_bom_revision_id,p_factory_id,p_source_location_id);
  IF NOT coalesce((v_gate->>'gateMet')::boolean,false) AND p_payment_exception_id IS NULL THEN
    RAISE EXCEPTION 'INTERIOR_PAYMENT_GATE_EXCEPTION_REQUIRED' USING ERRCODE='23514';
  END IF;
  IF p_payment_exception_id IS NOT NULL THEN
    SELECT * INTO v_exception FROM public.interior_workshop_payment_exceptions e
      WHERE e.tenant_id=v_tenant AND e.id=p_payment_exception_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'INTERIOR_PAYMENT_EXCEPTION_NOT_FOUND' USING ERRCODE='P0002'; END IF;
    IF v_exception.status='consumed' AND v_exception.consumed_idempotency_key=p_idempotency_key THEN
      SELECT * INTO v_existing FROM public.manufacturing_interior_releases r
        WHERE r.tenant_id=v_tenant AND r.idempotency_key=p_idempotency_key;
      IF NOT FOUND OR v_existing.payload_hash IS DISTINCT FROM md5(jsonb_build_array(
        p_project_id,p_bom_revision_id,p_contract_id,p_factory_id,p_source_location_id)::text) THEN
        RAISE EXCEPTION 'MANUFACTURING_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
      END IF;
      RETURN v_existing.result;
    END IF;
    IF v_exception.status<>'approved' OR v_exception.project_id IS DISTINCT FROM p_project_id
      OR v_exception.contract_id IS DISTINCT FROM p_contract_id OR v_exception.bom_revision_id IS DISTINCT FROM p_bom_revision_id
      OR v_exception.factory_id IS DISTINCT FROM p_factory_id OR v_exception.source_location_id IS DISTINCT FROM p_source_location_id
      OR v_exception.consumed_at IS NOT NULL THEN
      RAISE EXCEPTION 'INTERIOR_PAYMENT_EXCEPTION_NOT_APPROVED_OR_SOURCE_MISMATCH' USING ERRCODE='23514';
    END IF;
  END IF;
  v_result:=public.manufacturing_release_interior_item_unchecked(
    p_project_id,p_bom_revision_id,p_contract_id,p_factory_id,p_source_location_id,p_idempotency_key);
  IF p_payment_exception_id IS NOT NULL THEN
    UPDATE public.interior_workshop_payment_exceptions SET status='consumed',
      consumed_by=auth.uid(),consumed_at=now(),consumed_order_id=(v_result->>'manufacturingProductionOrderId')::uuid,
      consumed_idempotency_key=p_idempotency_key
    WHERE tenant_id=v_tenant AND id=p_payment_exception_id AND status='approved';
    GET DIAGNOSTICS v_consumed_count=ROW_COUNT;
    IF v_consumed_count<>1 THEN RAISE EXCEPTION 'INTERIOR_PAYMENT_EXCEPTION_CONSUMPTION_CONFLICT' USING ERRCODE='23514'; END IF;
    INSERT INTO public.audit_logs(action,table_name,record_id,changed_by_id,tenant_id,new_data)
    VALUES('INTERIOR_WORKSHOP_PAYMENT_EXCEPTION_CONSUMED','interior_workshop_payment_exceptions',p_payment_exception_id,auth.uid(),v_tenant,
      jsonb_build_object('projectId',p_project_id,'contractId',p_contract_id,'bomRevisionId',p_bom_revision_id,
        'factoryId',p_factory_id,'sourceLocationId',p_source_location_id,'productionOrderId',v_result->>'manufacturingProductionOrderId',
        'idempotencyKey',p_idempotency_key));
  END IF;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.manufacturing_release_interior_item_with_payment_exception(uuid,uuid,uuid,uuid,uuid,text,uuid)
  FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.manufacturing_release_interior_item_with_payment_exception(uuid,uuid,uuid,uuid,uuid,text,uuid)
  TO authenticated;

-- Preserve the old app's RPC shape during the Production migration-before-deploy window,
-- but route every call through the same authoritative payment gate.
ALTER FUNCTION public.manufacturing_release_interior_item(uuid,uuid,uuid,uuid,uuid,text)
  RENAME TO manufacturing_release_interior_item_unchecked;
REVOKE ALL ON FUNCTION public.manufacturing_release_interior_item_unchecked(uuid,uuid,uuid,uuid,uuid,text)
  FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.manufacturing_release_interior_item(
  p_project_id uuid,p_bom_revision_id uuid,p_contract_id uuid,p_factory_id uuid,
  p_source_location_id uuid,p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_gate jsonb;
BEGIN
  v_gate:=public.interior_workshop_payment_gate_snapshot(
    p_project_id,p_contract_id,p_bom_revision_id,p_factory_id,p_source_location_id);
  IF NOT coalesce((v_gate->>'gateMet')::boolean,false) THEN
    RAISE EXCEPTION 'INTERIOR_PAYMENT_GATE_EXCEPTION_REQUIRED' USING ERRCODE='23514';
  END IF;
  RETURN public.manufacturing_release_interior_item_unchecked(
    p_project_id,p_bom_revision_id,p_contract_id,p_factory_id,p_source_location_id,p_idempotency_key);
END;
$$;
REVOKE ALL ON FUNCTION public.manufacturing_release_interior_item(uuid,uuid,uuid,uuid,uuid,text)
  FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.manufacturing_release_interior_item(uuid,uuid,uuid,uuid,uuid,text) TO authenticated;

COMMIT;
