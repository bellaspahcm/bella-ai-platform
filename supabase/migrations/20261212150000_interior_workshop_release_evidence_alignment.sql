BEGIN;

-- Keep the contract lock and immutable snapshot seal in the same transaction.
-- The previous RPC only changed status, leaving signed contract BOQs without
-- the seal required by the authoritative Manufacturing source resolver.
CREATE OR REPLACE FUNCTION public.interior_lock_boq_for_contract(p_boq_id uuid)
RETURNS TABLE(status text, reason text, boq_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_tenant uuid := public.interior_actor_tenant();
  v_boq public.interior_boqs%ROWTYPE;
  v_sealed_at timestamptz;
BEGIN
  IF v_actor IS NULL OR v_tenant IS NULL THEN
    RETURN QUERY SELECT 'DENIED'::text, 'ACTIVE_ACTOR_REQUIRED'::text, NULL::uuid;
    RETURN;
  END IF;
  SELECT * INTO v_boq FROM public.interior_boqs b
  WHERE b.id = p_boq_id AND b.tenant_id = v_tenant FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'DENIED'::text, 'BOQ_NOT_FOUND'::text, NULL::uuid;
    RETURN;
  END IF;
  IF NOT public.interior_has_permission('interior:contract:create', v_tenant, v_boq.project_id, NULL)
     AND NOT public.interior_has_permission('interior:contract:update', v_tenant, v_boq.project_id, NULL) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'CONTRACT_PERMISSION_REQUIRED'::text, NULL::uuid;
    RETURN;
  END IF;
  IF v_boq.status NOT IN ('approved', 'locked_for_contract') THEN
    RETURN QUERY SELECT 'DENIED'::text, 'APPROVED_BOQ_REQUIRED'::text, NULL::uuid;
    RETURN;
  END IF;

  v_sealed_at := COALESCE(v_boq.snapshot_sealed_at, statement_timestamp());
  IF v_boq.status <> 'locked_for_contract' OR v_boq.snapshot_sealed_at IS NULL THEN
    UPDATE public.interior_boqs
    SET status = 'locked_for_contract',
        snapshot_sealed_at = v_sealed_at,
        updated_at = statement_timestamp()
    WHERE id = v_boq.id AND tenant_id = v_tenant;
    INSERT INTO public.audit_logs(
      tenant_id, table_name, record_id, action, old_data, new_data, changed_by_id, created_at
    ) VALUES (
      v_tenant, 'interior_boqs', v_boq.id, 'UPDATE', to_jsonb(v_boq),
      jsonb_build_object('id', v_boq.id, 'status', 'locked_for_contract',
        'snapshot_sealed_at', v_sealed_at), v_actor, statement_timestamp()
    );
  END IF;
  RETURN QUERY SELECT 'COMMITTED'::text, 'BOQ_LOCKED_AND_SNAPSHOT_SEALED'::text, v_boq.id;
END;
$$;
REVOKE ALL ON FUNCTION public.interior_lock_boq_for_contract(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.interior_lock_boq_for_contract(uuid) TO authenticated;

-- Existing unsealed records are repaired only through the authenticated,
-- permission-checked lock RPC; this migration does not write BOQ business rows.

-- Contract sign-off has two distinct valid evidence paths: a verified customer
-- signature upload, or the existing owner/admin-authorized internal consent
-- record. Never synthesize a signature for internal consent.
CREATE OR REPLACE FUNCTION public.manufacturing_resolve_interior_release(
  p_project_id UUID, p_bom_revision_id UUID, p_contract_id UUID,
  p_factory_id UUID, p_source_location_id UUID
)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_tenant UUID := public.interior_actor_tenant();
  v_source RECORD;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL
    OR NOT public.interior_has_permission('interior:production_order:release', v_tenant, p_project_id, NULL) THEN
    RAISE EXCEPTION 'MANUFACTURING_INTERIOR_RELEASE_DENIED' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
      SELECT 1 FROM public.org_units f
      JOIN public.user_org_unit_access a ON a.org_unit_id=f.id AND a.tenant_id=f.tenant_id AND a.user_id=auth.uid()
      WHERE f.id=p_factory_id AND f.tenant_id=v_tenant AND f.unit_type='factory' AND f.is_active
    ) OR NOT EXISTS (
      SELECT 1 FROM logistics.locations w
      WHERE w.id=p_source_location_id AND w.tenant_id=v_tenant
        AND w.location_type='WAREHOUSE' AND w.status='ACTIVE'
    ) THEN
    RAISE EXCEPTION 'MANUFACTURING_FACTORY_OR_WAREHOUSE_DENIED' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.interior_manufacturing_bom_links l
    JOIN public.manufacturing_bom_revisions bom
      ON bom.tenant_id=l.tenant_id AND bom.id=l.manufacturing_bom_revision_id AND bom.status='approved'
    JOIN public.interior_boqs b
      ON b.id=l.boq_id AND b.tenant_id=l.tenant_id AND b.project_id=l.project_id
      AND b.design_revision_id=l.design_revision_id
      AND b.status IN ('approved','locked_for_contract') AND b.snapshot_sealed_at IS NULL
    JOIN public.interior_design_revisions d
      ON d.id=l.design_revision_id AND d.tenant_id=l.tenant_id
      AND d.project_id=l.project_id AND d.status='approved'
    JOIN public.interior_contracts c
      ON c.id=p_contract_id AND c.tenant_id=l.tenant_id AND c.project_id=l.project_id
      AND c.boq_id=b.id AND c.boq_version_number=b.version_number
      AND c.design_revision_id=d.id AND c.design_version_number=d.version_number
      AND c.status IN ('signed','active')
    JOIN public.interior_quotations q
      ON q.id=c.quotation_id AND q.tenant_id=l.tenant_id AND q.project_id=l.project_id
      AND q.boq_id=b.id AND q.boq_version_number=b.version_number
      AND q.version_number=c.quotation_version_number AND q.status='accepted'
    LEFT JOIN public.interior_customer_approvals approval
      ON approval.id=c.customer_approval_id AND approval.tenant_id=l.tenant_id
      AND approval.project_id=l.project_id AND approval.subject_type='contract'
      AND approval.subject_id=c.id AND approval.subject_version_number=1
    LEFT JOIN public.interior_contract_internal_signoffs signoff
      ON signoff.tenant_id=c.tenant_id AND signoff.project_id=c.project_id
      AND signoff.contract_id=c.id AND signoff.recorded_by_actor_id IS NOT NULL
      AND char_length(btrim(signoff.confirmation_basis)) BETWEEN 1 AND 1000
    WHERE l.tenant_id=v_tenant AND l.project_id=p_project_id
      AND l.manufacturing_bom_revision_id=p_bom_revision_id AND l.factory_org_unit_id=p_factory_id
      AND bom.finished_good_item_id=l.finished_good_item_id::text
      AND (
        (approval.id IS NOT NULL AND approval.status='approved' AND approval.approved_at IS NOT NULL
          AND length(btrim(COALESCE(approval.signature_storage_path,''))) > 0
          AND approval.signature_file_size_bytes > 0
          AND approval.signature_sha256_hash ~* '^[0-9a-f]{64}$')
        OR signoff.id IS NOT NULL
      )
  ) THEN
    RAISE EXCEPTION 'MANUFACTURING_BOQ_SNAPSHOT_UNSEALED' USING ERRCODE = '23514';
  END IF;

  SELECT l.project_id, l.boq_id, l.boq_item_id, l.design_revision_id,
    l.finished_good_item_id, item.quantity, item.unit,
    logistics.interior_item_source_unit(good.id,good.tenant_id) AS base_uom,
    b.version_number AS boq_version, b.snapshot_sealed_at,
    d.version_number AS design_version, q.id AS quotation_id, q.version_number AS quotation_version,
    c.id AS contract_id,
    CASE WHEN approval.id IS NOT NULL AND approval.status='approved'
      AND approval.approved_at IS NOT NULL
      AND length(btrim(COALESCE(approval.signature_storage_path,''))) > 0
      AND approval.signature_file_size_bytes > 0
      AND approval.signature_sha256_hash ~* '^[0-9a-f]{64}$'
      THEN approval.id ELSE NULL END AS customer_approval_id,
    signoff.id AS internal_signoff_id,
    signoff.recorded_by_actor_id AS internal_signoff_recorded_by,
    signoff.recorded_at AS internal_signoff_recorded_at,
    CASE WHEN approval.id IS NOT NULL AND approval.status='approved'
      AND approval.approved_at IS NOT NULL
      AND length(btrim(COALESCE(approval.signature_storage_path,''))) > 0
      AND approval.signature_file_size_bytes > 0
      AND approval.signature_sha256_hash ~* '^[0-9a-f]{64}$'
      THEN 'customer_signature'
      WHEN signoff.id IS NOT NULL THEN 'authorized_internal_confirmation'
      ELSE NULL END AS contract_consent_evidence_type,
    c.baseline_contract_value, c.current_contract_value
  INTO v_source
  FROM public.interior_manufacturing_bom_links l
  JOIN public.manufacturing_bom_revisions bom
    ON bom.tenant_id=l.tenant_id AND bom.id=l.manufacturing_bom_revision_id AND bom.status='approved'
  JOIN public.interior_boqs b
    ON b.id=l.boq_id AND b.tenant_id=l.tenant_id AND b.project_id=l.project_id
    AND b.design_revision_id=l.design_revision_id
    AND b.status IN ('approved','locked_for_contract') AND b.snapshot_sealed_at IS NOT NULL
  JOIN public.interior_boq_items item
    ON item.id=l.boq_item_id AND item.boq_id=b.id AND item.tenant_id=l.tenant_id
  JOIN public.interior_design_revisions d
    ON d.id=l.design_revision_id AND d.tenant_id=l.tenant_id
    AND d.project_id=l.project_id AND d.status='approved'
  JOIN logistics.items good
    ON good.id=l.finished_good_item_id AND good.tenant_id=l.tenant_id AND good.status='ACTIVE'
  JOIN public.interior_contracts c
    ON c.id=p_contract_id AND c.tenant_id=l.tenant_id AND c.project_id=l.project_id
    AND c.boq_id=b.id AND c.boq_version_number=b.version_number
    AND c.design_revision_id=d.id AND c.design_version_number=d.version_number
    AND c.status IN ('signed','active')
  JOIN public.interior_quotations q
    ON q.id=c.quotation_id AND q.tenant_id=l.tenant_id AND q.project_id=l.project_id
    AND q.boq_id=b.id AND q.boq_version_number=b.version_number
    AND q.version_number=c.quotation_version_number AND q.status='accepted'
  LEFT JOIN public.interior_customer_approvals approval
    ON approval.id=c.customer_approval_id AND approval.tenant_id=l.tenant_id
    AND approval.project_id=l.project_id AND approval.subject_type='contract'
    AND approval.subject_id=c.id AND approval.subject_version_number=1
  LEFT JOIN public.interior_contract_internal_signoffs signoff
    ON signoff.tenant_id=c.tenant_id AND signoff.project_id=c.project_id
    AND signoff.contract_id=c.id
    AND signoff.recorded_by_actor_id IS NOT NULL
    AND char_length(btrim(signoff.confirmation_basis)) BETWEEN 1 AND 1000
  WHERE l.tenant_id=v_tenant AND l.project_id=p_project_id
    AND l.manufacturing_bom_revision_id=p_bom_revision_id
    AND l.factory_org_unit_id=p_factory_id
    AND bom.finished_good_item_id=l.finished_good_item_id::text
    AND (
      (approval.id IS NOT NULL AND approval.status='approved' AND approval.approved_at IS NOT NULL
        AND length(btrim(COALESCE(approval.signature_storage_path,''))) > 0
        AND approval.signature_file_size_bytes > 0
        AND approval.signature_sha256_hash ~* '^[0-9a-f]{64}$')
      OR signoff.id IS NOT NULL
    );
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MANUFACTURING_APPROVED_SOURCE_CHAIN_REQUIRED' USING ERRCODE = '23514';
  END IF;
  IF v_source.quantity <= 0 OR v_source.quantity::text IN ('NaN','Infinity','-Infinity')
    OR v_source.unit IS DISTINCT FROM v_source.base_uom THEN
    RAISE EXCEPTION 'MANUFACTURING_ITEM_QUANTITY_OR_UNIT_INVALID' USING ERRCODE = '23514';
  END IF;
  RETURN jsonb_build_object('tenantId',v_tenant,'actorUserId',auth.uid(),
    'factoryId',p_factory_id,'warehouseId',p_source_location_id,
    'bomRevisionId',p_bom_revision_id,'source',to_jsonb(v_source));
