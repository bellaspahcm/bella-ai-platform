-- Product-local CRM: canonical lead stage, immutable stage history, and rollback guard.
-- Existing notes are preserved; historical transitions that were never recorded are not fabricated.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

DO $preflight$
BEGIN
  IF to_regclass('public.interior_customers') IS NULL
     OR to_regclass('public.interior_permissions') IS NULL
     OR to_regclass('public.interior_role_permissions') IS NULL
     OR to_regprocedure('public.interior_has_permission(text,uuid,uuid,uuid)') IS NULL
     OR to_regprocedure('public.interior_actor_tenant()') IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM pg_trigger
       WHERE tgrelid=to_regclass('public.interior_customers')
         AND tgname='trg_interior_guard_customer_actor_fields'
         AND tgenabled='O'
         AND NOT tgisinternal
     ) THEN
    RAISE EXCEPTION 'Interior CRM lead-stage prerequisites are missing';
  END IF;
END
$preflight$;

ALTER TABLE public.interior_customers
  ADD COLUMN IF NOT EXISTS lead_stage text NOT NULL DEFAULT 'lead',
  ADD COLUMN IF NOT EXISTS created_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;

-- Adopt the current tag as the stage baseline. Unknown legacy tags are not treated as valid workflow stages.
-- The existing actor-fields trigger rewrites updated_at on every UPDATE. Hold it
-- only for this transaction's trusted backfill, then restore it before COMMIT.
ALTER TABLE public.interior_customers DISABLE TRIGGER trg_interior_guard_customer_actor_fields;
UPDATE public.interior_customers c
SET lead_stage = CASE
  WHEN lower((regexp_match(coalesce(c.notes,''), '\[Lead stage:\s*([a-z_]+)\]', 'i'))[1]) IN
    ('lead','survey','quotation','negotiating','transacting','re_engagement','completed','vip','inactive','merged')
    THEN lower((regexp_match(coalesce(c.notes,''), '\[Lead stage:\s*([a-z_]+)\]', 'i'))[1])
  ELSE 'lead'
END
WHERE coalesce(lower((regexp_match(coalesce(c.notes,''), '\[Lead stage:\s*([a-z_]+)\]', 'i'))[1]),'lead')
  IN ('survey','quotation','negotiating','transacting','re_engagement','completed','vip','inactive','merged');
ALTER TABLE public.interior_customers ENABLE TRIGGER trg_interior_guard_customer_actor_fields;

ALTER TABLE public.interior_customers
  DROP CONSTRAINT IF EXISTS ck_interior_customers_lead_stage;
ALTER TABLE public.interior_customers
  ADD CONSTRAINT ck_interior_customers_lead_stage CHECK (
    lead_stage IN ('lead','survey','quotation','negotiating','transacting','re_engagement','completed','vip','inactive','merged')
  );

CREATE TABLE IF NOT EXISTS public.interior_customer_lead_stage_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  from_stage text,
  to_stage text NOT NULL,
  event_kind text NOT NULL CHECK (event_kind IN ('created','transition','baseline')),
  changed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  changed_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_name text NOT NULL DEFAULT 'Không xác định',
  CONSTRAINT fk_interior_customer_lead_stage_history_customer
    FOREIGN KEY (tenant_id,customer_id)
    REFERENCES public.interior_customers(tenant_id,id) ON DELETE CASCADE,
  CONSTRAINT ck_interior_customer_lead_stage_history_stage CHECK (
    (from_stage IS NULL OR from_stage IN ('lead','survey','quotation','negotiating','transacting','re_engagement','completed','vip','inactive','merged'))
    AND to_stage IN ('lead','survey','quotation','negotiating','transacting','re_engagement','completed','vip','inactive','merged')
  )
);

-- zero-downtime: allow blocking-index - new history table is created in this transaction before writes are exposed
CREATE INDEX IF NOT EXISTS idx_interior_customer_lead_stage_history_customer_time
  ON public.interior_customer_lead_stage_history(tenant_id,customer_id,changed_at DESC);
-- zero-downtime: allow blocking-index - new history table is created in this transaction before writes are exposed
CREATE INDEX IF NOT EXISTS idx_interior_customer_lead_stage_history_actor
  ON public.interior_customer_lead_stage_history(changed_by_user_id)
  WHERE changed_by_user_id IS NOT NULL;

ALTER TABLE public.interior_customer_lead_stage_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interior_customer_lead_stage_history FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.interior_customer_lead_stage_history FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.interior_customer_lead_stage_history TO authenticated;

DROP POLICY IF EXISTS interior_customer_lead_stage_history_select
  ON public.interior_customer_lead_stage_history;
