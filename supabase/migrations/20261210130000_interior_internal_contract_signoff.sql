BEGIN;

-- Preserve the creator identity for future separation-of-duties checks.
-- Existing rows remain NULL because their creator cannot be inferred safely.
ALTER TABLE public.interior_contracts
  ADD COLUMN IF NOT EXISTS created_by_actor_id UUID REFERENCES auth.users(id) ON DELETE RESTRICT;

CREATE OR REPLACE FUNCTION public.interior_capture_contract_creator()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_by_actor_id := auth.uid();
  ELSE
    NEW.created_by_actor_id := OLD.created_by_actor_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_interior_capture_contract_creator ON public.interior_contracts;
CREATE TRIGGER trg_interior_capture_contract_creator
  BEFORE INSERT OR UPDATE ON public.interior_contracts
  FOR EACH ROW EXECUTE FUNCTION public.interior_capture_contract_creator();

REVOKE ALL ON FUNCTION public.interior_capture_contract_creator()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE public.interior_contract_internal_signoffs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES public.interior_projects(id) ON DELETE RESTRICT,
  contract_id UUID NOT NULL REFERENCES public.interior_contracts(id) ON DELETE RESTRICT,
  recorded_by_actor_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  confirmation_basis TEXT NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT uq_interior_contract_internal_signoffs_contract
    UNIQUE (tenant_id, contract_id),
  CONSTRAINT ck_interior_contract_internal_signoffs_basis
    CHECK (char_length(btrim(confirmation_basis)) BETWEEN 1 AND 1000)
);

ALTER TABLE public.interior_contract_internal_signoffs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.interior_contract_internal_signoffs
  FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON TABLE public.interior_contract_internal_signoffs IS
  'Private audit evidence for an authorized staff member recording customer consent through a non-signature channel.';
COMMENT ON COLUMN public.interior_contracts.created_by_actor_id IS
  'Authenticated actor who created the contract; existing rows are left NULL when provenance is not available.';

-- Extend the existing commercial guard narrowly: an internal signoff row is
-- separate evidence from a customer-uploaded signature and never fabricates one.
DO $staff_signoff_guard$
DECLARE
  v_definition TEXT;
  v_old_block TEXT := $old$
    IF NEW.customer_approval_id IS NULL THEN
      RAISE EXCEPTION 'INTERIOR_CONTRACT_SIGNATURE_EVIDENCE_REQUIRED';
    END IF;
    SELECT * INTO v_approval
    FROM public.interior_customer_approvals a
    WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.customer_approval_id;
    IF NOT FOUND
       OR v_approval.subject_type <> 'contract'
       OR v_approval.subject_id <> NEW.id
       OR v_approval.project_id <> NEW.project_id
       OR v_approval.status <> 'approved'
       OR v_approval.approved_at IS NULL
       OR v_approval.signature_sha256_hash !~ '^[0-9a-fA-F]{64}$' THEN
      RAISE EXCEPTION 'INTERIOR_CONTRACT_SIGNATURE_EVIDENCE_INVALID';
    END IF;
    NEW.signed_date := v_approval.approved_at;
$old$;
  v_new_block TEXT := $new$
    IF NEW.customer_approval_id IS NOT NULL THEN
      SELECT * INTO v_approval
      FROM public.interior_customer_approvals a
      WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.customer_approval_id;
      IF NOT FOUND
         OR v_approval.subject_type <> 'contract'
         OR v_approval.subject_id <> NEW.id
         OR v_approval.project_id <> NEW.project_id
         OR v_approval.status <> 'approved'
         OR v_approval.approved_at IS NULL
         OR v_approval.signature_sha256_hash !~ '^[0-9a-fA-F]{64}$' THEN
        RAISE EXCEPTION 'INTERIOR_CONTRACT_SIGNATURE_EVIDENCE_INVALID';
      END IF;
      NEW.signed_date := v_approval.approved_at;
    ELSIF EXISTS (
      SELECT 1
      FROM public.interior_contract_internal_signoffs s
      WHERE s.tenant_id = NEW.tenant_id
        AND s.project_id = NEW.project_id
        AND s.contract_id = NEW.id
        AND s.recorded_by_actor_id = auth.uid()
        AND char_length(btrim(s.confirmation_basis)) BETWEEN 1 AND 1000
    ) THEN
      NEW.signed_date := (
        SELECT s.recorded_at
        FROM public.interior_contract_internal_signoffs s
        WHERE s.tenant_id = NEW.tenant_id
          AND s.project_id = NEW.project_id
          AND s.contract_id = NEW.id
          AND s.recorded_by_actor_id = auth.uid()
        ORDER BY s.recorded_at DESC
        LIMIT 1
      );
    ELSE
      RAISE EXCEPTION 'INTERIOR_CONTRACT_SIGNATURE_EVIDENCE_REQUIRED';
    END IF;
