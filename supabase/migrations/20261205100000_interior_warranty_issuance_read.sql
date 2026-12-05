-- Expose issuance state to the existing tenant and project scoped warranty reader.
-- The function keeps the same signature, authorization and grants.
CREATE OR REPLACE FUNCTION public.interior_list_warranty_certificates(p_project_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_tenant uuid:=public.interior_actor_tenant(); v_result jsonb;
BEGIN
  IF v_tenant IS NULL THEN RAISE EXCEPTION 'AuthorizationViolation: active Interior tenant is required'; END IF;
  IF p_project_id IS NOT NULL AND NOT public.interior_has_permission('interior:warranty:read',v_tenant,p_project_id,NULL) THEN
    RAISE EXCEPTION 'AuthorizationViolation: scoped warranty read is required';
  END IF;
  IF p_project_id IS NULL AND NOT public.interior_has_permission('interior:warranty:read',v_tenant,NULL,NULL) THEN
    RAISE EXCEPTION 'AuthorizationViolation: tenant warranty read is required';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'id',w.id,'tenantId',w.tenant_id,'projectId',w.project_id,'contractId',w.contract_id,
    'certificateNumber',w.certificate_number,
    'customerName',CASE WHEN public.interior_has_permission('interior:customer:read',v_tenant,w.project_id,NULL) THEN w.customer_name END,
    'siteAddress',CASE WHEN public.interior_has_permission('interior:customer:read',v_tenant,w.project_id,NULL) THEN w.site_address END,
    'effectiveDate',w.effective_date,'expirationDate',w.expiration_date,
    'woodworkWarrantyMonths',w.woodwork_warranty_months,'hardwareWarrantyMonths',w.hardware_warranty_months,
    'stoneWarrantyMonths',w.stone_warranty_months,'termsSummary',w.terms_summary,
    'warrantyTermsStatus',w.warranty_terms_status,'issuedAt',w.issued_at
  )) ORDER BY w.effective_date DESC,w.id),'[]'::jsonb)
  INTO v_result FROM public.interior_warranty_certificates w
  WHERE w.tenant_id=v_tenant AND (p_project_id IS NULL OR w.project_id=p_project_id)
    AND public.interior_has_permission('interior:warranty:read',v_tenant,w.project_id,NULL);
  RETURN v_result;
END;
$$;
