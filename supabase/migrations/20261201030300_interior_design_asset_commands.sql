-- Product-local persistence boundary; underlying revision/asset table access remains closed.
CREATE OR REPLACE FUNCTION public.interior_create_design_asset(
  p_project_id uuid,p_revision_id uuid,p_asset_type text,p_title text,p_file_url text,p_notes text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_tenant uuid:=public.interior_actor_tenant(); v_actor uuid:=auth.uid(); v_branch uuid;
  v_revision public.interior_design_revisions%ROWTYPE; v_asset public.interior_design_assets%ROWTYPE;
BEGIN
  IF v_actor IS NULL OR v_tenant IS NULL THEN RAISE EXCEPTION 'ACTIVE_ACTOR_REQUIRED' USING ERRCODE='42501'; END IF;
  SELECT p.branch_id INTO v_branch FROM public.interior_projects p WHERE p.id=p_project_id AND p.tenant_id=v_tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'PROJECT_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  IF NOT COALESCE(public.interior_has_permission('interior:design:create',v_tenant,p_project_id,v_branch),false) THEN
    RAISE EXCEPTION 'DESIGN_CREATE_PERMISSION_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF p_revision_id IS NULL OR p_asset_type IS NULL OR p_asset_type NOT IN ('concept_3d','cad_dwg','pdf_drawing','document')
    OR p_title IS NULL OR length(trim(p_title)) NOT BETWEEN 1 AND 300
    OR p_file_url IS NULL OR length(trim(p_file_url)) NOT BETWEEN 1 AND 4000
    OR (trim(p_file_url) !~ '^https://[^/[:space:]]+' AND trim(p_file_url) !~ '^/[^/[:space:]]')
    OR p_file_url ~ '[[:cntrl:]]' OR (p_notes IS NOT NULL AND length(p_notes)>32000) THEN
    RAISE EXCEPTION 'INVALID_ASSET_INPUT' USING ERRCODE='22023';
  END IF;
  -- Same parent-first lock order as approval and material commands. Approval waits for persistence/audit.
  SELECT r.* INTO v_revision FROM public.interior_design_revisions r
    WHERE r.id=p_revision_id AND r.project_id=p_project_id AND r.tenant_id=v_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'REVISION_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  IF v_revision.status::text IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'DESIGN_REVISION_LOCKED' USING ERRCODE='23514'; END IF;
  INSERT INTO public.interior_design_assets(tenant_id,revision_id,asset_type,title,file_url,notes)
    VALUES(v_tenant,v_revision.id,p_asset_type,trim(p_title),trim(p_file_url),p_notes) RETURNING * INTO v_asset;
  INSERT INTO public.audit_logs(tenant_id,table_name,record_id,action,old_data,new_data,changed_by_id,created_at)
    VALUES(v_tenant,'interior_design_assets',v_asset.id,'INSERT',NULL,to_jsonb(v_asset),v_actor,statement_timestamp());
  RETURN jsonb_build_object('status','COMMITTED','id',v_asset.id,'revisionId',v_revision.id,'projectId',p_project_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.interior_delete_design_asset(p_project_id uuid,p_revision_id uuid,p_asset_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_tenant uuid:=public.interior_actor_tenant(); v_actor uuid:=auth.uid(); v_branch uuid;
  v_revision public.interior_design_revisions%ROWTYPE; v_asset public.interior_design_assets%ROWTYPE;
BEGIN
  IF v_actor IS NULL OR v_tenant IS NULL THEN RAISE EXCEPTION 'ACTIVE_ACTOR_REQUIRED' USING ERRCODE='42501'; END IF;
  SELECT p.branch_id INTO v_branch FROM public.interior_projects p WHERE p.id=p_project_id AND p.tenant_id=v_tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'PROJECT_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  IF NOT COALESCE(public.interior_has_permission('interior:design:update',v_tenant,p_project_id,v_branch),false) THEN
    RAISE EXCEPTION 'DESIGN_UPDATE_PERMISSION_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF p_revision_id IS NULL OR p_asset_id IS NULL THEN RAISE EXCEPTION 'INVALID_ASSET_INPUT' USING ERRCODE='22023'; END IF;
  SELECT r.* INTO v_revision FROM public.interior_design_revisions r
    WHERE r.id=p_revision_id AND r.project_id=p_project_id AND r.tenant_id=v_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'REVISION_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  IF v_revision.status::text IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'DESIGN_REVISION_LOCKED' USING ERRCODE='23514'; END IF;
  DELETE FROM public.interior_design_assets a WHERE a.id=p_asset_id AND a.revision_id=v_revision.id AND a.tenant_id=v_tenant RETURNING * INTO v_asset;
  IF NOT FOUND THEN RAISE EXCEPTION 'ASSET_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  INSERT INTO public.audit_logs(tenant_id,table_name,record_id,action,old_data,new_data,changed_by_id,created_at)
    VALUES(v_tenant,'interior_design_assets',v_asset.id,'DELETE',to_jsonb(v_asset),NULL,v_actor,statement_timestamp());
  RETURN jsonb_build_object('status','COMMITTED','id',v_asset.id,'revisionId',v_revision.id,'projectId',p_project_id);
END;
$$;
REVOKE ALL ON FUNCTION public.interior_create_design_asset(uuid,uuid,text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.interior_delete_design_asset(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interior_create_design_asset(uuid,uuid,text,text,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.interior_delete_design_asset(uuid,uuid,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
