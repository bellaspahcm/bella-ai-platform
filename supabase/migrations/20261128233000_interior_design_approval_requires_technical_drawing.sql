-- Require one real technical drawing asset on the exact revision before approval.
-- Existing approved revisions are not rewritten by this forward-only rule.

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
  IF v_revision.submitted_by_user_id IS NOT NULL AND v_revision.submitted_by_user_id=v_actor THEN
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

-- Defense in depth: block every persisted transition to approved, including
-- direct table writes that do not use the canonical approval RPC.
CREATE OR REPLACE FUNCTION public.interior_require_technical_drawing_for_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=''
AS $$
DECLARE
  v_drawing_asset_id uuid;
BEGIN
  IF NEW.status IS DISTINCT FROM 'approved' THEN
    RETURN NEW;
  END IF;
  IF TG_OP='UPDATE' AND OLD.status='approved' THEN
    RETURN NEW;
  END IF;

  SELECT a.id INTO v_drawing_asset_id
  FROM public.interior_design_assets a
  WHERE a.tenant_id=NEW.tenant_id AND a.revision_id=NEW.id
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
    RAISE EXCEPTION USING
      ERRCODE='23514',
      CONSTRAINT='interior_design_revision_technical_drawing_required',
      MESSAGE='TECHNICAL_DRAWING_REQUIRED';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.interior_require_technical_drawing_for_approval() FROM PUBLIC,anon,authenticated,service_role;

DROP TRIGGER IF EXISTS interior_design_revision_requires_technical_drawing
  ON public.interior_design_revisions;
CREATE TRIGGER interior_design_revision_requires_technical_drawing
BEFORE INSERT OR UPDATE OF status ON public.interior_design_revisions
FOR EACH ROW
EXECUTE FUNCTION public.interior_require_technical_drawing_for_approval();

REVOKE ALL ON FUNCTION public.interior_approve_design_revision(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interior_approve_design_revision(uuid,text) TO authenticated;

NOTIFY pgrst, 'reload schema';
