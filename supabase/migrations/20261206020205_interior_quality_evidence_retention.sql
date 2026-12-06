BEGIN;
-- Preserve the existing deletion policy and add the new Manufacturing reference
-- to its preflight count, so deletion is denied before stored bytes are removed.
CREATE OR REPLACE FUNCTION public.interior_evidence_reference_count(p_tenant UUID,p_path TEXT)
RETURNS BIGINT LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT (SELECT count(*) FROM public.interior_acceptance_evidence_objects e WHERE e.bucket_id='interior-site-evidence' AND e.storage_path=p_path)
 + (SELECT count(*) FROM public.interior_site_diaries d WHERE p_path=ANY(d.photo_urls))
 + (SELECT count(*) FROM public.manufacturing_quality_dispositions q
    JOIN public.interior_acceptance_evidence_objects e ON e.tenant_id=q.tenant_id
      AND q.evidence_reference='interior-evidence:'||e.id::TEXT||':sha256:'||e.sha256_hash
    WHERE e.storage_path=p_path AND e.bucket_id='interior-site-evidence');
$$;
COMMIT;
