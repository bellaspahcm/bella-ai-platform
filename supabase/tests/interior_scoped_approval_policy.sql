-- Run against the explicitly authorized Interior database. Every fixture and
-- temporary role/grant change below is rolled back; no business decision stays.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $verify$
DECLARE
  v_actor uuid; v_other uuid; v_tenant uuid; v_template public.interior_projects%ROWTYPE;
  v_project uuid:=gen_random_uuid(); v_work uuid:=gen_random_uuid();
  v_revision uuid; v_boq uuid; v_test_boq uuid; v_boq_item uuid; v_test_boq_item uuid; v_approval uuid; v_campaign uuid:=gen_random_uuid();
  v_session uuid; v_qc uuid; v_bom uuid; v_item uuid:=gen_random_uuid();
  v_component uuid:=gen_random_uuid(); v_factory uuid:=gen_random_uuid();
  v_role text; v_number int:=0; v_result record; v_json jsonb; v_denied boolean;
  v_role_count int; v_grant_count int;
BEGIN
  SELECT p.* INTO v_template FROM public.interior_projects p
  JOIN public.tenants t ON t.id=p.tenant_id AND t.product_key='bella_interior' AND t.status='active'
  WHERE EXISTS (SELECT 1 FROM public.interior_user_roles ur
    JOIN public.users u ON u.id=ur.user_id AND u.tenant_id=ur.tenant_id AND lower(u.status)='active' AND lower(u.role) IN ('admin','super_admin')
    WHERE ur.tenant_id=p.tenant_id AND ur.role_key='OWNER' AND ur.status='ACTIVE')
  ORDER BY p.created_at,p.id LIMIT 1;
  ASSERT v_template.id IS NOT NULL, 'Interior fixture prerequisites unavailable';
  v_tenant:=v_template.tenant_id;
  SELECT ur.user_id INTO v_actor FROM public.interior_user_roles ur
  JOIN public.users u ON u.id=ur.user_id AND u.tenant_id=ur.tenant_id AND lower(u.status)='active' AND lower(u.role) IN ('admin','super_admin')
  WHERE ur.tenant_id=v_tenant AND ur.role_key='OWNER' AND ur.status='ACTIVE'
  ORDER BY ur.user_id LIMIT 1;
  SELECT ur.user_id INTO v_other FROM public.interior_user_roles ur JOIN public.users u ON u.id=ur.user_id AND u.tenant_id=ur.tenant_id AND lower(u.status)='active' WHERE ur.tenant_id=v_tenant AND ur.user_id<>v_actor AND ur.status='ACTIVE' ORDER BY ur.user_id LIMIT 1;
  ASSERT v_other IS NOT NULL, 'Independent submitter fixture unavailable';
  SELECT count(*) INTO v_role_count FROM public.interior_user_roles WHERE user_id=v_actor AND tenant_id=v_tenant;
  SELECT count(*) INTO v_grant_count FROM public.interior_user_permission_grants WHERE user_id=v_actor AND tenant_id=v_tenant;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_actor,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',v_actor::text,true);
  ASSERT public.interior_actor_tenant()=v_tenant, 'Actor profile must resolve through canonical authority';
  ASSERT has_function_privilege('authenticated','public.interior_actor_is_scoped_owner_admin(uuid,uuid)','EXECUTE'), 'Authenticated needs the scoped role check';
  ASSERT NOT has_function_privilege('anon','public.interior_actor_is_scoped_owner_admin(uuid,uuid)','EXECUTE'), 'Anonymous role must not inspect scoped role checks';
  ASSERT has_function_privilege('service_role','public.interior_update_qc_item(uuid,text,text)','EXECUTE'), 'QC service role grant must be preserved';

  INSERT INTO public.interior_projects SELECT (jsonb_populate_record(NULL::public.interior_projects,
    to_jsonb(v_template)||jsonb_build_object('id',v_project,'code','VERIFY-APPROVAL-'||v_project,
      'name','Rollback-only approval verification','active_approved_revision_id',NULL))).*;
  INSERT INTO public.interior_work_items(id,tenant_id,project_id,work_item_code,title,work_type,created_by_id)
  VALUES(v_work,v_tenant,v_project,'VERIFY','Rollback-only verification','turnkey',v_actor);
  INSERT INTO public.interior_acceptance_campaigns(id,tenant_id,project_id,campaign_code,campaign_name,created_by_user_id)
  VALUES(v_campaign,v_tenant,v_project,'VERIFY','Rollback-only verification',v_actor);
  INSERT INTO public.org_units(id,tenant_id,unit_type,name) VALUES(v_factory,v_tenant,'factory','Rollback-only factory');
  INSERT INTO logistics.items(id,tenant_id,sku_code,name,category) VALUES
    (v_item,v_tenant,'VERIFY-FG-'||v_item,'Rollback-only finished good','finished_good'),
    (v_component,v_tenant,'VERIFY-RM-'||v_component,'Rollback-only component','raw_material');

  FOREACH v_role IN ARRAY ARRAY['OWNER','ADMIN','PM'] LOOP
    DELETE FROM public.interior_user_roles WHERE user_id=v_actor AND tenant_id=v_tenant;
    DELETE FROM public.interior_user_permission_grants WHERE user_id=v_actor AND tenant_id=v_tenant;
    INSERT INTO public.interior_user_roles(tenant_id,user_id,role_key,scope_type,granted_by)
    VALUES(v_tenant,v_actor,v_role,'TENANT',v_actor);
    -- PM receives explicit scoped approval authority to prove that separation
    -- is still enforced even when ordinary approval permission is present.
    IF v_role='PM' THEN
      INSERT INTO public.interior_user_permission_grants(tenant_id,user_id,permission_id,scope_type,scope_id,granted_by)
      SELECT v_tenant,v_actor,x,'PROJECT',v_project,v_actor FROM unnest(ARRAY[
        'interior:design:approve','interior:design:update','interior:qc:approve',
        'interior:bom:approve','interior:bom:create','interior:approval:decide'
      ]) x;
    END IF;
    ASSERT public.interior_actor_is_scoped_owner_admin(v_tenant,v_project)=(v_role<>'PM'), 'Scoped elevated-role lookup mismatch';
    ASSERT NOT public.interior_actor_is_scoped_owner_admin(gen_random_uuid(),v_project), 'Cross-tenant elevation';
    ASSERT NOT public.interior_actor_is_scoped_owner_admin(v_tenant,gen_random_uuid()), 'Unknown-project elevation';

    v_number:=v_number+1; v_revision:=gen_random_uuid();
    INSERT INTO public.interior_design_revisions(id,tenant_id,project_id,version_number,title,status,submitted_by,submitted_by_user_id)
    VALUES(v_revision,v_tenant,v_project,v_number,'Rollback-only revision','draft','Verification actor',v_actor);
    INSERT INTO public.interior_design_assets(tenant_id,revision_id,asset_type,title,file_url)
    VALUES(v_tenant,v_revision,'technical_2d','Rollback-only drawing','https://fixture.invalid/verification.dwg');
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT * INTO v_result FROM public.interior_approve_design_revision(v_revision,NULL);
    EXECUTE 'RESET ROLE';
    IF v_role='PM' THEN
      ASSERT v_result.status='DENIED' AND v_result.reason='DESIGNER_CANNOT_APPROVE_OWN_REVISION', 'PM self-design approval must be denied';
      ASSERT (SELECT status='draft' FROM public.interior_design_revisions WHERE id=v_revision), 'Denied design changed persisted state';
      UPDATE public.interior_design_revisions SET submitted_by_user_id=v_other WHERE id=v_revision;
      EXECUTE 'SET LOCAL ROLE authenticated';
      SELECT * INTO v_result FROM public.interior_approve_design_revision(v_revision,NULL);
      EXECUTE 'RESET ROLE';
    END IF;
    ASSERT v_result.status='COMMITTED', 'Permitted design approval must persist';
    ASSERT (SELECT status='approved' AND approved_by_user_id=v_actor FROM public.interior_design_revisions WHERE id=v_revision), 'Design approver identity missing';
    ASSERT (SELECT active_approved_revision_id=v_revision FROM public.interior_projects WHERE id=v_project), 'Approved revision pointer not persisted';
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT * INTO v_result FROM public.interior_delete_empty_design_revision(v_project,v_revision);
    EXECUTE 'RESET ROLE';
    ASSERT v_result.reason='REVISION_NOT_DRAFT', 'Approved revision must not be deleted';

    v_boq:=gen_random_uuid(); v_boq_item:=gen_random_uuid();
    IF v_role='PM' THEN
      PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_other,'role','authenticated')::text,true);
      PERFORM set_config('request.jwt.claim.sub',v_other::text,true);
    END IF;
    INSERT INTO public.interior_boqs(id,tenant_id,project_id,design_revision_id,boq_number,prepared_by,prepared_by_user_id)
    VALUES(v_boq,v_tenant,v_project,v_revision,'VERIFY-'||v_boq,'Verification actor',v_actor);
    INSERT INTO public.interior_boq_items(id,tenant_id,boq_id,room_zone_name,item_code,item_name,category,unit)
    VALUES(v_boq_item,v_tenant,v_boq,'Verification','VERIFY','Rollback-only item','furniture','EA');
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_actor,'role','authenticated')::text,true);
    PERFORM set_config('request.jwt.claim.sub',v_actor::text,true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT * INTO v_result FROM public.interior_approve_boq(v_boq);
    EXECUTE 'RESET ROLE';
    ASSERT v_result.status='COMMITTED', 'BOQ approval by a different maker must persist';
    IF v_role='PM' THEN
      v_test_boq:=gen_random_uuid(); v_test_boq_item:=gen_random_uuid();
      INSERT INTO public.interior_boqs(id,tenant_id,project_id,design_revision_id,boq_number,prepared_by,prepared_by_user_id)
      VALUES(v_test_boq,v_tenant,v_project,v_revision,'VERIFY-SELF-'||v_test_boq,'Verification actor',v_actor);
      INSERT INTO public.interior_boq_items(id,tenant_id,boq_id,room_zone_name,item_code,item_name,category,unit)
      VALUES(v_test_boq_item,v_tenant,v_test_boq,'Verification','VERIFY-SELF','Rollback-only item','furniture','EA');
      EXECUTE 'SET LOCAL ROLE authenticated';
      SELECT * INTO v_result FROM public.interior_approve_boq(v_test_boq);
      EXECUTE 'RESET ROLE';
      ASSERT v_result.status='DENIED', 'PM self-BOQ approval must be denied';
      ASSERT (SELECT status='draft' FROM public.interior_boqs WHERE id=v_test_boq), 'Denied BOQ changed persisted state';
    END IF;

    v_bom:=gen_random_uuid();
    INSERT INTO public.interior_manufacturing_bom_links(tenant_id,project_id,boq_id,boq_item_id,
      design_revision_id,finished_good_item_id,factory_org_unit_id,manufacturing_bom_revision_id,created_by)
    VALUES(v_tenant,v_project,v_boq,v_boq_item,v_revision,v_item,v_factory,v_bom,v_actor);
    INSERT INTO public.manufacturing_bom_revisions(id,tenant_id,finished_good_item_id,revision_code,created_by)
    VALUES(v_bom,v_tenant,v_item::text,'VERIFY-'||v_bom,v_actor);
    INSERT INTO public.manufacturing_bom_components(tenant_id,bom_revision_id,component_item_id,quantity_per_unit,uom)
    VALUES(v_tenant,v_bom,v_component::text,1,'EA');
    v_denied:=false;
    BEGIN
      EXECUTE 'SET LOCAL ROLE authenticated';
      v_json:=public.manufacturing_approve_interior_bom_revision(v_project,v_bom,'VERIFY-'||v_bom);
      EXECUTE 'RESET ROLE';
    EXCEPTION WHEN insufficient_privilege THEN
      v_denied:=true;
    END;
    EXECUTE 'RESET ROLE';
    ASSERT v_denied=(v_role='PM'), 'BOM self-approval policy mismatch';
    ASSERT (SELECT status=CASE WHEN v_role='PM' THEN 'draft' ELSE 'approved' END
      FROM public.manufacturing_bom_revisions WHERE id=v_bom), 'BOM persisted state mismatch';

    v_approval:=gen_random_uuid();
    INSERT INTO public.interior_internal_approvals(id,tenant_id,work_item_id,subject_type,subject_id,approval_stage,submitted_by_id)
    VALUES(v_approval,v_tenant,v_work,'design_revision',v_revision,'design_review',v_actor);
    v_denied:=false;
    BEGIN
      EXECUTE 'SET LOCAL ROLE authenticated';
      PERFORM public.rpc_decide_interior_approval(v_tenant,v_approval,'approved',NULL);
      EXECUTE 'RESET ROLE';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM NOT LIKE 'SeparationOfDutiesViolation:%' THEN RAISE; END IF;
      v_denied:=true;
    END;
    EXECUTE 'RESET ROLE';
    ASSERT v_denied=(v_role='PM'), 'Generic approval separation mismatch';
    IF v_role='PM' THEN
      UPDATE public.interior_internal_approvals SET submitted_by_id=v_other WHERE id=v_approval;
      EXECUTE 'SET LOCAL ROLE authenticated';
      PERFORM public.rpc_decide_interior_approval(v_tenant,v_approval,'approved',NULL);
      EXECUTE 'RESET ROLE';
    END IF;
    ASSERT (SELECT status='approved' AND decided_by_id=v_actor FROM public.interior_internal_approvals WHERE id=v_approval), 'Internal approval not persisted';

    v_qc:=gen_random_uuid();
    INSERT INTO public.interior_qc_punch_list_items(id,tenant_id,project_id,room_zone_name,item_name,defect_category,
      description,assigned_fixer,deadline,status,reported_by_user_id)
    VALUES(v_qc,v_tenant,v_project,'Verification','Rollback-only defect','other','Verification','Verification',current_date,'rectified',v_actor);
    v_denied:=false;
    BEGIN
      EXECUTE 'SET LOCAL ROLE authenticated';
      SELECT to_jsonb(r) INTO v_json FROM public.interior_update_qc_item(v_qc,'verified','Verification') r;
      EXECUTE 'RESET ROLE';
    EXCEPTION WHEN insufficient_privilege THEN v_denied:=true;
    END;
    EXECUTE 'RESET ROLE';
    ASSERT v_denied=(v_role='PM'), 'QC self-approval policy mismatch';
    ASSERT (SELECT status=CASE WHEN v_role='PM' THEN 'rectified' ELSE 'verified' END
      FROM public.interior_qc_punch_list_items WHERE id=v_qc), 'QC persisted state mismatch';

    v_session:=gen_random_uuid();
    INSERT INTO public.interior_acceptance_sessions(id,tenant_id,campaign_id,project_id,session_code,session_type,
      inspection_scope,inspection_date,recorder_actor_id,customer_representative)
    VALUES(v_session,v_tenant,v_campaign,v_project,'VERIFY-'||v_session,'ROOM_BY_ROOM','Verification',current_date,v_actor,'Verification');
    v_denied:=false;
    BEGIN
      EXECUTE 'SET LOCAL ROLE authenticated';
      v_json:=public.interior_decide_acceptance_session(v_session,'APPROVED',NULL,NULL);
      EXECUTE 'RESET ROLE';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM<>'ACCEPTANCE_CREATOR_CANNOT_SELF_APPROVE' THEN RAISE; END IF;
      v_denied:=true;
    END;
    EXECUTE 'RESET ROLE';
    ASSERT v_denied=(v_role='PM'), 'Acceptance self-approval policy mismatch';
    ASSERT (SELECT approval_status=CASE WHEN v_role='PM' THEN 'PENDING' ELSE 'APPROVED' END
      FROM public.interior_acceptance_sessions WHERE id=v_session), 'Acceptance persisted state mismatch';
  END LOOP;

  -- Restore an elevated fixture role for draft deletion and drawing gates.
  DELETE FROM public.interior_user_roles WHERE user_id=v_actor AND tenant_id=v_tenant;
  INSERT INTO public.interior_user_roles(tenant_id,user_id,role_key,scope_type,granted_by)
  VALUES(v_tenant,v_actor,'ADMIN','TENANT',v_actor);
  v_revision:=gen_random_uuid(); v_number:=v_number+1;
  INSERT INTO public.interior_design_revisions(id,tenant_id,project_id,version_number,title,status,submitted_by,submitted_by_user_id)
  VALUES(v_revision,v_tenant,v_project,v_number,'Rollback-only empty draft','draft','Verification',v_actor);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT * INTO v_result FROM public.interior_approve_design_revision(v_revision,NULL);
  EXECUTE 'RESET ROLE';
  ASSERT v_result.reason='TECHNICAL_DRAWING_REQUIRED', 'Missing drawing must still block Admin approval';
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT * INTO v_result FROM public.interior_delete_empty_design_revision(v_project,v_revision);
  EXECUTE 'RESET ROLE';
  ASSERT v_result.status='COMMITTED' AND NOT EXISTS(SELECT 1 FROM public.interior_design_revisions WHERE id=v_revision), 'Empty draft deletion failed';

  v_denied:=false;
  BEGIN
    INSERT INTO public.interior_internal_approvals(tenant_id,work_item_id,subject_type,subject_id,approval_stage,submitted_by_id)
    VALUES(v_tenant,v_work,'design_revision',v_revision,'design_review',v_actor);
  EXCEPTION WHEN foreign_key_violation THEN v_denied:=true;
  END;
  ASSERT v_denied, 'Deleted revision must not accept new approval subjects';

  v_revision:=gen_random_uuid(); v_number:=v_number+1;
  INSERT INTO public.interior_design_revisions(id,tenant_id,project_id,version_number,title,status,submitted_by,submitted_by_user_id)
  VALUES(v_revision,v_tenant,v_project,v_number,'Rollback-only linked draft','draft','Verification',v_actor);
  INSERT INTO public.interior_design_assets(tenant_id,revision_id,asset_type,title,file_url)
  VALUES(v_tenant,v_revision,'technical_2d','Verification','https://fixture.invalid/verification.dwg');
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT * INTO v_result FROM public.interior_delete_empty_design_revision(v_project,v_revision);
  EXECUTE 'RESET ROLE';
  ASSERT v_result.reason='REVISION_HAS_CONTENT_OR_LINKS', 'Linked draft must be retained';

  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT * INTO v_result FROM public.interior_delete_empty_design_revision(v_template.id,v_revision);
  EXECUTE 'RESET ROLE';
  ASSERT v_result.status='DENIED' AND v_result.reason='REVISION_NOT_FOUND', 'Cross-project deletion must be denied';
  ASSERT EXISTS(SELECT 1 FROM public.interior_design_revisions WHERE id=v_revision), 'Denied delete changed revision';
END;
$verify$;
ROLLBACK;
SELECT 'PASS: Owner/Admin/PM approval matrix, persistence, drawing gate, deletion and orphan guard; all fixture changes rolled back' AS result;
