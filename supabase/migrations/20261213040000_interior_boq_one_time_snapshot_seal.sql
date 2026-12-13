BEGIN;

-- Allow a strictly one-time snapshot_sealed_at seal on an already-locked BOQ
-- without permitting any other column mutation or bypassing contract permissions.
CREATE OR REPLACE FUNCTION public.trg_guard_interior_boq_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF OLD.status = 'locked_for_contract' THEN
        IF OLD.snapshot_sealed_at IS NULL
           AND NEW.snapshot_sealed_at IS NOT NULL
           AND (to_jsonb(NEW) - 'snapshot_sealed_at' - 'updated_at')
               IS NOT DISTINCT FROM (to_jsonb(OLD) - 'snapshot_sealed_at' - 'updated_at') THEN
            RETURN NEW;
        END IF;
        RAISE EXCEPTION 'Immutability violation: BOQ % is locked_for_contract and cannot be modified.', OLD.id;
    END IF;

    IF OLD.status = 'approved' THEN
        IF NEW.status != 'locked_for_contract' THEN
            RAISE EXCEPTION 'Immutability violation: BOQ % is approved and cannot be updated to status %.', OLD.id, NEW.status;
        END IF;

        IF NEW.total_internal_cost != OLD.total_internal_cost
           OR NEW.total_client_price != OLD.total_client_price
           OR NEW.total_gross_margin != OLD.total_gross_margin
           OR NEW.gross_margin_percent != OLD.gross_margin_percent
           OR NEW.boq_number != OLD.boq_number
           OR NEW.version_number != OLD.version_number
           OR NEW.design_revision_id != OLD.design_revision_id
           OR NEW.project_id != OLD.project_id
           OR NEW.tenant_id != OLD.tenant_id THEN
            RAISE EXCEPTION 'Immutability violation: Cannot alter commercial figures or identities of approved BOQ % during contract locking.', OLD.id;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_guard_interior_boq_immutability()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.interior_guard_boq_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'AuthorizationViolation: authenticated Interior actor is required for BOQ writes';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.prepared_by_user_id := auth.uid();
    NEW.approved_by_user_id := NULL;
    IF NEW.status IN ('approved', 'locked_for_contract') THEN
      RAISE EXCEPTION 'AuthorizationViolation: BOQ must be drafted before separate approval or contract locking';
    END IF;
    RETURN NEW;
  END IF;
  NEW.prepared_by_user_id := OLD.prepared_by_user_id;
  NEW.approved_by_user_id := OLD.approved_by_user_id;
  IF OLD.status = 'locked_for_contract' THEN
    IF OLD.snapshot_sealed_at IS NULL
       AND NEW.snapshot_sealed_at IS NOT NULL
       AND (to_jsonb(NEW) - 'snapshot_sealed_at' - 'updated_at')
           IS NOT DISTINCT FROM (to_jsonb(OLD) - 'snapshot_sealed_at' - 'updated_at')
       AND (
         public.interior_has_permission('interior:contract:create', NEW.tenant_id, NEW.project_id, NULL)
         OR public.interior_has_permission('interior:contract:update', NEW.tenant_id, NEW.project_id, NULL)
       ) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'AuthorizationViolation: locked BOQ is immutable';
  END IF;
  IF OLD.status = 'approved' AND NEW.status IS DISTINCT FROM 'locked_for_contract' THEN
    RAISE EXCEPTION 'AuthorizationViolation: approved BOQ can only be locked for a contract';
  END IF;
  IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'approved' THEN
    IF auth.uid() IS NULL OR OLD.prepared_by_user_id IS NULL OR OLD.prepared_by_user_id = auth.uid()
       OR NOT public.interior_has_permission('interior:boq:approve', NEW.tenant_id, NEW.project_id, NULL) THEN
      RAISE EXCEPTION 'AuthorizationViolation: BOQ approver must have separate approval permission and differ from preparer';
    END IF;
    NEW.approved_by_user_id := auth.uid();
  ELSIF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'locked_for_contract' THEN
    IF OLD.status IS DISTINCT FROM 'approved' THEN
      RAISE EXCEPTION 'AuthorizationViolation: only an approved BOQ can be locked for a contract';
    END IF;
    IF NOT (
      public.interior_has_permission('interior:contract:create', NEW.tenant_id, NEW.project_id, NULL)
      OR public.interior_has_permission('interior:contract:update', NEW.tenant_id, NEW.project_id, NULL)
    ) THEN
      RAISE EXCEPTION 'AuthorizationViolation: contract action required to lock approved BOQ';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.interior_guard_boq_approval()
  FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
