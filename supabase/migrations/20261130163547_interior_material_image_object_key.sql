-- Additive image linkage; existing material rows remain without an image.
ALTER TABLE public.interior_design_material_specs
  ADD COLUMN IF NOT EXISTS image_object_key text;

-- Serialize image changes with approval updates; keep approval transitions intact.
CREATE OR REPLACE FUNCTION public.interior_guard_material_image()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  v_project_id uuid;
  v_status text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.image_object_key IS NOT DISTINCT FROM OLD.image_object_key THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.image_object_key IS NULL THEN RETURN NEW; END IF;
  SELECT project_id, status::text INTO v_project_id, v_status
  FROM public.interior_design_revisions
  WHERE id = NEW.revision_id AND tenant_id = NEW.tenant_id
  FOR UPDATE;
  IF v_project_id IS NULL OR v_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'MATERIAL_IMAGE_REVISION_LOCKED' USING ERRCODE = '23514';
  END IF;
  IF NEW.image_object_key IS NOT NULL AND NEW.image_object_key !~
    ('^interior/material-images/' || NEW.tenant_id || '/' || v_project_id || '/' || NEW.id || '/[0-9a-f-]{36}\.webp$') THEN
    RAISE EXCEPTION 'MATERIAL_IMAGE_SCOPE_INVALID' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.interior_guard_material_image() FROM PUBLIC, anon;
DROP TRIGGER IF EXISTS trg_interior_guard_material_image ON public.interior_design_material_specs;
CREATE TRIGGER trg_interior_guard_material_image
  BEFORE INSERT OR UPDATE OF image_object_key ON public.interior_design_material_specs
  FOR EACH ROW EXECUTE FUNCTION public.interior_guard_material_image();
