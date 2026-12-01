-- Close permissive Production policies on Bella Interior scheduled events.
-- Authorization is enforced for direct PostgREST access as well as API reads.
-- Existing rows are not rewritten; unlinked legacy events are tenant-visible
-- only to actors holding tenant-scoped schedule permission.

BEGIN;

ALTER TABLE public.interior_scheduled_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interior_scheduled_events
  ADD COLUMN IF NOT EXISTS assignee_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;

-- Remove all historical policies on this table. PostgreSQL combines permissive
-- policies with OR, so retaining any permissive legacy policy would reopen access.
DO $policy_cleanup$
DECLARE
  policy_row record;
BEGIN
  FOR policy_row IN
    SELECT policyname
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'interior_scheduled_events'
  LOOP
    EXECUTE format(
      'DROP POLICY IF EXISTS %I ON public.interior_scheduled_events',
      policy_row.policyname
    );
  END LOOP;
END
$policy_cleanup$;

REVOKE ALL ON TABLE public.interior_scheduled_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.interior_scheduled_events TO authenticated;

CREATE POLICY interior_schedule_events_select_scoped
  ON public.interior_scheduled_events
  FOR SELECT TO authenticated
  USING (
    tenant_id = public.interior_actor_tenant()
    AND public.interior_has_permission(
      'interior:schedule:read', tenant_id, project_id, NULL
    )
  );

CREATE POLICY interior_schedule_events_insert_scoped
  ON public.interior_scheduled_events
  FOR INSERT TO authenticated
  WITH CHECK (
    tenant_id = public.interior_actor_tenant()
    AND project_id IS NOT NULL
    AND public.interior_has_permission(
      'interior:schedule:write', tenant_id, project_id, NULL
    )
  );

CREATE POLICY interior_schedule_events_update_scoped
  ON public.interior_scheduled_events
  FOR UPDATE TO authenticated
  USING (
    tenant_id = public.interior_actor_tenant()
    AND public.interior_has_permission(
      'interior:schedule:write', tenant_id, project_id, NULL
    )
  )
  WITH CHECK (
    tenant_id = public.interior_actor_tenant()
    AND public.interior_has_permission(
      'interior:schedule:write', tenant_id, project_id, NULL
    )
  );

CREATE POLICY interior_schedule_events_delete_scoped
  ON public.interior_scheduled_events
  FOR DELETE TO authenticated
  USING (
    tenant_id = public.interior_actor_tenant()
    AND public.interior_has_permission(
      'interior:schedule:write', tenant_id, project_id, NULL
    )
  );

COMMIT;
