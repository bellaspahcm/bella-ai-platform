BEGIN;

-- Align BOQ unit comparison with canonical logistics base_uom when the finished
-- good item uses canonical UOM codes (e.g. 'Bộ'/'Cái' <-> 'EA', 'm2' <-> 'SQM').
CREATE OR REPLACE FUNCTION public.manufacturing_resolve_interior_release(
  p_project_id UUID, p_bom_revision_id UUID, p_contract_id UUID,
  p_factory_id UUID, p_source_location_id UUID
)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_tenant UUID := public.interior_actor_tenant();
  v_source RECORD;
  v_units_match BOOLEAN := FALSE;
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
      AND b.status IN ('approved','locked_for_contract') AND b.snapshot_sealed_at IS NOT NULL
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

  IF length(btrim(COALESCE(v_source.unit, ''))) > 0
    AND length(btrim(COALESCE(v_source.base_uom, ''))) > 0 THEN
    IF replace(lower(btrim(v_source.unit)), '²', '2') = replace(lower(btrim(v_source.base_uom)), '²', '2') THEN
      v_units_match := TRUE;
    ELSIF btrim(v_source.base_uom) = upper(btrim(v_source.base_uom)) THEN
      BEGIN
        v_units_match := (logistics.interior_source_uom(v_source.unit) = upper(btrim(v_source.base_uom)));
      EXCEPTION WHEN SQLSTATE '22023' THEN
        v_units_match := FALSE;
      END;
    END IF;
  END IF;

  IF v_source.quantity <= 0 OR v_source.quantity::text IN ('NaN','Infinity','-Infinity')
    OR NOT v_units_match THEN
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

COMMIT;
