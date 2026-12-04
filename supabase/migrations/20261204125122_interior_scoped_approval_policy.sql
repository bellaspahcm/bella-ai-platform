-- Owner-approved Interior policy: Owner/Admin may self-approve internal work.
-- Other roles retain their existing scoped permissions and separation of duties.
-- Customer signature and acceptance flows are separate and remain unchanged.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

INSERT INTO public.interior_role_permissions(role_key,permission_id)
SELECT role_key,permission_id FROM (VALUES ('OWNER'),('ADMIN')) roles(role_key)
CROSS JOIN (VALUES
 ('interior:design:approve'),('interior:boq:approve'),('interior:bom:approve'),
 ('interior:acceptance:approve'),('interior:qc:approve'),('interior:handover:approve'),
 ('interior:contract:approve'),('interior:payment:approve'),('interior:executive:approve'),
 ('interior:approval:read'),('interior:approval:submit'),('interior:approval:decide')
) permissions(permission_id)
ON CONFLICT DO NOTHING;

-- Internal helper: elevated role must be active and cover this exact project.
CREATE OR REPLACE FUNCTION public.interior_actor_is_scoped_owner_admin(p_tenant_id uuid,p_project_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT COALESCE(EXISTS (
   SELECT 1 FROM public.interior_user_roles ur
   JOIN public.interior_projects p ON p.id=p_project_id AND p.tenant_id=p_tenant_id
   WHERE ur.tenant_id=p_tenant_id AND ur.user_id=auth.uid() AND ur.status='ACTIVE'
     AND ur.role_key IN ('OWNER','ADMIN') AND public.interior_actor_tenant()=p_tenant_id
     AND CASE ur.scope_type
       WHEN 'TENANT' THEN true
       WHEN 'BRANCH' THEN p.branch_id IS NOT NULL AND ur.scope_id=p.branch_id
       WHEN 'PROJECT' THEN ur.scope_id=p.id
       WHEN 'SELF' THEN EXISTS (SELECT 1 FROM public.interior_user_project_assignments a
         WHERE a.tenant_id=p_tenant_id AND a.user_id=auth.uid() AND a.project_id=p.id AND a.status='ACTIVE')
       ELSE false END
 ),false)
$$;
REVOKE ALL ON FUNCTION public.interior_actor_is_scoped_owner_admin(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Enforce the same actor and approval authority at the table boundary.
CREATE OR REPLACE FUNCTION public.interior_guard_design_approval_actor()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.status='approved' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'approved') THEN
    IF TG_OP='INSERT' OR auth.uid() IS NULL
       OR public.interior_actor_tenant() IS DISTINCT FROM NEW.tenant_id
       OR NEW.approved_by_user_id IS DISTINCT FROM auth.uid()
       OR NOT public.interior_has_permission('interior:design:approve',NEW.tenant_id,NEW.project_id,NULL)
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.project_id IS DISTINCT FROM OLD.project_id
       OR NEW.submitted_by_user_id IS DISTINCT FROM OLD.submitted_by_user_id
       OR ((OLD.submitted_by_user_id IS NULL OR OLD.submitted_by_user_id=auth.uid())
           AND NOT public.interior_actor_is_scoped_owner_admin(NEW.tenant_id,NEW.project_id)) THEN
      RAISE EXCEPTION 'INTERIOR_DESIGN_APPROVAL_DENIED' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.interior_guard_design_approval_actor() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER interior_guard_design_approval_actor BEFORE INSERT OR UPDATE OF status
ON public.interior_design_revisions FOR EACH ROW EXECUTE FUNCTION public.interior_guard_design_approval_actor();

CREATE OR REPLACE FUNCTION public.interior_approve_design_revision(
  p_revision_id uuid,p_approval_notes text DEFAULT NULL
)
RETURNS TABLE(status text,reason text,revision_id uuid,approved_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_actor uuid:=auth.uid();
  v_tenant uuid:=public.interior_actor_tenant();
  v_revision public.interior_design_revisions%ROWTYPE;
  v_project public.interior_projects%ROWTYPE;
  v_drawing_asset_id uuid;
  v_approved_at timestamptz:=statement_timestamp();
BEGIN
  IF v_actor IS NULL OR v_tenant IS NULL THEN
    RETURN QUERY SELECT 'DENIED'::text,'ACTIVE_ACTOR_REQUIRED'::text,NULL::uuid,NULL::timestamptz; RETURN;
  END IF;
  IF p_revision_id IS NULL OR (p_approval_notes IS NOT NULL AND length(trim(p_approval_notes))>2000) THEN
    RETURN QUERY SELECT 'DENIED'::text,'INVALID_APPROVAL_INPUT'::text,NULL::uuid,NULL::timestamptz; RETURN;
  END IF;
  SELECT * INTO v_revision FROM public.interior_design_revisions r
  WHERE r.id=p_revision_id AND r.tenant_id=v_tenant FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'DENIED'::text,'REVISION_NOT_FOUND'::text,NULL::uuid,NULL::timestamptz; RETURN;
  END IF;
  IF NOT public.interior_has_permission('interior:design:approve',v_tenant,v_revision.project_id,NULL) THEN
    RETURN QUERY SELECT 'DENIED'::text,'DESIGN_APPROVAL_PERMISSION_REQUIRED'::text,NULL::uuid,NULL::timestamptz; RETURN;
  END IF;
  IF v_revision.status='approved' THEN
    RETURN QUERY SELECT 'DENIED'::text,'REVISION_ALREADY_APPROVED'::text,v_revision.id,NULL::timestamptz; RETURN;
  END IF;
  IF v_revision.status NOT IN ('draft','in_review','client_review') THEN
    RETURN QUERY SELECT 'DENIED'::text,'REVISION_STATE_NOT_APPROVABLE'::text,v_revision.id,NULL::timestamptz; RETURN;
  END IF;
  IF (v_revision.submitted_by_user_id IS NULL OR v_revision.submitted_by_user_id=v_actor)
     AND NOT public.interior_actor_is_scoped_owner_admin(v_tenant,v_revision.project_id) THEN
    RETURN QUERY SELECT 'DENIED'::text,'DESIGNER_CANNOT_APPROVE_OWN_REVISION'::text,v_revision.id,NULL::timestamptz; RETURN;
  END IF;

  SELECT a.id INTO v_drawing_asset_id
  FROM public.interior_design_assets a
  WHERE a.tenant_id=v_tenant AND a.revision_id=v_revision.id
    AND nullif(trim(a.file_url),'') IS NOT NULL
    AND (
      lower(trim(a.asset_type))=ANY(ARRAY[
        'technical_2d','cad_dwg','pdf_drawing','technical_drawing','2d_cad','technical','cad','dwg','dxf'
      ]::text[])
      OR lower(substring(
        split_part(split_part(trim(a.file_url),'?',1),'#',1)
        FROM '[.]([a-z0-9]{1,10})$'
      ))=ANY(ARRAY['dwg','dxf']::text[])
    )
  ORDER BY a.created_at,a.id
  LIMIT 1
  FOR SHARE OF a;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'DENIED'::text,'TECHNICAL_DRAWING_REQUIRED'::text,v_revision.id,NULL::timestamptz; RETURN;
  END IF;

  SELECT * INTO v_project FROM public.interior_projects p
  WHERE p.id=v_revision.project_id AND p.tenant_id=v_tenant FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'DENIED'::text,'PROJECT_NOT_FOUND'::text,v_revision.id,NULL::timestamptz; RETURN;
  END IF;

  UPDATE public.interior_design_revisions SET
    status='approved',
    approved_by=v_actor::text,
    approved_at=v_approved_at,
    approved_by_user_id=v_actor,
    change_summary=coalesce(nullif(trim(p_approval_notes),''),v_revision.change_summary,'Approved for production')
  WHERE id=v_revision.id AND tenant_id=v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Interior design revision approval update failed';
  END IF;
  UPDATE public.interior_projects SET
    active_approved_revision_id=v_revision.id,
    updated_at=v_approved_at
  WHERE id=v_project.id AND tenant_id=v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Interior active revision pointer update failed';
  END IF;

  INSERT INTO public.audit_logs(tenant_id,table_name,record_id,action,old_data,new_data,changed_by_id,created_at)
  VALUES(v_tenant,'interior_design_revisions',v_revision.id,'UPDATE',to_jsonb(v_revision),
    jsonb_build_object('id',v_revision.id,'status','approved','approved_by',v_actor::text,
      'approved_by_user_id',v_actor,'approved_at',v_approved_at,
      'change_summary',coalesce(nullif(trim(p_approval_notes),''),v_revision.change_summary,'Approved for production')),
    v_actor,v_approved_at);
  INSERT INTO public.audit_logs(tenant_id,table_name,record_id,action,old_data,new_data,changed_by_id,created_at)
  VALUES(v_tenant,'interior_projects',v_project.id,'UPDATE',to_jsonb(v_project),
    jsonb_build_object('id',v_project.id,'active_approved_revision_id',v_revision.id,'updated_at',v_approved_at),
    v_actor,v_approved_at);
  RETURN QUERY SELECT 'COMMITTED'::text,'DESIGN_REVISION_APPROVED'::text,v_revision.id,v_approved_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.interior_approve_boq(p_boq_id uuid)
RETURNS TABLE(status text, reason text, boq_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_tenant uuid := public.interior_actor_tenant();
  v_boq public.interior_boqs%ROWTYPE;
BEGIN
  IF v_actor IS NULL OR v_tenant IS NULL THEN
    RETURN QUERY SELECT 'DENIED'::text, 'ACTIVE_ACTOR_REQUIRED'::text, NULL::uuid;
    RETURN;
  END IF;

  SELECT * INTO v_boq
  FROM public.interior_boqs b
  WHERE b.id = p_boq_id AND b.tenant_id = v_tenant
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'DENIED'::text, 'BOQ_NOT_FOUND'::text, NULL::uuid;
    RETURN;
  END IF;
  IF NOT public.interior_has_permission('interior:boq:approve', v_tenant, v_boq.project_id, NULL) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'BOQ_APPROVAL_PERMISSION_REQUIRED'::text, NULL::uuid;
    RETURN;
  END IF;
  IF v_boq.status NOT IN ('draft', 'under_review', 'review') OR v_boq.prepared_by_user_id IS NULL
     OR (v_boq.prepared_by_user_id = v_actor
       AND NOT public.interior_actor_is_scoped_owner_admin(v_tenant,v_boq.project_id)) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'BOQ_CREATOR_CANNOT_APPROVE_OR_STATE_NOT_APPROVABLE'::text, NULL::uuid;
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.interior_design_revisions r
    WHERE r.id = v_boq.design_revision_id
      AND r.project_id = v_boq.project_id
      AND r.tenant_id = v_tenant
      AND r.status = 'approved'
  ) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'APPROVED_DESIGN_REVISION_REQUIRED'::text, NULL::uuid;
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.interior_design_assets a
    WHERE a.tenant_id = v_tenant
      AND a.revision_id = v_boq.design_revision_id
      AND lower(a.asset_type) IN (
        'technical_2d', 'cad_dwg', 'pdf_drawing', 'technical_drawing',
        '2d_cad', 'technical', 'cad', 'dwg', 'dxf'
      )
      AND NULLIF(btrim(a.file_url), '') IS NOT NULL
  ) THEN
    RETURN QUERY SELECT 'DENIED'::text, 'APPROVED_TECHNICAL_DRAWING_REQUIRED'::text, NULL::uuid;
    RETURN;
  END IF;

  UPDATE public.interior_boqs
  SET status = 'approved', approved_by_user_id = v_actor, updated_at = statement_timestamp()
  WHERE id = v_boq.id AND tenant_id = v_tenant;
  INSERT INTO public.audit_logs(tenant_id, table_name, record_id, action, old_data, new_data, changed_by_id, created_at)
  VALUES (
    v_tenant, 'interior_boqs', v_boq.id, 'UPDATE', to_jsonb(v_boq),
    jsonb_build_object('id', v_boq.id, 'status', 'approved', 'approved_by_user_id', v_actor),
    v_actor, statement_timestamp()
  );
  RETURN QUERY SELECT 'COMMITTED'::text, 'BOQ_APPROVED'::text, v_boq.id;
END;
$$;

REVOKE ALL ON FUNCTION public.interior_approve_boq(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.interior_approve_boq(uuid) TO authenticated;

-- Preserve the installed BOQ guard, including deployment-specific behavior.
-- Refuse unexpected definitions rather than overwriting an unreviewed guard.
DO $migration$
DECLARE
  v_definition text := pg_get_functiondef('public.interior_guard_boq_approval()'::regprocedure);
  v_old text := 'OLD.prepared_by_user_id=auth.uid()';
  v_new text := '(OLD.prepared_by_user_id=auth.uid() AND NOT public.interior_actor_is_scoped_owner_admin(NEW.tenant_id,NEW.project_id))';
BEGIN
  IF position(v_old IN v_definition)=0
     OR length(v_definition)-length(replace(v_definition,v_old,''))<>length(v_old)
     OR position('interior_actor_is_scoped_owner_admin' IN v_definition)>0 THEN
    RAISE EXCEPTION 'Unexpected BOQ guard definition; refusing to modify';
  END IF;
  EXECUTE replace(v_definition,v_old,v_new);
END;
$migration$;

GRANT EXECUTE ON FUNCTION public.interior_actor_is_scoped_owner_admin(uuid,uuid) TO authenticated;

-- Preserve the installed QC function and its ACL; only correct its audit action.
-- Some deployed schema lineages already use the valid UPDATE action while
-- retaining APPROVE in business_action; accept only those known-safe forms.
DO $migration$
DECLARE
  v_definition text := pg_get_functiondef('public.interior_update_qc_item(uuid,text,text)'::regprocedure);
  v_old_action text := $old$v_action:=CASE WHEN p_status='verified' THEN 'APPROVE' ELSE 'UPDATE' END;$old$;
  v_new_action text := $new$v_action:='UPDATE';$new$;
  v_old_payload text := $old$to_jsonb(v_item),v_actor,statement_timestamp());$old$;
  v_new_payload text := $new$to_jsonb(v_item) || jsonb_build_object('business_action',CASE WHEN p_status='verified' THEN 'APPROVE' ELSE 'UPDATE' END),v_actor,statement_timestamp());$new$;
  v_already_safe boolean :=
    position('v_old_item public.interior_qc_punch_list_items%ROWTYPE;' IN v_definition)>0
    AND position('jsonb_build_object(''business_action''' IN v_definition)>0
    AND position('''APPROVE''' IN v_definition)>0
    AND position('''UPDATE''' IN v_definition)>0
    AND (
      (position($safe$v_action:='UPDATE';$safe$ IN v_definition)>0
        AND position($safe$VALUES(v_tenant,'interior_qc_punch_list_items',v_item.id,v_action,to_jsonb(v_old_item),$safe$ IN v_definition)>0)
      OR position($safe$VALUES(v_tenant,'interior_qc_punch_list_items',v_item.id,'UPDATE',to_jsonb(v_old_item),$safe$ IN v_definition)>0
    );
BEGIN
  IF NOT v_already_safe THEN
    IF position(v_old_action IN v_definition)=0
       OR position(v_old_payload IN v_definition)=0
       OR position('jsonb_build_object(''business_action''' IN v_definition)>0 THEN
      RAISE EXCEPTION 'Unexpected QC update definition; refusing to modify';
    END IF;
    v_definition:=replace(v_definition,v_old_action,v_new_action);
    v_definition:=replace(v_definition,v_old_payload,v_new_payload);
    EXECUTE v_definition;
  END IF;
END;
$migration$;

-- Verification of a punch-list item is an internal QC approval.
CREATE OR REPLACE FUNCTION public.interior_guard_qc_verification_actor()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.status='verified' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'verified') THEN
    IF TG_OP='INSERT' OR auth.uid() IS NULL OR public.interior_actor_tenant() IS DISTINCT FROM NEW.tenant_id
       OR NEW.reported_by_user_id IS DISTINCT FROM OLD.reported_by_user_id
       OR NOT public.interior_has_permission('interior:qc:approve',NEW.tenant_id,NEW.project_id,NULL)
       OR ((OLD.reported_by_user_id IS NULL OR OLD.reported_by_user_id=auth.uid())
           AND NOT public.interior_actor_is_scoped_owner_admin(NEW.tenant_id,NEW.project_id)) THEN
      RAISE EXCEPTION 'INTERIOR_QC_APPROVAL_DENIED' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.interior_guard_qc_verification_actor() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER interior_guard_qc_verification_actor BEFORE INSERT OR UPDATE OF status
ON public.interior_qc_punch_list_items FOR EACH ROW EXECUTE FUNCTION public.interior_guard_qc_verification_actor();

-- Delete only empty drafts. Existing assets and references must be handled
-- explicitly; no child record or stored file is removed by this command.
CREATE OR REPLACE FUNCTION public.interior_delete_empty_design_revision(p_project_id uuid,p_revision_id uuid)
RETURNS TABLE(status text,reason text,revision_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_actor uuid:=auth.uid();
  v_tenant uuid:=public.interior_actor_tenant();
  v_revision public.interior_design_revisions%ROWTYPE;
BEGIN
  IF v_actor IS NULL OR v_tenant IS NULL THEN
    RETURN QUERY SELECT 'DENIED'::text,'ACTIVE_ACTOR_REQUIRED'::text,NULL::uuid; RETURN;
  END IF;
  IF p_project_id IS NULL OR p_revision_id IS NULL THEN
    RETURN QUERY SELECT 'DENIED'::text,'INVALID_REVISION_INPUT'::text,NULL::uuid; RETURN;
  END IF;
  IF NOT public.interior_has_permission('interior:design:update',v_tenant,p_project_id,NULL) THEN
    RETURN QUERY SELECT 'DENIED'::text,'DESIGN_UPDATE_PERMISSION_REQUIRED'::text,NULL::uuid; RETURN;
  END IF;
  SELECT r.* INTO v_revision FROM public.interior_design_revisions r
  WHERE r.id=p_revision_id AND r.project_id=p_project_id AND r.tenant_id=v_tenant FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'DENIED'::text,'REVISION_NOT_FOUND'::text,NULL::uuid; RETURN;
  END IF;
  IF v_revision.status<>'draft' THEN
    RETURN QUERY SELECT 'DENIED'::text,'REVISION_NOT_DRAFT'::text,v_revision.id; RETURN;
  END IF;
  -- The subject guard takes a key-share lock on the revision before creating
  -- an approval; the row lock above serializes deletion with that operation.
  IF EXISTS (SELECT 1 FROM public.interior_projects p WHERE p.tenant_id=v_tenant AND p.id=p_project_id AND p.active_approved_revision_id=v_revision.id)
     OR EXISTS (SELECT 1 FROM public.interior_design_assets a WHERE a.tenant_id=v_tenant AND a.revision_id=v_revision.id)
     OR EXISTS (SELECT 1 FROM public.interior_design_material_specs m WHERE m.tenant_id=v_tenant AND m.revision_id=v_revision.id)
     OR EXISTS (SELECT 1 FROM public.interior_internal_approvals a WHERE a.tenant_id=v_tenant AND a.subject_type='design_revision' AND a.subject_id=v_revision.id) THEN
    RETURN QUERY SELECT 'DENIED'::text,'REVISION_HAS_CONTENT_OR_LINKS'::text,v_revision.id; RETURN;
  END IF;
  BEGIN
    DELETE FROM public.interior_design_revisions r WHERE r.id=v_revision.id AND r.tenant_id=v_tenant;
  EXCEPTION WHEN foreign_key_violation THEN
    RETURN QUERY SELECT 'DENIED'::text,'REVISION_HAS_CONTENT_OR_LINKS'::text,v_revision.id; RETURN;
  END;
  INSERT INTO public.audit_logs(tenant_id,table_name,record_id,action,old_data,new_data,changed_by_id,created_at)
  VALUES(v_tenant,'interior_design_revisions',v_revision.id,'DELETE',to_jsonb(v_revision),NULL,v_actor,statement_timestamp());
  RETURN QUERY SELECT 'COMMITTED'::text,'REVISION_DELETED'::text,v_revision.id;
END;
$$;
REVOKE ALL ON FUNCTION public.interior_delete_empty_design_revision(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interior_delete_empty_design_revision(uuid,uuid) TO authenticated;
-- Keep the same acceptance approval rule at the persistence boundary.
CREATE OR REPLACE FUNCTION public.interior_guard_acceptance_approval_actor()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.approval_status='APPROVED' AND (TG_OP='INSERT' OR OLD.approval_status IS DISTINCT FROM 'APPROVED') THEN
    IF TG_OP='INSERT' OR auth.uid() IS NULL
       OR public.interior_actor_tenant() IS DISTINCT FROM NEW.tenant_id
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.project_id IS DISTINCT FROM OLD.project_id
       OR NEW.recorder_actor_id IS DISTINCT FROM OLD.recorder_actor_id
       OR NEW.approved_by_actor_id IS DISTINCT FROM auth.uid()
       OR NOT public.interior_has_permission('interior:acceptance:approve',NEW.tenant_id,NEW.project_id,NULL)
       OR (OLD.recorder_actor_id=auth.uid()
         AND NOT public.interior_actor_is_scoped_owner_admin(NEW.tenant_id,NEW.project_id)) THEN
      RAISE EXCEPTION 'INTERIOR_ACCEPTANCE_APPROVAL_DENIED' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.interior_guard_acceptance_approval_actor() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER interior_guard_acceptance_approval_actor BEFORE INSERT OR UPDATE OF approval_status
ON public.interior_acceptance_sessions FOR EACH ROW EXECUTE FUNCTION public.interior_guard_acceptance_approval_actor();

CREATE OR REPLACE FUNCTION public.interior_decide_acceptance_session(
  p_session_id uuid,p_decision text,p_approval_notes text DEFAULT NULL,p_rejection_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_tenant uuid; v_actor uuid:=auth.uid(); v_session public.interior_acceptance_sessions%ROWTYPE;
BEGIN
  IF v_actor IS NULL OR COALESCE(auth.jwt()->>'role','')<>'authenticated' THEN RAISE EXCEPTION 'UNAUTHENTICATED'; END IF;
  v_tenant:=public.interior_actor_tenant();
  IF v_tenant IS NULL THEN RAISE EXCEPTION 'INTERIOR_TENANT_REQUIRED'; END IF;
  SELECT * INTO v_session FROM public.interior_acceptance_sessions
    WHERE id=p_session_id AND tenant_id=v_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACCEPTANCE_SESSION_NOT_FOUND'; END IF;
  IF NOT COALESCE(public.interior_has_permission('interior:acceptance:approve',v_tenant,v_session.project_id,NULL),false) THEN
    RAISE EXCEPTION 'INTERIOR_PERMISSION_DENIED: interior:acceptance:approve';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('APPROVED','REJECTED') THEN RAISE EXCEPTION 'INVALID_ACCEPTANCE_DECISION'; END IF;
  IF v_session.approval_status<>'PENDING' THEN RAISE EXCEPTION 'ACCEPTANCE_SESSION_ALREADY_DECIDED'; END IF;
  IF p_decision='APPROVED' AND v_session.recorder_actor_id=v_actor
     AND NOT public.interior_actor_is_scoped_owner_admin(v_tenant,v_session.project_id) THEN
    RAISE EXCEPTION 'ACCEPTANCE_CREATOR_CANNOT_SELF_APPROVE';
  END IF;
  IF p_decision='REJECTED' AND NULLIF(btrim(p_rejection_reason),'') IS NULL THEN
    RAISE EXCEPTION 'REJECTION_REASON_REQUIRED';
  END IF;
  IF p_decision='APPROVED'
     AND v_session.session_type='FINAL_HANDOVER'
     AND v_session.inspection_result='ACCEPTED_WITHOUT_ISSUES'
     AND NOT EXISTS (
       SELECT 1 FROM public.interior_acceptance_evidence_objects e
       WHERE e.tenant_id=v_tenant AND e.session_id=v_session.id
         AND e.note_id IS NULL
         AND e.evidence_category IN ('OVERALL','DETAIL','COMPLETED_PRODUCT')
     ) THEN
    RAISE EXCEPTION 'INTERIOR_ACCEPTANCE_CLEAN_EVIDENCE_REQUIRED';
  END IF;
  UPDATE public.interior_acceptance_sessions SET
    approval_status=p_decision,approved_by_actor_id=v_actor,approved_at=statement_timestamp(),
    approval_notes=NULLIF(btrim(p_approval_notes),''),
    rejection_reason=CASE WHEN p_decision='REJECTED' THEN NULLIF(btrim(p_rejection_reason),'') ELSE NULL END,
    updated_at=statement_timestamp()
  WHERE id=v_session.id AND tenant_id=v_tenant RETURNING * INTO v_session;
  INSERT INTO public.interior_acceptance_approval_audit(tenant_id,session_id,actor_id,prior_status,decision,
    approval_notes,rejection_reason)
  VALUES(v_tenant,v_session.id,v_actor,'PENDING',p_decision,v_session.approval_notes,v_session.rejection_reason);
  RETURN to_jsonb(v_session);
END;
$$;
REVOKE ALL ON FUNCTION public.interior_decide_acceptance_session(uuid,text,text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.interior_decide_acceptance_session(uuid,text,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.interior_guard_manufacturing_bom_revision()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_tenant_is_interior BOOLEAN;
  v_project_id UUID;
  v_finished_good_item_id UUID;
BEGIN
  SELECT t.product_key = 'bella_interior'
    INTO v_tenant_is_interior
  FROM public.tenants t WHERE t.id = NEW.tenant_id;
  IF NOT COALESCE(v_tenant_is_interior, false) THEN
    RETURN NEW;
  END IF;

  SELECT link.project_id, link.finished_good_item_id INTO v_project_id, v_finished_good_item_id
  FROM public.interior_manufacturing_bom_links link
  WHERE link.tenant_id = NEW.tenant_id
    AND link.manufacturing_bom_revision_id = NEW.id;
  IF v_project_id IS NULL THEN
    RAISE EXCEPTION 'INTERIOR_BOM_SOURCE_LINK_REQUIRED' USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft'
       OR NEW.created_by IS DISTINCT FROM auth.uid()
       OR NEW.finished_good_item_id IS DISTINCT FROM v_finished_good_item_id::TEXT THEN
      RAISE EXCEPTION 'INTERIOR_BOM_DRAFT_SOURCE_MISMATCH' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.status IN ('approved', 'archived') THEN
      RAISE EXCEPTION 'MANUFACTURING_BOM_REVISION_IMMUTABLE' USING ERRCODE = '55000';
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.finished_good_item_id IS DISTINCT FROM OLD.finished_good_item_id
       OR NEW.revision_code IS DISTINCT FROM OLD.revision_code
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'INTERIOR_BOM_DRAFT_IDENTITY_IMMUTABLE' USING ERRCODE = '55000';
    END IF;
    IF NEW.status = 'approved' THEN
      IF OLD.status <> 'draft'
         OR (OLD.created_by = auth.uid() AND NOT public.interior_actor_is_scoped_owner_admin(NEW.tenant_id,v_project_id))
         OR NOT public.interior_has_permission('interior:bom:approve', NEW.tenant_id, v_project_id, NULL)
         OR NOT EXISTS (
           SELECT 1 FROM public.manufacturing_bom_components c
           WHERE c.tenant_id = NEW.tenant_id AND c.bom_revision_id = NEW.id
         ) THEN
        RAISE EXCEPTION 'INTERIOR_BOM_APPROVAL_DENIED_OR_EMPTY' USING ERRCODE = '42501';
      END IF;
      NEW.approved_by := auth.uid();
      NEW.approved_at := statement_timestamp();
    ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'INTERIOR_BOM_STATE_TRANSITION_INVALID' USING ERRCODE = '55000';
    ELSIF NEW.approved_by IS DISTINCT FROM OLD.approved_by
       OR NEW.approved_at IS DISTINCT FROM OLD.approved_at THEN
      RAISE EXCEPTION 'INTERIOR_BOM_APPROVAL_IDENTITY_IMMUTABLE' USING ERRCODE = '55000';
    END IF;
    NEW.updated_at := statement_timestamp();
  END IF;

  RETURN NEW;
END;
$$;

-- Generic approval subjects have no foreign key. Validate new design subjects
-- and lock the referenced revision so deletion cannot orphan an approval.
CREATE OR REPLACE FUNCTION public.interior_guard_design_approval_subject()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.subject_type='design_revision' THEN
    PERFORM 1 FROM public.interior_design_revisions r
    JOIN public.interior_work_items w ON w.id=NEW.work_item_id
      AND w.tenant_id=NEW.tenant_id AND w.project_id=r.project_id
    WHERE r.id=NEW.subject_id AND r.tenant_id=NEW.tenant_id
    FOR KEY SHARE OF r;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'INTERIOR_APPROVAL_DESIGN_SUBJECT_INVALID' USING ERRCODE='23503';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.interior_guard_design_approval_subject() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER interior_guard_design_approval_subject
BEFORE INSERT OR UPDATE OF tenant_id,work_item_id,subject_type,subject_id
ON public.interior_internal_approvals FOR EACH ROW
EXECUTE FUNCTION public.interior_guard_design_approval_subject();

-- Apply the actor rule to direct writes as well as the command.
ALTER TABLE public.interior_internal_approvals DROP CONSTRAINT chk_iia_sod;
CREATE OR REPLACE FUNCTION public.interior_enforce_approval_separation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_project_id uuid;
BEGIN
 IF NEW.status='approved' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'approved')
    AND (auth.uid() IS NULL OR NEW.decided_by_id IS DISTINCT FROM auth.uid()) THEN
   RAISE EXCEPTION 'Approval actor mismatch' USING ERRCODE='42501';
 END IF;
 IF NEW.decided_by_id IS NOT NULL AND NEW.decided_by_id=NEW.submitted_by_id THEN
   SELECT w.project_id INTO v_project_id FROM public.interior_work_items w
   WHERE w.id=NEW.work_item_id AND w.tenant_id=NEW.tenant_id;
   IF NEW.status<>'approved' OR NEW.decided_by_id IS DISTINCT FROM auth.uid()
      OR v_project_id IS NULL OR NOT public.interior_actor_is_scoped_owner_admin(NEW.tenant_id,v_project_id) THEN
     RAISE EXCEPTION 'SeparationOfDutiesViolation' USING ERRCODE='42501';
   END IF;
 END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.interior_enforce_approval_separation() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER interior_enforce_approval_separation BEFORE INSERT OR UPDATE OF status,decided_by_id,submitted_by_id,work_item_id,tenant_id
ON public.interior_internal_approvals FOR EACH ROW EXECUTE FUNCTION public.interior_enforce_approval_separation();

CREATE OR REPLACE FUNCTION public.rpc_decide_interior_approval(
  p_tenant_id     uuid,
  p_approval_id   uuid,
  p_decision      text,  -- 'approved' | 'rejected' | 'revision_required'
  p_decision_note text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_tenant_id uuid;
  v_approval        record;
  v_project_id      uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'AuthorizationViolation: authenticated actor required';
  END IF;

  v_actor_tenant_id := public.interior_actor_tenant();
  IF v_actor_tenant_id IS NULL OR v_actor_tenant_id IS DISTINCT FROM p_tenant_id THEN
    RAISE EXCEPTION 'TenantIsolationViolation';
  END IF;

  IF p_decision NOT IN ('approved', 'rejected', 'revision_required') THEN
    RAISE EXCEPTION 'ValidationError: decision must be approved | rejected | revision_required';
  END IF;

  SELECT * INTO v_approval
  FROM public.interior_internal_approvals
  WHERE id = p_approval_id AND tenant_id = v_actor_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NotFound: approval % not found', p_approval_id;
  END IF;

  SELECT w.project_id INTO v_project_id FROM public.interior_work_items w
  WHERE w.id=v_approval.work_item_id AND w.tenant_id=v_actor_tenant_id;
  IF v_project_id IS NULL OR NOT public.interior_has_permission(
    'interior:approval:decide',p_tenant_id,v_project_id,NULL
  ) THEN
    RAISE EXCEPTION 'AuthorizationViolation: scoped interior:approval:decide required';
  END IF;

  IF v_approval.status <> 'pending' THEN
    RAISE EXCEPTION 'BusinessRuleViolation: approval is not in pending state (current: %)', v_approval.status;
  END IF;

  IF v_approval.is_superseded THEN
    RAISE EXCEPTION 'BusinessRuleViolation: approval has been superseded';
  END IF;

  -- Scoped Owner/Admin may self-approve; all other actors need another approver.
  IF auth.uid() = v_approval.submitted_by_id AND NOT (
    p_decision = 'approved' AND EXISTS (
      SELECT 1 FROM public.interior_work_items w
      WHERE w.id=v_approval.work_item_id AND w.tenant_id=v_actor_tenant_id
        AND public.interior_actor_is_scoped_owner_admin(v_actor_tenant_id,w.project_id)
    )
  ) THEN
    RAISE EXCEPTION 'SeparationOfDutiesViolation: decider cannot be the same as submitter (D14)';
  END IF;

  UPDATE public.interior_internal_approvals
  SET
    status        = p_decision,
    decided_by_id = auth.uid(),
    decided_at    = timezone('utc', now()),
    decision_note = COALESCE(p_decision_note, decision_note)
  WHERE id = p_approval_id;
END;
$$;

COMMIT;