CREATE POLICY interior_customer_lead_stage_history_select
  ON public.interior_customer_lead_stage_history
  FOR SELECT TO authenticated
  USING (
    tenant_id=(SELECT public.interior_actor_tenant())
    AND public.interior_has_permission('interior:customer:read',tenant_id,NULL,NULL)
  );

-- Historical transition times were not stored. Record only the actual current state at migration time.
INSERT INTO public.interior_customer_lead_stage_history
  (tenant_id,customer_id,from_stage,to_stage,event_kind,changed_at,changed_by_user_id,actor_name)
SELECT c.tenant_id,c.id,NULL,c.lead_stage,'baseline',statement_timestamp(),NULL,
       'Mốc trạng thái khi bắt đầu lưu lịch sử'
FROM public.interior_customers c;

INSERT INTO public.interior_permissions(permission_id,module_key,action_key,description,sensitive)
VALUES ('interior:customer:stage:override','customer','STAGE_OVERRIDE',
        'Cho phép Owner/Admin sửa hoặc lùi trạng thái Lead',true)
ON CONFLICT (permission_id) DO UPDATE
SET module_key=EXCLUDED.module_key,
    action_key=EXCLUDED.action_key,
    description=EXCLUDED.description,
    sensitive=EXCLUDED.sensitive;

INSERT INTO public.interior_role_permissions(role_key,permission_id)
VALUES ('OWNER','interior:customer:stage:override'),
       ('ADMIN','interior:customer:stage:override')
ON CONFLICT DO NOTHING;

-- Only the canonical stage is client-updatable; creator attribution is set by the database trigger.
GRANT UPDATE(lead_stage) ON public.interior_customers TO authenticated;

CREATE OR REPLACE FUNCTION public.interior_guard_customer_lead_stage()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_match text[];
  v_stage text;
  v_old_rank integer;
  v_new_rank integer;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    IF NEW.tenant_id IS DISTINCT FROM public.interior_actor_tenant() THEN
      RAISE EXCEPTION 'TENANT_FORBIDDEN' USING ERRCODE='42501';
    END IF;
  END IF;

  IF TG_OP='INSERT' THEN
    IF auth.uid() IS NOT NULL THEN NEW.created_by_user_id:=auth.uid(); END IF;
    v_match:=regexp_match(coalesce(NEW.notes,''), '\[Lead stage:\s*([a-z_]+)\]', 'i');
    v_stage:=coalesce(nullif(lower(v_match[1]),''),nullif(lower(NEW.lead_stage),''),'lead');
  ELSE
    IF NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id THEN
      NEW.created_by_user_id:=OLD.created_by_user_id;
    END IF;
    v_stage:=coalesce(nullif(lower(NEW.lead_stage),''),OLD.lead_stage,'lead');
    IF NEW.lead_stage IS NOT DISTINCT FROM OLD.lead_stage
       AND NEW.notes IS DISTINCT FROM OLD.notes THEN
      v_match:=regexp_match(coalesce(NEW.notes,''), '\[Lead stage:\s*([a-z_]+)\]', 'i');
      IF v_match IS NOT NULL THEN v_stage:=lower(v_match[1]); END IF;
    END IF;
  END IF;

  IF v_stage NOT IN ('lead','survey','quotation','negotiating','transacting','re_engagement','completed','vip','inactive','merged') THEN
    RAISE EXCEPTION 'CUSTOMER_LEAD_STAGE_INVALID' USING ERRCODE='23514';
  END IF;

  IF TG_OP='UPDATE' AND OLD.profile_status='merged' AND v_stage IS DISTINCT FROM OLD.lead_stage THEN
    RAISE EXCEPTION 'CUSTOMER_MERGED_LEAD_STAGE_IMMUTABLE' USING ERRCODE='42501';
  END IF;

  IF TG_OP='UPDATE' AND v_stage IS DISTINCT FROM OLD.lead_stage
     AND NOT coalesce(public.interior_has_permission('interior:customer:stage:override',NEW.tenant_id,NULL,NULL),false) THEN
    v_old_rank:=CASE OLD.lead_stage
      WHEN 'lead' THEN 1 WHEN 'survey' THEN 2 WHEN 'quotation' THEN 3
      WHEN 'negotiating' THEN 4 WHEN 'transacting' THEN 5 WHEN 'completed' THEN 6 ELSE NULL END;
    -- Side statuses do not erase funnel progress. The latest funnel event also
    -- respects a later Admin/Owner correction because that correction is audited.
    IF v_old_rank IS NULL THEN
      SELECT CASE h.to_stage
        WHEN 'lead' THEN 1 WHEN 'survey' THEN 2 WHEN 'quotation' THEN 3
        WHEN 'negotiating' THEN 4 WHEN 'transacting' THEN 5 WHEN 'completed' THEN 6 END
      INTO v_old_rank
      FROM public.interior_customer_lead_stage_history h
      WHERE h.tenant_id=OLD.tenant_id AND h.customer_id=OLD.id
        AND h.to_stage IN ('lead','survey','quotation','negotiating','transacting','completed')
      ORDER BY h.changed_at DESC,h.id DESC
      LIMIT 1;
    END IF;
    v_new_rank:=CASE v_stage
      WHEN 'lead' THEN 1 WHEN 'survey' THEN 2 WHEN 'quotation' THEN 3
      WHEN 'negotiating' THEN 4 WHEN 'transacting' THEN 5
      WHEN 'completed' THEN 6 ELSE NULL END;
    IF v_old_rank IS NOT NULL AND v_new_rank IS NOT NULL AND v_new_rank<v_old_rank THEN
      RAISE EXCEPTION 'CUSTOMER_LEAD_STAGE_ROLLBACK_DENIED' USING ERRCODE='42501';
    END IF;
  END IF;

  NEW.lead_stage:=v_stage;
  IF TG_OP='INSERT' OR NEW.lead_stage IS DISTINCT FROM OLD.lead_stage
     OR NEW.notes ~* '\[Lead stage:\s*[a-z_]+\]' THEN
    IF NEW.notes IS NULL OR NEW.notes !~* '\[Lead stage:\s*[a-z_]+\]' THEN
      NEW.notes:=concat_ws(' | ',nullif(btrim(NEW.notes),''),'[Lead stage: '||v_stage||']');
    ELSE
      NEW.notes:=regexp_replace(NEW.notes,'\[Lead stage:\s*[a-z_]+\]','[Lead stage: '||v_stage||']','gi');
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.interior_guard_customer_lead_stage() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS trg_interior_guard_customer_lead_stage ON public.interior_customers;
CREATE TRIGGER trg_interior_guard_customer_lead_stage
  BEFORE INSERT OR UPDATE ON public.interior_customers
  FOR EACH ROW EXECUTE FUNCTION public.interior_guard_customer_lead_stage();