$new$;
  v_matches INTEGER;
BEGIN
  v_definition := replace(pg_get_functiondef('public.guard_interior_commercial_customer_evidence()'::REGPROCEDURE), E'\r\n', E'\n');
  v_matches := (length(v_definition) - length(replace(v_definition, v_old_block, ''))) / length(v_old_block);
  IF v_matches <> 1 THEN
    RAISE EXCEPTION 'INTERIOR_CONTRACT_SIGNOFF_GUARD_DEFINITION_DRIFT';
  END IF;
  EXECUTE replace(v_definition, v_old_block, v_new_block);
END;
$staff_signoff_guard$;

CREATE OR REPLACE FUNCTION public.interior_advance_contract_internal_signoff()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_affected INTEGER;
  v_contract_number TEXT;
  v_client_representative TEXT;
  v_milestone public.interior_payment_milestones%ROWTYPE;
BEGIN
  UPDATE public.interior_customer_approvals a
  SET status = 'superseded',
      customer_notes = 'Superseded by authorized internal contract sign-off',
      updated_at = NEW.recorded_at
  WHERE a.tenant_id = NEW.tenant_id
    AND a.project_id = NEW.project_id
    AND a.subject_type = 'contract'
    AND a.subject_id = NEW.contract_id
    AND a.status = 'pending';

  UPDATE public.interior_contracts c
  SET status = 'signed',
      signed_date = NEW.recorded_at,
      updated_at = NEW.recorded_at,
      notes = concat_ws(
        E'\n\n',
        NULLIF(btrim(c.notes), ''),
        format(
          '[Duyệt nội bộ %s bởi user %s]: %s',
          NEW.recorded_at,
          NEW.recorded_by_actor_id,
          NEW.confirmation_basis
        )
      )
  WHERE c.tenant_id = NEW.tenant_id
    AND c.project_id = NEW.project_id
    AND c.id = NEW.contract_id
    AND c.status IN ('draft', 'in_review')
    AND c.quotation_customer_approval_id IS NOT NULL;
  GET DIAGNOSTICS v_affected = ROW_COUNT;
  IF v_affected <> 1 THEN
    RAISE EXCEPTION 'INTERIOR_CONTRACT_APPROVAL_SUBJECT_STALE';
  END IF;

  UPDATE public.interior_projects p
  SET status = 'contracted',
      updated_at = NEW.recorded_at
  WHERE p.tenant_id = NEW.tenant_id
    AND p.id = NEW.project_id;

  SELECT c.contract_number, c.client_representative
  INTO v_contract_number, v_client_representative
  FROM public.interior_contracts c
  WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.contract_id;

  SELECT m.* INTO v_milestone
  FROM public.interior_payment_milestones m
  WHERE m.tenant_id = NEW.tenant_id AND m.contract_id = NEW.contract_id
  ORDER BY m.milestone_order
  LIMIT 1;
  IF FOUND THEN
    INSERT INTO public.interior_finance_outbox (
      tenant_id, event_type, reference_type, reference_id, payload
    ) VALUES (
      NEW.tenant_id,
      'INTERIOR_CONTRACT_MILESTONE_INVOICED',
      'PAYMENT_MILESTONE',
      NEW.contract_id::TEXT || '_m' || v_milestone.milestone_order::TEXT,
      jsonb_build_object(
        'tenantId', NEW.tenant_id,
        'projectId', NEW.project_id,
        'contractId', NEW.contract_id,
        'milestoneOrder', v_milestone.milestone_order,
        'milestoneName', v_milestone.name,
        'amount', v_milestone.amount,
        'currency', 'VND',
        'clientName', v_client_representative,
        'occurredAt', NEW.recorded_at,
        'contractNumber', v_contract_number
      )
    ) ON CONFLICT (tenant_id, event_type, reference_type, reference_id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_advance_interior_contract_internal_signoff
  ON public.interior_contract_internal_signoffs;
CREATE TRIGGER trg_advance_interior_contract_internal_signoff
  AFTER INSERT ON public.interior_contract_internal_signoffs
  FOR EACH ROW EXECUTE FUNCTION public.interior_advance_contract_internal_signoff();

REVOKE ALL ON FUNCTION public.interior_advance_contract_internal_signoff()
  FROM PUBLIC, anon, authenticated, service_role;

-- Owner/Admin/Executive (roles above PM) may self-approve. Other authorized signers must be distinct from
-- the recorded creator; legacy rows with unknown creators fail closed.
INSERT INTO public.interior_role_permissions(role_key, permission_id)
VALUES ('ADMIN', 'interior:contract:sign')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.interior_record_contract_internal_signoff(
  p_project_id UUID,
  p_contract_id UUID,
  p_confirmation_basis TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant UUID := public.interior_actor_tenant();
  v_actor UUID := auth.uid();
  v_contract public.interior_contracts%ROWTYPE;
  v_signoff_id UUID;
  v_self_approval_role BOOLEAN;
BEGIN
  IF v_actor IS NULL OR v_tenant IS NULL THEN
    RAISE EXCEPTION 'INTERIOR_PERMISSION_DENIED' USING ERRCODE = '42501';
  END IF;
  IF p_project_id IS NULL
     OR p_contract_id IS NULL
     OR p_confirmation_basis IS NULL
     OR char_length(btrim(p_confirmation_basis)) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'INTERIOR_CONTRACT_SIGN_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;

  SELECT c.* INTO v_contract
  FROM public.interior_contracts c
  WHERE c.tenant_id = v_tenant AND c.id = p_contract_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'INTERIOR_CONTRACT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  IF v_contract.project_id IS DISTINCT FROM p_project_id THEN
    RAISE EXCEPTION 'INTERIOR_CONTRACT_PROJECT_MISMATCH' USING ERRCODE = '42501';
  END IF;
  IF NOT public.interior_has_permission(
    'interior:contract:sign', v_tenant, v_contract.project_id, NULL
  ) THEN
    RAISE EXCEPTION 'INTERIOR_CONTRACT_SIGN_PERMISSION_DENIED' USING ERRCODE = '42501';
  END IF;
  IF v_contract.status NOT IN ('draft', 'in_review') THEN
    RAISE EXCEPTION 'INTERIOR_CONTRACT_NOT_SIGNABLE' USING ERRCODE = '55000';
  END IF;
  IF v_contract.quotation_customer_approval_id IS NULL THEN
    RAISE EXCEPTION 'INTERIOR_QUOTATION_APPROVAL_EVIDENCE_REQUIRED' USING ERRCODE = '55000';
  END IF;

  v_self_approval_role := public.interior_actor_is_scoped_owner_admin(
    v_tenant, v_contract.project_id
  ) OR EXISTS (
    SELECT 1
    FROM public.interior_user_roles ur
    JOIN public.interior_projects p
      ON p.tenant_id = ur.tenant_id
     AND p.id = v_contract.project_id
    WHERE ur.tenant_id = v_tenant
      AND ur.user_id = v_actor
      AND ur.role_key = 'EXECUTIVE'
      AND ur.status = 'ACTIVE'
      AND CASE ur.scope_type
        WHEN 'TENANT' THEN TRUE
        WHEN 'BRANCH' THEN p.branch_id IS NOT NULL AND ur.scope_id = p.branch_id
        WHEN 'PROJECT' THEN ur.scope_id = p.id
        WHEN 'SELF' THEN EXISTS (
          SELECT 1
          FROM public.interior_user_project_assignments a
          WHERE a.tenant_id = v_tenant
            AND a.user_id = v_actor
            AND a.project_id = p.id
            AND a.status = 'ACTIVE'
        )
        ELSE FALSE
      END
  );

  IF NOT v_self_approval_role AND v_contract.created_by_actor_id IS NULL THEN
    RAISE EXCEPTION 'INTERIOR_CONTRACT_CREATOR_UNKNOWN' USING ERRCODE = '42501';
  END IF;
  IF NOT v_self_approval_role AND v_contract.created_by_actor_id = v_actor THEN
    RAISE EXCEPTION 'INTERIOR_CONTRACT_SIGN_SEPARATION_OF_DUTIES_REQUIRED' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.interior_contract_internal_signoffs (
    tenant_id, project_id, contract_id, recorded_by_actor_id, confirmation_basis
  ) VALUES (
    v_tenant, v_contract.project_id, v_contract.id, v_actor, btrim(p_confirmation_basis)
  )
  RETURNING id INTO v_signoff_id;

  RETURN v_signoff_id;
END;
$$;

REVOKE ALL ON FUNCTION public.interior_record_contract_internal_signoff(UUID, UUID, TEXT)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.interior_record_contract_internal_signoff(UUID, UUID, TEXT)
  TO authenticated;

COMMIT;