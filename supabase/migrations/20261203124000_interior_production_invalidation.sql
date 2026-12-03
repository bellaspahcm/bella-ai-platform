BEGIN;
CREATE TABLE public.interior_production_invalidations (
  tenant_id UUID NOT NULL REFERENCES public.tenants(id),
  project_id UUID PRIMARY KEY REFERENCES public.interior_projects(id),
  revision BIGINT NOT NULL DEFAULT 1
);
ALTER TABLE public.interior_production_invalidations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.interior_production_invalidations FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.interior_production_invalidations TO authenticated;
CREATE POLICY interior_production_invalidations_scoped_read ON public.interior_production_invalidations FOR SELECT TO authenticated
  USING(tenant_id=public.interior_actor_tenant() AND public.interior_has_permission('interior:production:read',tenant_id,project_id,NULL));
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime')
    AND NOT EXISTS(SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='interior_production_invalidations') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.interior_production_invalidations;
  END IF;
END $$;
COMMIT;