CREATE OR REPLACE FUNCTION public.interior_record_customer_lead_stage_history()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_actor_name text;
BEGIN
  IF TG_OP='UPDATE' AND NEW.lead_stage IS NOT DISTINCT FROM OLD.lead_stage THEN RETURN NEW; END IF;
  IF auth.uid() IS NOT NULL THEN
    SELECT coalesce(nullif(btrim(u.full_name),''),nullif(btrim(u.email),''))
    INTO v_actor_name
    FROM public.users u
    WHERE u.id=auth.uid() AND u.tenant_id=NEW.tenant_id;
  END IF;

  INSERT INTO public.interior_customer_lead_stage_history
    (tenant_id,customer_id,from_stage,to_stage,event_kind,changed_at,changed_by_user_id,actor_name)
  VALUES (
    NEW.tenant_id,NEW.id,
    CASE WHEN TG_OP='INSERT' THEN NULL ELSE OLD.lead_stage END,
    NEW.lead_stage,
    CASE WHEN TG_OP='INSERT' THEN 'created' ELSE 'transition' END,
    statement_timestamp(),auth.uid(),coalesce(v_actor_name,'Không xác định')
  );
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.interior_record_customer_lead_stage_history() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS trg_interior_record_customer_lead_stage_history ON public.interior_customers;
CREATE TRIGGER trg_interior_record_customer_lead_stage_history
  AFTER INSERT OR UPDATE ON public.interior_customers
  FOR EACH ROW EXECUTE FUNCTION public.interior_record_customer_lead_stage_history();

CREATE OR REPLACE FUNCTION public.interior_reject_customer_lead_history_mutation()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
  RAISE EXCEPTION 'CUSTOMER_LEAD_STAGE_HISTORY_IMMUTABLE' USING ERRCODE='42501';
END;
$$;
REVOKE ALL ON FUNCTION public.interior_reject_customer_lead_history_mutation() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS trg_interior_customer_lead_history_immutable
  ON public.interior_customer_lead_stage_history;
CREATE TRIGGER trg_interior_customer_lead_history_immutable
  BEFORE UPDATE OR DELETE ON public.interior_customer_lead_stage_history
  FOR EACH ROW EXECUTE FUNCTION public.interior_reject_customer_lead_history_mutation();

COMMIT;