END;
$$;
REVOKE ALL ON FUNCTION public.manufacturing_resolve_interior_release(UUID,UUID,UUID,UUID,UUID)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.manufacturing_resolve_interior_release(UUID,UUID,UUID,UUID,UUID)
  TO authenticated;

-- Payment exceptions bind to the same authenticated commercial source as a
-- normal release; internal consent is valid only through its existing audit row.
CREATE OR REPLACE FUNCTION public.interior_request_workshop_payment_exception(
  p_project_id uuid,p_contract_id uuid,p_bom_revision_id uuid,p_factory_id uuid,
  p_source_location_id uuid,p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_tenant uuid:=public.interior_actor_tenant();
  v_existing public.interior_workshop_payment_exceptions%ROWTYPE;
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
    LEFT JOIN public.interior_customer_approvals a ON a.id=c.customer_approval_id AND a.tenant_id=c.tenant_id
      AND a.project_id=c.project_id AND a.subject_type='contract' AND a.subject_id=c.id
      AND a.subject_version_number=1
    LEFT JOIN public.interior_contract_internal_signoffs s ON s.tenant_id=c.tenant_id
      AND s.project_id=c.project_id AND s.contract_id=c.id
      AND s.recorded_by_actor_id IS NOT NULL
      AND char_length(btrim(s.confirmation_basis)) BETWEEN 1 AND 1000
    WHERE c.tenant_id=v_tenant AND c.project_id=p_project_id AND c.id=p_contract_id
      AND c.status IN ('signed','active') AND l.manufacturing_bom_revision_id=p_bom_revision_id
      AND l.factory_org_unit_id=p_factory_id AND b.id=c.boq_id
      AND c.boq_version_number=b.version_number AND c.design_revision_id=d.id
      AND c.design_version_number=d.version_number AND q.boq_id=b.id
      AND q.boq_version_number=b.version_number AND q.version_number=c.quotation_version_number
      AND (
        (a.id IS NOT NULL AND a.status='approved' AND a.approved_at IS NOT NULL
          AND length(btrim(COALESCE(a.signature_storage_path,'')))>0
          AND a.signature_file_size_bytes>0 AND a.signature_sha256_hash ~* '^[0-9a-f]{64}$')
        OR s.id IS NOT NULL
      )
      AND EXISTS(SELECT 1 FROM logistics.locations w WHERE w.id=p_source_location_id
        AND w.tenant_id=v_tenant AND w.location_type='WAREHOUSE' AND w.status='ACTIVE')
  ) THEN
    RAISE EXCEPTION 'MANUFACTURING_APPROVED_SOURCE_CHAIN_REQUIRED' USING ERRCODE='23514';
  END IF;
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

COMMIT;
