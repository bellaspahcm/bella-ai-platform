-- Interior-only identity guard for approved manufacturing BOMs and releases.
BEGIN;

CREATE OR REPLACE FUNCTION public.interior_bom_finished_good_matches_source(
  p_tenant_id UUID,
  p_boq_id UUID,
  p_boq_item_id UUID,
  p_finished_good_item_id UUID
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.interior_boq_items boq_item
    JOIN public.interior_boqs boq
      ON boq.id = boq_item.boq_id
     AND boq.tenant_id = boq_item.tenant_id
    JOIN logistics.items finished_good
      ON finished_good.id = p_finished_good_item_id
     AND finished_good.tenant_id = p_tenant_id
    WHERE boq_item.tenant_id = p_tenant_id
      AND boq_item.boq_id = p_boq_id
      AND boq_item.id = p_boq_item_id
      AND boq.project_id IS NOT NULL
      AND finished_good.status = 'ACTIVE'
      AND finished_good.type IN ('GOODS', 'KIT', 'BUNDLE')
      AND lower(btrim(finished_good.category)) = 'finished_good'
      AND (
        finished_good.id = boq_item.id
        OR btrim(regexp_replace(
          translate(
            lower(btrim(finished_good.name)),
            'àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ',
            'aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd'
          ),
          '[^a-z0-9]+', ' ', 'g'
        )) = btrim(regexp_replace(
          translate(
            lower(btrim(boq_item.item_name)),
            'àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ',
            'aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd'
          ),
          '[^a-z0-9]+', ' ', 'g'
        ))
      )
  );
$$;

REVOKE ALL ON FUNCTION public.interior_bom_finished_good_matches_source(UUID, UUID, UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.interior_guard_bom_finished_good_identity()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT public.interior_bom_finished_good_matches_source(
    NEW.tenant_id, NEW.boq_id, NEW.boq_item_id, NEW.finished_good_item_id
  ) THEN
    RAISE EXCEPTION 'INTERIOR_BOM_FINISHED_GOOD_SOURCE_MISMATCH' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.interior_guard_bom_finished_good_identity()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_interior_bom_finished_good_identity
  BEFORE INSERT ON public.interior_manufacturing_bom_links
  FOR EACH ROW EXECUTE FUNCTION public.interior_guard_bom_finished_good_identity();

CREATE OR REPLACE FUNCTION public.interior_guard_manufacturing_release_identity()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_source JSONB := NEW.source_snapshot -> 'source';
BEGIN
  IF v_source IS NULL OR NOT public.interior_bom_finished_good_matches_source(
    NEW.tenant_id,
    (v_source ->> 'boq_id')::UUID,
    NEW.boq_item_id,
    (v_source ->> 'finished_good_item_id')::UUID
  ) THEN
    RAISE EXCEPTION 'MANUFACTURING_FINISHED_GOOD_SOURCE_MISMATCH' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.interior_design_assets asset
    WHERE asset.tenant_id = NEW.tenant_id
      AND asset.revision_id = (v_source ->> 'design_revision_id')::UUID
      AND asset.asset_type = 'concept_3d'
      AND length(btrim(asset.file_url)) > 0
  ) OR NOT EXISTS (
    SELECT 1 FROM public.interior_design_assets asset
    WHERE asset.tenant_id = NEW.tenant_id
      AND asset.revision_id = (v_source ->> 'design_revision_id')::UUID
      AND asset.asset_type IN ('technical_2d', 'cad_dwg', 'pdf_drawing', 'technical_drawing', '2d_cad', 'technical', 'cad', 'dwg', 'dxf')
      AND length(btrim(asset.file_url)) > 0
  ) THEN
    RAISE EXCEPTION 'MANUFACTURING_INTERIOR_DESIGN_ASSETS_REQUIRED' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.interior_contract_addenda addendum
    WHERE addendum.tenant_id = NEW.tenant_id
      AND addendum.contract_id = NEW.contract_id
      AND (
        addendum.status = 'pending_customer_approval'
        OR (
          addendum.status = 'approved'
          AND NOT EXISTS (
            SELECT 1
            FROM public.interior_customer_approvals approval
            WHERE approval.id = addendum.customer_approval_id
              AND approval.tenant_id = addendum.tenant_id
              AND approval.project_id = (v_source ->> 'project_id')::UUID
              AND approval.subject_type = 'contract_addendum'
              AND approval.subject_id = addendum.id
              AND approval.status = 'approved'
              AND approval.approved_at IS NOT NULL
              AND length(btrim(approval.signature_storage_path)) > 0
              AND approval.signature_file_size_bytes > 0
              AND approval.signature_sha256_hash ~* '^[0-9a-f]{64}$'
          )
        )
      )
  ) THEN
    RAISE EXCEPTION 'MANUFACTURING_INTERIOR_ADDENDUM_EVIDENCE_REQUIRED' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.interior_guard_manufacturing_release_identity()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_manufacturing_interior_release_identity
  BEFORE INSERT ON public.manufacturing_interior_releases
  FOR EACH ROW EXECUTE FUNCTION public.interior_guard_manufacturing_release_identity();

COMMIT;
