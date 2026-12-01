-- Product-local command/read boundary. Keep the underlying tables closed.
CREATE OR REPLACE FUNCTION public.interior_read_material_spec(
  p_project_id uuid, p_material_id uuid DEFAULT NULL, p_code text DEFAULT NULL, p_for_write boolean DEFAULT false
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_tenant uuid:=public.interior_actor_tenant();
  v_branch uuid;
  v_material public.interior_design_material_specs%ROWTYPE;
  v_status text;
  v_count integer;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL THEN RAISE EXCEPTION 'ACTIVE_ACTOR_REQUIRED' USING ERRCODE='42501'; END IF;
  SELECT p.branch_id INTO v_branch FROM public.interior_projects p WHERE p.id=p_project_id AND p.tenant_id=v_tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'PROJECT_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  IF NOT COALESCE(public.interior_has_permission(CASE WHEN p_for_write THEN 'interior:design:update' ELSE 'interior:design:read' END,v_tenant,p_project_id,v_branch),false) THEN
    RAISE EXCEPTION 'MATERIAL_PERMISSION_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF p_material_id IS NULL AND nullif(trim(p_code),'') IS NULL THEN RAISE EXCEPTION 'MATERIAL_ID_REQUIRED' USING ERRCODE='22023'; END IF;
  SELECT count(*) INTO v_count FROM public.interior_design_material_specs m JOIN public.interior_design_revisions r ON r.id=m.revision_id AND r.tenant_id=m.tenant_id
  WHERE m.tenant_id=v_tenant AND r.project_id=p_project_id
    AND ((p_material_id IS NOT NULL AND m.id=p_material_id) OR (p_material_id IS NULL AND m.code=trim(p_code)
      AND r.id=(SELECT d.id FROM public.interior_design_revisions d WHERE d.tenant_id=v_tenant AND d.project_id=p_project_id ORDER BY d.version_number DESC LIMIT 1)));
  IF v_count=0 THEN RETURN NULL; END IF;
  IF v_count<>1 THEN RAISE EXCEPTION 'AMBIGUOUS_MATERIAL_CODE' USING ERRCODE='22023'; END IF;
  SELECT m.* INTO v_material FROM public.interior_design_material_specs m JOIN public.interior_design_revisions r ON r.id=m.revision_id AND r.tenant_id=m.tenant_id
  WHERE m.tenant_id=v_tenant AND r.project_id=p_project_id
    AND ((p_material_id IS NOT NULL AND m.id=p_material_id) OR (p_material_id IS NULL AND m.code=trim(p_code)
      AND r.id=(SELECT d.id FROM public.interior_design_revisions d WHERE d.tenant_id=v_tenant AND d.project_id=p_project_id ORDER BY d.version_number DESC LIMIT 1)));
  SELECT r.status::text INTO v_status FROM public.interior_design_revisions r WHERE r.id=v_material.revision_id AND r.tenant_id=v_tenant AND r.project_id=p_project_id;
  RETURN jsonb_build_object('id',v_material.id,'revision_id',v_material.revision_id,'project_id',p_project_id,'status',v_status,
    'image_object_key',v_material.image_object_key,'brand',v_material.brand,'spec_description',v_material.spec_description);
END;
$$;

CREATE OR REPLACE FUNCTION public.interior_insert_material_specs(p_project_id uuid,p_revision_id uuid,p_items jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_tenant uuid:=public.interior_actor_tenant(); v_actor uuid:=auth.uid(); v_branch uuid;
  v_revision public.interior_design_revisions%ROWTYPE; v_item jsonb;
  v_material public.interior_design_material_specs%ROWTYPE; v_items jsonb:='[]'::jsonb; v_created record;
BEGIN
  IF v_actor IS NULL OR v_tenant IS NULL THEN RAISE EXCEPTION 'ACTIVE_ACTOR_REQUIRED' USING ERRCODE='42501'; END IF;
  -- Approval locks revision before updating project. Do not lock project first here.
  SELECT p.branch_id INTO v_branch FROM public.interior_projects p WHERE p.id=p_project_id AND p.tenant_id=v_tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'PROJECT_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  IF NOT COALESCE(public.interior_has_permission('interior:design:create',v_tenant,p_project_id,v_branch),false) THEN RAISE EXCEPTION 'MATERIAL_CREATE_REQUIRED' USING ERRCODE='42501'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items)<>'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'INVALID_MATERIAL_ITEMS' USING ERRCODE='22023'; END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(v_item)<>'object' OR length(trim(coalesce(v_item->>'name',''))) NOT BETWEEN 1 AND 300
      OR length(trim(coalesce(v_item->>'code',''))) NOT BETWEEN 1 AND 100
      OR (v_item ? 'approved_for_use' AND jsonb_typeof(v_item->'approved_for_use')<>'boolean') THEN
      RAISE EXCEPTION 'INVALID_MATERIAL_ITEMS' USING ERRCODE='22023';
    END IF;
  END LOOP;
  SELECT r.* INTO v_revision FROM public.interior_design_revisions r WHERE r.tenant_id=v_tenant AND r.project_id=p_project_id
    AND (p_revision_id IS NULL OR r.id=p_revision_id) ORDER BY r.version_number DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN
    IF p_revision_id IS NOT NULL THEN RAISE EXCEPTION 'REVISION_NOT_FOUND' USING ERRCODE='P0002'; END IF;
    SELECT * INTO v_created FROM public.interior_create_design_revision(p_project_id,'Hồ sơ vật tư R1.0',1);
    IF v_created.status IS DISTINCT FROM 'COMMITTED' THEN RAISE EXCEPTION 'REVISION_CREATE_FAILED' USING ERRCODE='23514'; END IF;
    SELECT r.* INTO v_revision FROM public.interior_design_revisions r WHERE r.id=v_created.revision_id AND r.tenant_id=v_tenant AND r.project_id=p_project_id FOR UPDATE;
  END IF;
  IF v_revision.status::text IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'MATERIAL_REVISION_LOCKED' USING ERRCODE='23514'; END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    INSERT INTO public.interior_design_material_specs(tenant_id,revision_id,item_category,brand,code,name,color_tone,spec_description,approved_for_use)
    VALUES(v_tenant,v_revision.id,coalesce(v_item->>'item_category',''),coalesce(v_item->>'brand',''),trim(v_item->>'code'),trim(v_item->>'name'),
      nullif(v_item->>'color_tone',''),coalesce(v_item->>'spec_description',''),coalesce((v_item->>'approved_for_use')::boolean,false)) RETURNING * INTO v_material;
    INSERT INTO public.audit_logs(tenant_id,table_name,record_id,action,old_data,new_data,changed_by_id,created_at)
    VALUES(v_tenant,'interior_design_material_specs',v_material.id,'INSERT',NULL,to_jsonb(v_material),v_actor,statement_timestamp());
    v_items:=v_items||jsonb_build_array(jsonb_build_object('id',v_material.id,'code',v_material.code));
  END LOOP;
  RETURN jsonb_build_object('revisionId',v_revision.id,'items',v_items,'count',jsonb_array_length(v_items));
END;
$$;

CREATE OR REPLACE FUNCTION public.interior_confirm_material_sample(p_project_id uuid,p_material_id uuid,p_expected_description text,p_description text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_tenant uuid:=public.interior_actor_tenant(); v_row jsonb; v_status text;
  v_before public.interior_design_material_specs%ROWTYPE; v_after public.interior_design_material_specs%ROWTYPE;
BEGIN
  v_row:=public.interior_read_material_spec(p_project_id,p_material_id,NULL,true);
  IF v_row IS NULL THEN RAISE EXCEPTION 'MATERIAL_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  SELECT r.status::text INTO v_status FROM public.interior_design_revisions r WHERE r.id=(v_row->>'revision_id')::uuid AND r.tenant_id=v_tenant AND r.project_id=p_project_id FOR UPDATE;
  IF v_status IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'MATERIAL_REVISION_LOCKED' USING ERRCODE='23514'; END IF;
  IF p_description IS NULL OR length(p_description)>32000 THEN RAISE EXCEPTION 'INVALID_DESCRIPTION' USING ERRCODE='22023'; END IF;
  SELECT m.* INTO v_before FROM public.interior_design_material_specs m WHERE m.id=p_material_id AND m.tenant_id=v_tenant AND m.revision_id=(v_row->>'revision_id')::uuid FOR UPDATE;
  IF NOT FOUND OR v_before.spec_description IS DISTINCT FROM p_expected_description THEN RETURN jsonb_build_object('status','CONFLICT'); END IF;
  UPDATE public.interior_design_material_specs SET approved_for_use=true,spec_description=p_description WHERE id=v_before.id AND tenant_id=v_tenant RETURNING * INTO v_after;
  INSERT INTO public.audit_logs(tenant_id,table_name,record_id,action,old_data,new_data,changed_by_id,created_at)
  VALUES(v_tenant,'interior_design_material_specs',v_after.id,'UPDATE',to_jsonb(v_before),to_jsonb(v_after),auth.uid(),statement_timestamp());
  RETURN jsonb_build_object('status','COMMITTED','id',v_after.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.interior_set_material_image(p_project_id uuid,p_material_id uuid,p_expected_key text,p_new_key text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_tenant uuid:=public.interior_actor_tenant(); v_row jsonb; v_status text;
  v_before public.interior_design_material_specs%ROWTYPE; v_after public.interior_design_material_specs%ROWTYPE;
BEGIN
  v_row:=public.interior_read_material_spec(p_project_id,p_material_id,NULL,true);
  IF v_row IS NULL THEN RAISE EXCEPTION 'MATERIAL_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  SELECT r.status::text INTO v_status FROM public.interior_design_revisions r WHERE r.id=(v_row->>'revision_id')::uuid AND r.tenant_id=v_tenant AND r.project_id=p_project_id FOR UPDATE;
  IF v_status IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'MATERIAL_IMAGE_REVISION_LOCKED' USING ERRCODE='23514'; END IF;
  IF p_new_key IS NULL OR p_new_key !~ ('^interior/material-images/'||v_tenant||'/'||p_project_id||'/'||p_material_id||'/[0-9a-f-]{36}\.webp$') THEN RAISE EXCEPTION 'MATERIAL_IMAGE_SCOPE_INVALID' USING ERRCODE='23514'; END IF;
  SELECT m.* INTO v_before FROM public.interior_design_material_specs m WHERE m.id=p_material_id AND m.tenant_id=v_tenant AND m.revision_id=(v_row->>'revision_id')::uuid FOR UPDATE;
  IF NOT FOUND OR v_before.image_object_key IS DISTINCT FROM p_expected_key THEN RETURN jsonb_build_object('status','CONFLICT'); END IF;
  UPDATE public.interior_design_material_specs SET image_object_key=p_new_key WHERE id=v_before.id AND tenant_id=v_tenant RETURNING * INTO v_after;
  INSERT INTO public.audit_logs(tenant_id,table_name,record_id,action,old_data,new_data,changed_by_id,created_at)
  VALUES(v_tenant,'interior_design_material_specs',v_after.id,'UPDATE',to_jsonb(v_before),to_jsonb(v_after),auth.uid(),statement_timestamp());
  RETURN jsonb_build_object('status','COMMITTED','id',v_after.id);
END;
$$;

REVOKE ALL ON FUNCTION public.interior_read_material_spec(uuid,uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.interior_insert_material_specs(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.interior_confirm_material_sample(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.interior_set_material_image(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interior_read_material_spec(uuid,uuid,text,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.interior_insert_material_specs(uuid,uuid,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.interior_confirm_material_sample(uuid,uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.interior_set_material_image(uuid,uuid,text,text) TO authenticated;

-- Include private linkage in the existing authorized revision snapshot.
CREATE OR REPLACE FUNCTION public.interior_list_design_revisions(p_project_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_tenant uuid:=public.interior_actor_tenant(); v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL OR p_project_id IS NULL THEN RAISE EXCEPTION 'AuthorizationViolation: active Interior tenant and project are required'; END IF;
  IF NOT COALESCE(public.interior_has_permission('interior:design:read',v_tenant,p_project_id,NULL),false) THEN RAISE EXCEPTION 'AuthorizationViolation: scoped design read is required'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',r.id,'tenantId',r.tenant_id,'projectId',r.project_id,'versionNumber',r.version_number,
    'title',r.title,'status',r.status,'changeSummary',r.change_summary,'submittedBy',r.submitted_by,
    'submittedAt',r.submitted_at,'approvedBy',r.approved_by,'approvedAt',r.approved_at,
    'clientSignoffName',r.client_signoff_name,'clientSignoffDate',r.client_signoff_date,
    'isActiveRevision',r.id=p.active_approved_revision_id,
    'assets',coalesce((SELECT jsonb_agg(jsonb_build_object('id',a.id,'tenantId',a.tenant_id,'revisionId',a.revision_id,'type',a.asset_type,
      'title',a.title,'fileUrl',a.file_url,'roomZoneId',a.room_zone_id,'notes',a.notes,'createdAt',a.created_at) ORDER BY a.created_at,a.id)
      FROM public.interior_design_assets a WHERE a.tenant_id=v_tenant AND a.revision_id=r.id),'[]'::jsonb),
    'materialSpecs',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'tenantId',m.tenant_id,'revisionId',m.revision_id,'itemCategory',m.item_category,
      'brand',m.brand,'code',m.code,'name',m.name,'colorTone',m.color_tone,'specDescription',m.spec_description,'approvedForUse',m.approved_for_use,
      'createdAt',m.created_at,'imageObjectKey',m.image_object_key) ORDER BY m.created_at,m.id)
      FROM public.interior_design_material_specs m WHERE m.tenant_id=v_tenant AND m.revision_id=r.id),'[]'::jsonb)
  ) ORDER BY r.version_number),'[]'::jsonb) INTO v_result FROM public.interior_design_revisions r
  JOIN public.interior_projects p ON p.id=r.project_id AND p.tenant_id=r.tenant_id WHERE r.tenant_id=v_tenant AND r.project_id=p_project_id;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.interior_list_design_revisions(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interior_list_design_revisions(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
