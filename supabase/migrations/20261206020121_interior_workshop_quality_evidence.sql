BEGIN;
-- Reuse immutable Interior acceptance uploads; a typed reference must point to
-- actual stored bytes in this project. No new evidence store or client grant.
CREATE FUNCTION public.interior_manufacturing_quality_evidence(p_tenant UUID,p_order UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.interior_manufacturing_runtime_order_allowed(p_tenant,p_order)
 OR NOT public.interior_has_permission('interior:qc:approve',p_tenant,NULLIF(current_setting('app.interior_project_id',true),'')::UUID,NULL) THEN
   RETURN '[]'::JSONB;
 END IF;
 RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object('id',e.id,'fileName',e.file_name,'sessionCode',s.session_code,'sha256',e.sha256_hash) ORDER BY e.uploaded_at DESC),'[]'::JSONB)
 FROM public.interior_acceptance_evidence_objects e
 JOIN public.interior_acceptance_sessions s ON s.id=e.session_id AND s.tenant_id=e.tenant_id
 JOIN storage.objects o ON o.bucket_id=e.bucket_id AND o.name=e.storage_path
 WHERE e.tenant_id=p_tenant AND s.project_id=NULLIF(current_setting('app.interior_project_id',true),'')::UUID
 AND e.evidence_category IN('OVERALL','DETAIL','COMPLETED_PRODUCT','REMEDIATION_PROOF')
 AND e.bucket_id='interior-site-evidence' AND e.file_size_bytes>0
 AND e.sha256_hash ~ '^[a-f0-9]{64}$'
 AND starts_with(e.storage_path,p_tenant::TEXT||'/'||s.project_id::TEXT||'/acceptance/'||s.id::TEXT||'/')
 AND (o.metadata->>'size')::BIGINT=e.file_size_bytes
 AND o.metadata->>'mimetype'=e.mime_type);
END $$;
REVOKE ALL ON FUNCTION public.interior_manufacturing_quality_evidence(UUID,UUID) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interior_manufacturing_quality_evidence(UUID,UUID) TO bella_interior_manufacturing_runtime;
COMMIT;
