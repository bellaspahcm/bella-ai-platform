BEGIN;
-- Owner approved backend-only role; browser roles keep existing restrictions.

-- Reuse canonical owner schema: 20261010040000_create_manufacturing_execution_completion.sql
-- ============================================================================
-- Bella Manufacturing OS - Production Execution and Completion
-- ============================================================================
-- Scope:
--   - Manufacturing-owned production execution evidence
--   - Manufacturing-owned production order completion evidence
--   - Production order status extension: in_progress, completed
--
-- Explicitly not included:
--   - Logistics stock mutation
--   - Finance posting / accounting outbox
--   - UI/API/runtime route registration
--   - ProductRegistry registration
-- ============================================================================

ALTER TABLE public.manufacturing_production_orders
  ADD COLUMN IF NOT EXISTS completed_by UUID,
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;

DO $$
DECLARE
  v_constraint_name TEXT;
BEGIN
  SELECT conname
    INTO v_constraint_name
  FROM pg_constraint
  WHERE conrelid = 'public.manufacturing_production_orders'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%status%'
  LIMIT 1;

  IF v_constraint_name IS NOT NULL THEN
    EXECUTE format(
      'ALTER TABLE public.manufacturing_production_orders DROP CONSTRAINT %I',
      v_constraint_name
    );
  END IF;
END $$;

ALTER TABLE public.manufacturing_production_orders
  ADD CONSTRAINT ck_manufacturing_production_orders_status
  CHECK (status IN ('draft', 'released', 'in_progress', 'completed', 'cancelled'));

CREATE TABLE IF NOT EXISTS public.manufacturing_production_executions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  factory_org_unit_id UUID NOT NULL,
  production_order_id UUID NOT NULL,
  production_order_line_id UUID NOT NULL,
  material_issue_document_id TEXT NOT NULL,
  material_issue_movement_id TEXT NOT NULL,
  material_requirement_id UUID,
  actual_quantity NUMERIC(18, 6) NOT NULL CHECK (actual_quantity > 0),
  accepted_quantity NUMERIC(18, 6) NOT NULL CHECK (accepted_quantity >= 0),
  rejected_quantity NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (rejected_quantity >= 0),
  scrap_quantity NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (scrap_quantity >= 0),
  uom TEXT NOT NULL,
  recorded_by UUID NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_manufacturing_production_executions_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_manufacturing_execution_material_movement
    UNIQUE (tenant_id, production_order_line_id, material_issue_movement_id),
  CONSTRAINT ck_manufacturing_execution_quantity_reconciles
    CHECK (actual_quantity = accepted_quantity + rejected_quantity + scrap_quantity),
  CONSTRAINT fk_manufacturing_executions_order_tenant
    FOREIGN KEY (tenant_id, production_order_id)
    REFERENCES public.manufacturing_production_orders(tenant_id, id)
    ON DELETE CASCADE,
  CONSTRAINT fk_manufacturing_executions_order_line_tenant
    FOREIGN KEY (tenant_id, production_order_line_id)
    REFERENCES public.manufacturing_production_order_lines(tenant_id, id)
    ON DELETE CASCADE,
  CONSTRAINT fk_manufacturing_executions_factory
    FOREIGN KEY (factory_org_unit_id)
    REFERENCES public.org_units(id)
);

CREATE TABLE IF NOT EXISTS public.manufacturing_production_order_completions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  factory_org_unit_id UUID NOT NULL,
  production_order_id UUID NOT NULL,
  completed_quantity NUMERIC(18, 6) NOT NULL CHECK (completed_quantity >= 0),
  rejected_quantity NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (rejected_quantity >= 0),
  scrap_quantity NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (scrap_quantity >= 0),
  uom TEXT NOT NULL,
  receipt_evidence JSONB NOT NULL,
  completed_by UUID NOT NULL,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_manufacturing_production_completions_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_manufacturing_production_completion_order UNIQUE (tenant_id, production_order_id),
  CONSTRAINT ck_manufacturing_production_completion_evidence_array
    CHECK (jsonb_typeof(receipt_evidence) = 'array'),
  CONSTRAINT fk_manufacturing_completions_order_tenant
    FOREIGN KEY (tenant_id, production_order_id)
    REFERENCES public.manufacturing_production_orders(tenant_id, id)
    ON DELETE CASCADE,
  CONSTRAINT fk_manufacturing_completions_factory
    FOREIGN KEY (factory_org_unit_id)
    REFERENCES public.org_units(id)
);

-- zero-downtime: allow blocking-index - new Manufacturing execution tables have no existing production rows.
CREATE INDEX IF NOT EXISTS idx_manufacturing_executions_order
  ON public.manufacturing_production_executions(tenant_id, production_order_id, production_order_line_id);

-- zero-downtime: allow blocking-index - new Manufacturing completion table has no existing production rows.
CREATE INDEX IF NOT EXISTS idx_manufacturing_completions_order
  ON public.manufacturing_production_order_completions(tenant_id, production_order_id);

ALTER TABLE public.manufacturing_production_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manufacturing_production_order_completions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS manufacturing_production_executions_order_access
  ON public.manufacturing_production_executions;
CREATE POLICY manufacturing_production_executions_order_access
  ON public.manufacturing_production_executions
  FOR ALL
  USING (
    EXISTS (
      SELECT 1
      FROM public.manufacturing_production_orders po
      WHERE po.tenant_id = manufacturing_production_executions.tenant_id
        AND po.id = manufacturing_production_executions.production_order_id
        AND public.manufacturing_factory_access_allowed(po.tenant_id, po.factory_org_unit_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.manufacturing_production_orders po
      WHERE po.tenant_id = manufacturing_production_executions.tenant_id
        AND po.id = manufacturing_production_executions.production_order_id
        AND public.manufacturing_factory_access_allowed(po.tenant_id, po.factory_org_unit_id)
    )
  );

DROP POLICY IF EXISTS manufacturing_production_completions_order_access
  ON public.manufacturing_production_order_completions;
CREATE POLICY manufacturing_production_completions_order_access
  ON public.manufacturing_production_order_completions
  FOR ALL
  USING (
    EXISTS (
      SELECT 1
      FROM public.manufacturing_production_orders po
      WHERE po.tenant_id = manufacturing_production_order_completions.tenant_id
        AND po.id = manufacturing_production_order_completions.production_order_id
        AND public.manufacturing_factory_access_allowed(po.tenant_id, po.factory_org_unit_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.manufacturing_production_orders po
      WHERE po.tenant_id = manufacturing_production_order_completions.tenant_id
        AND po.id = manufacturing_production_order_completions.production_order_id
        AND public.manufacturing_factory_access_allowed(po.tenant_id, po.factory_org_unit_id)
    )
  );

REVOKE ALL ON public.manufacturing_production_executions FROM anon;
REVOKE ALL ON public.manufacturing_production_order_completions FROM anon;




COMMENT ON TABLE public.manufacturing_production_executions IS
  'Manufacturing: actual production output evidence linked to Logistics material issue evidence. No stock mutation.';

COMMENT ON TABLE public.manufacturing_production_order_completions IS
  'Manufacturing: production order completion evidence reconciled against execution and Logistics FGR references. No Finance posting.';

-- Reuse canonical owner schema: 20261010050000_create_manufacturing_quality_dispositions.sql
-- ============================================================================
-- Bella Manufacturing OS - Quality Disposition Evidence
-- ============================================================================
-- Scope:
--   - Manufacturing-owned quality disposition evidence
--   - Completion evidence link to the quality dispositions used for reconciliation
--
-- Explicitly not included:
--   - Logistics stock mutation
--   - Finance posting / accounting outbox
--   - UI/API/runtime route registration
--   - ProductRegistry registration
--   - CAPA or Quality OS workflow
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.manufacturing_quality_dispositions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  factory_org_unit_id UUID NOT NULL,
  production_order_id UUID NOT NULL,
  production_order_line_id UUID NOT NULL,
  production_execution_id UUID NOT NULL,
  receipt_document_id TEXT,
  receipt_line_id TEXT,
  source_quantity_type TEXT NOT NULL
    CHECK (source_quantity_type IN ('accepted', 'rejected', 'scrap', 'pending')),
  disposition TEXT NOT NULL
    CHECK (disposition IN ('accepted', 'conditional_accept', 'rework', 'scrap', 'discard_reject', 'pending')),
  quantity NUMERIC(18, 6) NOT NULL CHECK (quantity > 0),
  accepted_output_quantity NUMERIC(18, 6) NOT NULL DEFAULT 0
    CHECK (accepted_output_quantity >= 0 AND accepted_output_quantity <= quantity),
  reason_code TEXT,
  reason_text TEXT,
  evidence_reference TEXT,
  final_handling_decision BOOLEAN,
  conditional_accept_policy_approved BOOLEAN,
  terminal BOOLEAN NOT NULL,
  decided_by UUID NOT NULL,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_manufacturing_quality_dispositions_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT ck_manufacturing_quality_dispositions_receipt_pair
    CHECK (
      (receipt_document_id IS NULL AND receipt_line_id IS NULL)
      OR (receipt_document_id IS NOT NULL AND receipt_line_id IS NOT NULL)
    ),
  CONSTRAINT ck_manufacturing_quality_dispositions_terminal_semantics
    CHECK (
      (disposition IN ('accepted', 'conditional_accept', 'scrap', 'discard_reject') AND terminal = TRUE)
      OR (disposition IN ('rework', 'pending') AND terminal = FALSE)
    ),
  CONSTRAINT ck_manufacturing_quality_dispositions_accepted_output
    CHECK (
      (disposition = 'accepted' AND accepted_output_quantity = quantity)
      OR (disposition = 'conditional_accept')
      OR (disposition IN ('rework', 'scrap', 'discard_reject', 'pending') AND accepted_output_quantity = 0)
    ),
  CONSTRAINT fk_manufacturing_quality_dispositions_order_tenant
    FOREIGN KEY (tenant_id, production_order_id)
    REFERENCES public.manufacturing_production_orders(tenant_id, id)
    ON DELETE CASCADE,
  CONSTRAINT fk_manufacturing_quality_dispositions_order_line_tenant
    FOREIGN KEY (tenant_id, production_order_line_id)
    REFERENCES public.manufacturing_production_order_lines(tenant_id, id)
    ON DELETE CASCADE,
  CONSTRAINT fk_manufacturing_quality_dispositions_execution_tenant
    FOREIGN KEY (tenant_id, production_execution_id)
    REFERENCES public.manufacturing_production_executions(tenant_id, id)
    ON DELETE CASCADE,
  CONSTRAINT fk_manufacturing_quality_dispositions_factory
    FOREIGN KEY (factory_org_unit_id)
    REFERENCES public.org_units(id)
);

ALTER TABLE public.manufacturing_production_order_completions
  ADD COLUMN IF NOT EXISTS quality_disposition_evidence JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.manufacturing_production_order_completions
  DROP CONSTRAINT IF EXISTS ck_manufacturing_production_completion_quality_evidence_array;

ALTER TABLE public.manufacturing_production_order_completions
  ADD CONSTRAINT ck_manufacturing_production_completion_quality_evidence_array
  CHECK (jsonb_typeof(quality_disposition_evidence) = 'array');

-- zero-downtime: allow blocking-index - Manufacturing quality dispositions are a new table.
CREATE INDEX IF NOT EXISTS idx_manufacturing_quality_dispositions_order
  ON public.manufacturing_quality_dispositions(tenant_id, production_order_id, production_order_line_id);

-- zero-downtime: allow blocking-index - Manufacturing quality dispositions are a new table.
CREATE INDEX IF NOT EXISTS idx_manufacturing_quality_dispositions_execution
  ON public.manufacturing_quality_dispositions(tenant_id, production_execution_id);

ALTER TABLE public.manufacturing_quality_dispositions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS manufacturing_quality_dispositions_order_access
  ON public.manufacturing_quality_dispositions;
CREATE POLICY manufacturing_quality_dispositions_order_access
  ON public.manufacturing_quality_dispositions
  FOR ALL
  USING (
    EXISTS (
      SELECT 1
      FROM public.manufacturing_production_orders po
      WHERE po.tenant_id = manufacturing_quality_dispositions.tenant_id
        AND po.id = manufacturing_quality_dispositions.production_order_id
        AND public.manufacturing_factory_access_allowed(po.tenant_id, po.factory_org_unit_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.manufacturing_production_orders po
      WHERE po.tenant_id = manufacturing_quality_dispositions.tenant_id
        AND po.id = manufacturing_quality_dispositions.production_order_id
        AND public.manufacturing_factory_access_allowed(po.tenant_id, po.factory_org_unit_id)
    )
  );

REVOKE ALL ON public.manufacturing_quality_dispositions FROM anon;


COMMENT ON TABLE public.manufacturing_quality_dispositions IS
  'Manufacturing: quality disposition evidence for accepted, conditional, rework, scrap, discard/reject, and pending quantities. No stock mutation.';

COMMENT ON COLUMN public.manufacturing_production_order_completions.quality_disposition_evidence IS
  'Quality disposition evidence snapshot used when completing the production order.';

-- Reuse canonical owner schema: 20261011010000_create_manufacturing_routing_progress.sql
-- ============================================================================
-- Bella Manufacturing OS - Routing, Work Center, Operation Progress
-- ============================================================================
-- Scope:
--   - Manufacturing-owned Work Center
--   - Routing Revision and Routing Operations
--   - Production Operation Progress
--
-- Explicitly not included:
--   - Logistics stock mutation
--   - Finance posting / costing / WIP
--   - UI/API/runtime route registration
--   - ProductRegistry registration
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.manufacturing_work_centers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  factory_org_unit_id UUID NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'inactive')),
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_manufacturing_work_centers_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_manufacturing_work_centers_code UNIQUE (tenant_id, factory_org_unit_id, code),
  CONSTRAINT fk_manufacturing_work_centers_factory
    FOREIGN KEY (factory_org_unit_id)
    REFERENCES public.org_units(id)
);

CREATE TABLE IF NOT EXISTS public.manufacturing_routing_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  factory_org_unit_id UUID NOT NULL,
  finished_good_item_id TEXT NOT NULL,
  revision_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'approved', 'archived')),
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  approved_by UUID,
  approved_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_manufacturing_routing_revisions_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_manufacturing_routing_revision_code
    UNIQUE (tenant_id, factory_org_unit_id, finished_good_item_id, revision_code),
  CONSTRAINT fk_manufacturing_routing_revisions_factory
    FOREIGN KEY (factory_org_unit_id)
    REFERENCES public.org_units(id)
);

CREATE TABLE IF NOT EXISTS public.manufacturing_routing_operations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  routing_revision_id UUID NOT NULL,
  operation_sequence INTEGER NOT NULL CHECK (operation_sequence > 0),
  operation_code TEXT NOT NULL,
  operation_name TEXT NOT NULL,
  work_center_id UUID NOT NULL,
  required BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_manufacturing_routing_operations_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_manufacturing_routing_operation_revision_id
    UNIQUE (tenant_id, routing_revision_id, id),
  CONSTRAINT uq_manufacturing_routing_operation_sequence
    UNIQUE (tenant_id, routing_revision_id, operation_sequence),
  CONSTRAINT uq_manufacturing_routing_operation_code
    UNIQUE (tenant_id, routing_revision_id, operation_code),
  CONSTRAINT fk_manufacturing_routing_operations_revision_tenant
    FOREIGN KEY (tenant_id, routing_revision_id)
    REFERENCES public.manufacturing_routing_revisions(tenant_id, id)
    ON DELETE CASCADE,
  CONSTRAINT fk_manufacturing_routing_operations_work_center_tenant
    FOREIGN KEY (tenant_id, work_center_id)
    REFERENCES public.manufacturing_work_centers(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS public.manufacturing_operation_progress (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  factory_org_unit_id UUID NOT NULL,
  production_order_id UUID NOT NULL,
  production_order_line_id UUID NOT NULL,
  routing_revision_id UUID NOT NULL,
  routing_operation_id UUID NOT NULL,
  work_center_id UUID NOT NULL,
  required BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned', 'ready', 'in_progress', 'completed', 'blocked')),
  blocked_reason TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  updated_by UUID NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_manufacturing_operation_progress_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_manufacturing_operation_progress_operation
    UNIQUE (tenant_id, production_order_line_id, routing_operation_id),
  CONSTRAINT ck_manufacturing_operation_progress_blocked_reason
    CHECK (status <> 'blocked' OR NULLIF(BTRIM(blocked_reason), '') IS NOT NULL),
  CONSTRAINT fk_manufacturing_operation_progress_order_tenant
    FOREIGN KEY (tenant_id, production_order_id)
    REFERENCES public.manufacturing_production_orders(tenant_id, id)
    ON DELETE CASCADE,
  CONSTRAINT fk_manufacturing_operation_progress_order_line_tenant
    FOREIGN KEY (tenant_id, production_order_line_id)
    REFERENCES public.manufacturing_production_order_lines(tenant_id, id)
    ON DELETE CASCADE,
  CONSTRAINT fk_manufacturing_operation_progress_revision_tenant
    FOREIGN KEY (tenant_id, routing_revision_id)
    REFERENCES public.manufacturing_routing_revisions(tenant_id, id),
  CONSTRAINT fk_manufacturing_operation_progress_operation_revision
    FOREIGN KEY (tenant_id, routing_revision_id, routing_operation_id)
    REFERENCES public.manufacturing_routing_operations(tenant_id, routing_revision_id, id),
  CONSTRAINT fk_manufacturing_operation_progress_work_center_tenant
    FOREIGN KEY (tenant_id, work_center_id)
    REFERENCES public.manufacturing_work_centers(tenant_id, id),
  CONSTRAINT fk_manufacturing_operation_progress_factory
    FOREIGN KEY (factory_org_unit_id)
    REFERENCES public.org_units(id)
);

-- zero-downtime: allow blocking-index - new Manufacturing routing tables have no existing production rows.
CREATE INDEX IF NOT EXISTS idx_manufacturing_work_centers_factory
  ON public.manufacturing_work_centers(tenant_id, factory_org_unit_id, status);

-- zero-downtime: allow blocking-index - new Manufacturing routing tables have no existing production rows.
CREATE INDEX IF NOT EXISTS idx_manufacturing_routing_revisions_finished_good
  ON public.manufacturing_routing_revisions(tenant_id, factory_org_unit_id, finished_good_item_id, status);

-- zero-downtime: allow blocking-index - new Manufacturing routing tables have no existing production rows.
CREATE INDEX IF NOT EXISTS idx_manufacturing_operation_progress_order
  ON public.manufacturing_operation_progress(tenant_id, production_order_id, production_order_line_id, status);

ALTER TABLE public.manufacturing_work_centers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manufacturing_routing_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manufacturing_routing_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manufacturing_operation_progress ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS manufacturing_work_centers_factory_access
  ON public.manufacturing_work_centers;
CREATE POLICY manufacturing_work_centers_factory_access
  ON public.manufacturing_work_centers
  FOR ALL
  USING (public.manufacturing_factory_access_allowed(tenant_id, factory_org_unit_id))
  WITH CHECK (public.manufacturing_factory_access_allowed(tenant_id, factory_org_unit_id));

DROP POLICY IF EXISTS manufacturing_routing_revisions_factory_access
  ON public.manufacturing_routing_revisions;
CREATE POLICY manufacturing_routing_revisions_factory_access
  ON public.manufacturing_routing_revisions
  FOR ALL
  USING (public.manufacturing_factory_access_allowed(tenant_id, factory_org_unit_id))
  WITH CHECK (public.manufacturing_factory_access_allowed(tenant_id, factory_org_unit_id));

DROP POLICY IF EXISTS manufacturing_routing_operations_revision_access
  ON public.manufacturing_routing_operations;
CREATE POLICY manufacturing_routing_operations_revision_access
  ON public.manufacturing_routing_operations
  FOR ALL
  USING (
    EXISTS (
      SELECT 1
      FROM public.manufacturing_routing_revisions revision
      WHERE revision.tenant_id = manufacturing_routing_operations.tenant_id
        AND revision.id = manufacturing_routing_operations.routing_revision_id
        AND public.manufacturing_factory_access_allowed(revision.tenant_id, revision.factory_org_unit_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.manufacturing_routing_revisions revision
      WHERE revision.tenant_id = manufacturing_routing_operations.tenant_id
        AND revision.id = manufacturing_routing_operations.routing_revision_id
        AND public.manufacturing_factory_access_allowed(revision.tenant_id, revision.factory_org_unit_id)
    )
  );

DROP POLICY IF EXISTS manufacturing_operation_progress_order_access
  ON public.manufacturing_operation_progress;
CREATE POLICY manufacturing_operation_progress_order_access
  ON public.manufacturing_operation_progress
  FOR ALL
  USING (
    EXISTS (
      SELECT 1
      FROM public.manufacturing_production_orders po
      WHERE po.tenant_id = manufacturing_operation_progress.tenant_id
        AND po.id = manufacturing_operation_progress.production_order_id
        AND public.manufacturing_factory_access_allowed(po.tenant_id, po.factory_org_unit_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.manufacturing_production_orders po
      WHERE po.tenant_id = manufacturing_operation_progress.tenant_id
        AND po.id = manufacturing_operation_progress.production_order_id
        AND public.manufacturing_factory_access_allowed(po.tenant_id, po.factory_org_unit_id)
    )
  );

REVOKE ALL ON public.manufacturing_work_centers FROM anon;
REVOKE ALL ON public.manufacturing_routing_revisions FROM anon;
REVOKE ALL ON public.manufacturing_routing_operations FROM anon;
REVOKE ALL ON public.manufacturing_operation_progress FROM anon;






COMMENT ON TABLE public.manufacturing_work_centers IS
  'Manufacturing: factory work centers for routing. No stock mutation or Finance posting.';

COMMENT ON TABLE public.manufacturing_routing_revisions IS
  'Manufacturing: versioned production routing definition for finished goods.';

COMMENT ON TABLE public.manufacturing_routing_operations IS
  'Manufacturing: ordered operations in a routing revision.';

COMMENT ON TABLE public.manufacturing_operation_progress IS
  'Manufacturing: production order line operation progress. No stock mutation or Finance posting.';

-- Reuse canonical owner schema: 20261011020000_bind_manufacturing_operation_progress_evidence.sql
-- ============================================================================
-- Bella Manufacturing OS - Operation Progress Evidence Binding
-- ============================================================================
-- Scope:
--   - Bind completed operation progress to Manufacturing production execution.
--   - Persist completed operation quantity evidence.
--
-- Explicitly not included:
--   - Logistics stock mutation
--   - Finance posting / costing / WIP
--   - UI/API/runtime route registration
--   - ProductRegistry registration
-- ============================================================================

ALTER TABLE public.manufacturing_operation_progress
  ADD COLUMN IF NOT EXISTS production_execution_id UUID,
  ADD COLUMN IF NOT EXISTS completed_quantity NUMERIC(18, 6),
  ADD COLUMN IF NOT EXISTS quantity_uom TEXT;

-- zero-downtime: allow blocking-index - redundant uniqueness supports an evidence FK on already tenant-unique execution ids.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'uq_manufacturing_production_executions_line_id'
  ) THEN
    ALTER TABLE public.manufacturing_production_executions
      ADD CONSTRAINT uq_manufacturing_production_executions_line_id
      UNIQUE (tenant_id, production_order_line_id, id);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_manufacturing_operation_progress_execution_line'
  ) THEN
    ALTER TABLE public.manufacturing_operation_progress
      ADD CONSTRAINT fk_manufacturing_operation_progress_execution_line
      FOREIGN KEY (tenant_id, production_order_line_id, production_execution_id)
      REFERENCES public.manufacturing_production_executions(tenant_id, production_order_line_id, id)
      NOT VALID;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'ck_manufacturing_operation_progress_completed_evidence'
  ) THEN
    ALTER TABLE public.manufacturing_operation_progress
      ADD CONSTRAINT ck_manufacturing_operation_progress_completed_evidence
      CHECK (
        status <> 'completed'
        OR (
          production_execution_id IS NOT NULL
          AND completed_quantity IS NOT NULL
          AND completed_quantity > 0
          AND NULLIF(BTRIM(quantity_uom), '') IS NOT NULL
        )
      )
      NOT VALID;
  END IF;
END $$;

-- zero-downtime: allow blocking-index - new Manufacturing evidence lookup index on existing Manufacturing-owned table.
CREATE INDEX IF NOT EXISTS idx_manufacturing_operation_progress_execution
  ON public.manufacturing_operation_progress(tenant_id, production_order_line_id, production_execution_id);

COMMENT ON COLUMN public.manufacturing_operation_progress.production_execution_id IS
  'Manufacturing: production execution evidence for completed operation progress.';

COMMENT ON COLUMN public.manufacturing_operation_progress.completed_quantity IS
  'Manufacturing: quantity completed for the operation, bounded by referenced execution actual quantity in service.';

COMMENT ON COLUMN public.manufacturing_operation_progress.quantity_uom IS
  'Manufacturing: unit of measure for completed operation quantity evidence.';

-- Reuse canonical owner schema: 20261010020000_create_logistics_stock_out_idempotency.sql
-- Logistics stock-out idempotency persistence for production consumption.
--
-- Scope:
-- - Additive Logistics-owned table only.
-- - Binds idempotency to tenant, operation and canonical payload hash.
-- - Supports atomic claim/stock movement/complete inside the Logistics stock-out transaction.
-- - Does not create Manufacturing-owned stock mutation or Finance posting.

DO $$
BEGIN
  IF to_regnamespace('logistics') IS NULL THEN
    RAISE NOTICE 'Skipping Logistics stock-out idempotency: schema logistics is not deployed in this database.';
    RETURN;
  END IF;

  CREATE TABLE IF NOT EXISTS logistics.stock_out_idempotency (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    operation TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('in_progress', 'completed')),
    result JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_logistics_stock_out_idempotency
      UNIQUE (tenant_id, operation, idempotency_key),
    CONSTRAINT ck_logistics_stock_out_idempotency_completed_result
      CHECK (status <> 'completed' OR result IS NOT NULL)
  );

  -- zero-downtime: allow blocking-index - new Logistics stock-out idempotency table has no existing production rows.
  CREATE INDEX IF NOT EXISTS idx_logistics_stock_out_idempotency_tenant_status
    ON logistics.stock_out_idempotency(tenant_id, status);

  ALTER TABLE logistics.stock_out_idempotency ENABLE ROW LEVEL SECURITY;

  GRANT SELECT, INSERT, UPDATE
    ON logistics.stock_out_idempotency
    TO authenticated;

  DROP POLICY IF EXISTS stock_out_idempotency_tenant_isolation
    ON logistics.stock_out_idempotency;
  CREATE POLICY stock_out_idempotency_tenant_isolation
    ON logistics.stock_out_idempotency
    FOR ALL
    TO authenticated
    USING (tenant_id = public.get_auth_tenant_id())
    WITH CHECK (tenant_id = public.get_auth_tenant_id());

  COMMENT ON TABLE logistics.stock_out_idempotency IS
    'Logistics stock-out idempotency state for tenant-scoped production consumption retries.';
  COMMENT ON CONSTRAINT uq_logistics_stock_out_idempotency
    ON logistics.stock_out_idempotency IS
    'Prevents duplicate stock-out execution for the same tenant, operation and idempotency key.';
END $$;

-- Reuse canonical owner schema: 20261010030000_create_logistics_stock_in_idempotency.sql
-- Logistics stock-in idempotency persistence for production-order finished goods receipt.
--
-- Scope:
-- - Additive Logistics-owned table only.
-- - Binds idempotency to tenant, operation and canonical payload hash.
-- - Supports atomic claim/stock movement/complete inside the Logistics stock-in transaction.
-- - Does not create Manufacturing-owned stock mutation or Finance posting.

DO $$
BEGIN
  IF to_regnamespace('logistics') IS NULL THEN
    RAISE NOTICE 'Skipping Logistics stock-in idempotency: schema logistics is not deployed in this database.';
    RETURN;
  END IF;

  CREATE TABLE IF NOT EXISTS logistics.stock_in_idempotency (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    operation TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('in_progress', 'completed')),
    result JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_logistics_stock_in_idempotency
      UNIQUE (tenant_id, operation, idempotency_key),
    CONSTRAINT ck_logistics_stock_in_idempotency_completed_result
      CHECK (status <> 'completed' OR result IS NOT NULL)
  );

  -- zero-downtime: allow blocking-index - new Logistics stock-in idempotency table has no existing production rows.
  CREATE INDEX IF NOT EXISTS idx_logistics_stock_in_idempotency_tenant_status
    ON logistics.stock_in_idempotency(tenant_id, status);

  ALTER TABLE logistics.stock_in_idempotency ENABLE ROW LEVEL SECURITY;

  GRANT SELECT, INSERT, UPDATE
    ON logistics.stock_in_idempotency
    TO authenticated;

  DROP POLICY IF EXISTS stock_in_idempotency_tenant_isolation
    ON logistics.stock_in_idempotency;
  CREATE POLICY stock_in_idempotency_tenant_isolation
    ON logistics.stock_in_idempotency
    FOR ALL
    TO authenticated
    USING (tenant_id = public.get_auth_tenant_id())
    WITH CHECK (tenant_id = public.get_auth_tenant_id());

  COMMENT ON TABLE logistics.stock_in_idempotency IS
    'Logistics stock-in idempotency state for tenant-scoped production-order finished goods receipt retries.';
  COMMENT ON CONSTRAINT uq_logistics_stock_in_idempotency
    ON logistics.stock_in_idempotency IS
    'Prevents duplicate stock-in execution for the same tenant, operation and idempotency key.';
END $$;


DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='bella_interior_manufacturing_runtime') THEN
    CREATE ROLE bella_interior_manufacturing_runtime NOLOGIN NOINHERIT NOBYPASSRLS;
  END IF;
END $$;
GRANT bella_interior_manufacturing_runtime TO postgres;
GRANT USAGE ON SCHEMA public,logistics,auth TO bella_interior_manufacturing_runtime;
GRANT EXECUTE ON FUNCTION public.interior_actor_is_scoped_owner_admin(UUID,UUID) TO bella_interior_manufacturing_runtime;
GRANT EXECUTE ON FUNCTION auth.uid(),auth.jwt() TO bella_interior_manufacturing_runtime;
REVOKE ALL ON logistics.stock_in_idempotency,logistics.stock_out_idempotency FROM anon,authenticated;

CREATE OR REPLACE FUNCTION public.interior_manufacturing_runtime_order_allowed(p_tenant UUID,p_order UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT auth.uid() IS NOT NULL AND p_tenant=public.interior_actor_tenant()
    AND EXISTS(SELECT 1 FROM public.manufacturing_interior_releases rel
      JOIN public.manufacturing_production_orders po ON po.tenant_id=rel.tenant_id AND po.id=rel.production_order_id
      WHERE po.tenant_id=p_tenant AND po.id=p_order
        AND po.id=NULLIF(current_setting('app.interior_order_id',true),'')::UUID
        AND (rel.source_snapshot #>> '{source,project_id}')::UUID=NULLIF(current_setting('app.interior_project_id',true),'')::UUID
        AND public.interior_has_permission('interior:production:update',p_tenant,(rel.source_snapshot #>> '{source,project_id}')::UUID,NULL)
        AND public.manufacturing_factory_access_allowed(p_tenant,po.factory_org_unit_id));
$$;
CREATE OR REPLACE FUNCTION public.interior_manufacturing_runtime_factory_allowed(p_tenant UUID,p_factory UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.manufacturing_production_orders po
   WHERE po.tenant_id=p_tenant AND po.factory_org_unit_id=p_factory
     AND public.interior_manufacturing_runtime_order_allowed(po.tenant_id,po.id));
$$;
CREATE OR REPLACE FUNCTION public.interior_manufacturing_runtime_item_allowed(p_tenant UUID,p_item UUID,p_location UUID DEFAULT NULL)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.manufacturing_production_orders po
   JOIN public.manufacturing_interior_releases rel ON rel.tenant_id=po.tenant_id AND rel.production_order_id=po.id
   WHERE po.tenant_id=p_tenant AND public.interior_manufacturing_runtime_order_allowed(po.tenant_id,po.id)
     AND (po.finished_good_item_id=p_item::TEXT OR EXISTS(SELECT 1 FROM public.manufacturing_material_requirements mr
       WHERE mr.tenant_id=po.tenant_id AND mr.production_order_id=po.id AND mr.component_item_id=p_item::TEXT))
     AND (p_location IS NULL OR p_location=(rel.source_snapshot->>'warehouseId')::UUID));
$$;
REVOKE ALL ON FUNCTION public.interior_manufacturing_runtime_order_allowed(UUID,UUID) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.interior_manufacturing_runtime_factory_allowed(UUID,UUID) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.interior_manufacturing_runtime_item_allowed(UUID,UUID,UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.interior_manufacturing_runtime_order_allowed(UUID,UUID),public.interior_manufacturing_runtime_factory_allowed(UUID,UUID),public.interior_manufacturing_runtime_item_allowed(UUID,UUID,UUID) TO bella_interior_manufacturing_runtime;
GRANT EXECUTE ON FUNCTION public.get_auth_tenant_id(),public.interior_actor_tenant(),public.interior_has_permission(TEXT,UUID,UUID,UUID),public.manufacturing_factory_access_allowed(UUID,UUID) TO bella_interior_manufacturing_runtime;


DO $$ DECLARE p RECORD; BEGIN
 FOR p IN SELECT pol.*,c.relname,n.nspname FROM pg_policy pol JOIN pg_class c ON c.oid=pol.polrelid
   JOIN pg_namespace n ON n.oid=c.relnamespace WHERE NOT pol.polpermissive AND n.nspname='public'
     AND c.relname IN ('manufacturing_production_orders','manufacturing_production_order_lines','manufacturing_material_requirements','manufacturing_bom_revisions','manufacturing_bom_components','manufacturing_command_idempotency') LOOP
   EXECUTE format('ALTER POLICY %I ON %I.%I USING ((current_user = %L) OR (%s)) WITH CHECK ((current_user = %L) OR (%s))',
     p.polname,p.nspname,p.relname,'bella_interior_manufacturing_runtime',COALESCE(pg_get_expr(p.polqual,p.polrelid),'true'),
     'bella_interior_manufacturing_runtime',COALESCE(pg_get_expr(p.polwithcheck,p.polrelid),pg_get_expr(p.polqual,p.polrelid),'true'));
 END LOOP;
END $$;

GRANT SELECT,INSERT,UPDATE ON public.manufacturing_production_orders TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON public.manufacturing_production_orders;
CREATE POLICY interior_backend_permissive ON public.manufacturing_production_orders AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_order_allowed(tenant_id,id)) WITH CHECK (public.interior_manufacturing_runtime_order_allowed(tenant_id,id));
DROP POLICY IF EXISTS interior_backend_restrictive ON public.manufacturing_production_orders;
CREATE POLICY interior_backend_restrictive ON public.manufacturing_production_orders AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_order_allowed(tenant_id,id)) WITH CHECK (public.interior_manufacturing_runtime_order_allowed(tenant_id,id));
GRANT SELECT,INSERT,UPDATE ON public.manufacturing_production_order_lines TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON public.manufacturing_production_order_lines;
CREATE POLICY interior_backend_permissive ON public.manufacturing_production_order_lines AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id)) WITH CHECK (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id));
DROP POLICY IF EXISTS interior_backend_restrictive ON public.manufacturing_production_order_lines;
CREATE POLICY interior_backend_restrictive ON public.manufacturing_production_order_lines AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id)) WITH CHECK (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id));
GRANT SELECT ON public.manufacturing_material_requirements TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON public.manufacturing_material_requirements;
CREATE POLICY interior_backend_permissive ON public.manufacturing_material_requirements AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id)) WITH CHECK (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id));
DROP POLICY IF EXISTS interior_backend_restrictive ON public.manufacturing_material_requirements;
CREATE POLICY interior_backend_restrictive ON public.manufacturing_material_requirements AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id)) WITH CHECK (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id));
REVOKE ALL ON public.manufacturing_production_executions FROM anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.manufacturing_production_executions TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON public.manufacturing_production_executions;
CREATE POLICY interior_backend_permissive ON public.manufacturing_production_executions AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id)) WITH CHECK (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id));
DROP POLICY IF EXISTS interior_backend_restrictive ON public.manufacturing_production_executions;
CREATE POLICY interior_backend_restrictive ON public.manufacturing_production_executions AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id)) WITH CHECK (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id));
REVOKE ALL ON public.manufacturing_production_order_completions FROM anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.manufacturing_production_order_completions TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON public.manufacturing_production_order_completions;
CREATE POLICY interior_backend_permissive ON public.manufacturing_production_order_completions AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id)) WITH CHECK (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id));
DROP POLICY IF EXISTS interior_backend_restrictive ON public.manufacturing_production_order_completions;
CREATE POLICY interior_backend_restrictive ON public.manufacturing_production_order_completions AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id)) WITH CHECK (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id));
REVOKE ALL ON public.manufacturing_quality_dispositions FROM anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.manufacturing_quality_dispositions TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON public.manufacturing_quality_dispositions;
CREATE POLICY interior_backend_permissive ON public.manufacturing_quality_dispositions AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id)) WITH CHECK (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id));
DROP POLICY IF EXISTS interior_backend_restrictive ON public.manufacturing_quality_dispositions;
CREATE POLICY interior_backend_restrictive ON public.manufacturing_quality_dispositions AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id)) WITH CHECK (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id));
REVOKE ALL ON public.manufacturing_operation_progress FROM anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.manufacturing_operation_progress TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON public.manufacturing_operation_progress;
CREATE POLICY interior_backend_permissive ON public.manufacturing_operation_progress AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id)) WITH CHECK (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id));
DROP POLICY IF EXISTS interior_backend_restrictive ON public.manufacturing_operation_progress;
CREATE POLICY interior_backend_restrictive ON public.manufacturing_operation_progress AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id)) WITH CHECK (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id));
REVOKE ALL ON public.manufacturing_work_centers FROM anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.manufacturing_work_centers TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON public.manufacturing_work_centers;
CREATE POLICY interior_backend_permissive ON public.manufacturing_work_centers AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_factory_allowed(tenant_id,factory_org_unit_id)) WITH CHECK (public.interior_manufacturing_runtime_factory_allowed(tenant_id,factory_org_unit_id));
DROP POLICY IF EXISTS interior_backend_restrictive ON public.manufacturing_work_centers;
CREATE POLICY interior_backend_restrictive ON public.manufacturing_work_centers AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_factory_allowed(tenant_id,factory_org_unit_id)) WITH CHECK (public.interior_manufacturing_runtime_factory_allowed(tenant_id,factory_org_unit_id));
REVOKE ALL ON public.manufacturing_routing_revisions FROM anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.manufacturing_routing_revisions TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON public.manufacturing_routing_revisions;
CREATE POLICY interior_backend_permissive ON public.manufacturing_routing_revisions AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_factory_allowed(tenant_id,factory_org_unit_id) AND public.interior_manufacturing_runtime_item_allowed(tenant_id,finished_good_item_id::UUID)) WITH CHECK (public.interior_manufacturing_runtime_factory_allowed(tenant_id,factory_org_unit_id) AND public.interior_manufacturing_runtime_item_allowed(tenant_id,finished_good_item_id::UUID));
DROP POLICY IF EXISTS interior_backend_restrictive ON public.manufacturing_routing_revisions;
CREATE POLICY interior_backend_restrictive ON public.manufacturing_routing_revisions AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_factory_allowed(tenant_id,factory_org_unit_id) AND public.interior_manufacturing_runtime_item_allowed(tenant_id,finished_good_item_id::UUID)) WITH CHECK (public.interior_manufacturing_runtime_factory_allowed(tenant_id,factory_org_unit_id) AND public.interior_manufacturing_runtime_item_allowed(tenant_id,finished_good_item_id::UUID));
REVOKE ALL ON public.manufacturing_routing_operations FROM anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.manufacturing_routing_operations TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON public.manufacturing_routing_operations;
CREATE POLICY interior_backend_permissive ON public.manufacturing_routing_operations AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (EXISTS(SELECT 1 FROM public.manufacturing_routing_revisions r WHERE r.tenant_id=manufacturing_routing_operations.tenant_id AND r.id=manufacturing_routing_operations.routing_revision_id)) WITH CHECK (EXISTS(SELECT 1 FROM public.manufacturing_routing_revisions r WHERE r.tenant_id=manufacturing_routing_operations.tenant_id AND r.id=manufacturing_routing_operations.routing_revision_id));
DROP POLICY IF EXISTS interior_backend_restrictive ON public.manufacturing_routing_operations;
CREATE POLICY interior_backend_restrictive ON public.manufacturing_routing_operations AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (EXISTS(SELECT 1 FROM public.manufacturing_routing_revisions r WHERE r.tenant_id=manufacturing_routing_operations.tenant_id AND r.id=manufacturing_routing_operations.routing_revision_id)) WITH CHECK (EXISTS(SELECT 1 FROM public.manufacturing_routing_revisions r WHERE r.tenant_id=manufacturing_routing_operations.tenant_id AND r.id=manufacturing_routing_operations.routing_revision_id));
GRANT SELECT,INSERT,UPDATE ON public.manufacturing_command_idempotency TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON public.manufacturing_command_idempotency;
CREATE POLICY interior_backend_permissive ON public.manufacturing_command_idempotency AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_factory_allowed(tenant_id,factory_org_unit_id)) WITH CHECK (public.interior_manufacturing_runtime_factory_allowed(tenant_id,factory_org_unit_id));
DROP POLICY IF EXISTS interior_backend_restrictive ON public.manufacturing_command_idempotency;
CREATE POLICY interior_backend_restrictive ON public.manufacturing_command_idempotency AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_factory_allowed(tenant_id,factory_org_unit_id)) WITH CHECK (public.interior_manufacturing_runtime_factory_allowed(tenant_id,factory_org_unit_id));
GRANT SELECT ON public.manufacturing_bom_revisions TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON public.manufacturing_bom_revisions;
CREATE POLICY interior_backend_permissive ON public.manufacturing_bom_revisions AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_item_allowed(tenant_id,finished_good_item_id::UUID)) WITH CHECK (public.interior_manufacturing_runtime_item_allowed(tenant_id,finished_good_item_id::UUID));
DROP POLICY IF EXISTS interior_backend_restrictive ON public.manufacturing_bom_revisions;
CREATE POLICY interior_backend_restrictive ON public.manufacturing_bom_revisions AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_item_allowed(tenant_id,finished_good_item_id::UUID)) WITH CHECK (public.interior_manufacturing_runtime_item_allowed(tenant_id,finished_good_item_id::UUID));
GRANT SELECT ON public.manufacturing_bom_components TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON public.manufacturing_bom_components;
CREATE POLICY interior_backend_permissive ON public.manufacturing_bom_components AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (EXISTS(SELECT 1 FROM public.manufacturing_bom_revisions b WHERE b.tenant_id=manufacturing_bom_components.tenant_id AND b.id=manufacturing_bom_components.bom_revision_id)) WITH CHECK (EXISTS(SELECT 1 FROM public.manufacturing_bom_revisions b WHERE b.tenant_id=manufacturing_bom_components.tenant_id AND b.id=manufacturing_bom_components.bom_revision_id));
DROP POLICY IF EXISTS interior_backend_restrictive ON public.manufacturing_bom_components;
CREATE POLICY interior_backend_restrictive ON public.manufacturing_bom_components AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (EXISTS(SELECT 1 FROM public.manufacturing_bom_revisions b WHERE b.tenant_id=manufacturing_bom_components.tenant_id AND b.id=manufacturing_bom_components.bom_revision_id)) WITH CHECK (EXISTS(SELECT 1 FROM public.manufacturing_bom_revisions b WHERE b.tenant_id=manufacturing_bom_components.tenant_id AND b.id=manufacturing_bom_components.bom_revision_id));
GRANT SELECT,INSERT,UPDATE ON logistics.inventory TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON logistics.inventory;
CREATE POLICY interior_backend_permissive ON logistics.inventory AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_item_allowed(tenant_id,item_id)) WITH CHECK (public.interior_manufacturing_runtime_item_allowed(tenant_id,item_id));
DROP POLICY IF EXISTS interior_backend_restrictive ON logistics.inventory;
CREATE POLICY interior_backend_restrictive ON logistics.inventory AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_item_allowed(tenant_id,item_id)) WITH CHECK (public.interior_manufacturing_runtime_item_allowed(tenant_id,item_id));
GRANT SELECT,INSERT,UPDATE ON logistics.inventory_movements TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON logistics.inventory_movements;
CREATE POLICY interior_backend_permissive ON logistics.inventory_movements AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_item_allowed(tenant_id,item_id)) WITH CHECK (public.interior_manufacturing_runtime_item_allowed(tenant_id,item_id));
DROP POLICY IF EXISTS interior_backend_restrictive ON logistics.inventory_movements;
CREATE POLICY interior_backend_restrictive ON logistics.inventory_movements AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_item_allowed(tenant_id,item_id)) WITH CHECK (public.interior_manufacturing_runtime_item_allowed(tenant_id,item_id));
GRANT SELECT,INSERT,UPDATE ON logistics.traceability TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON logistics.traceability;
CREATE POLICY interior_backend_permissive ON logistics.traceability AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_item_allowed(tenant_id,item_id)) WITH CHECK (public.interior_manufacturing_runtime_item_allowed(tenant_id,item_id));
DROP POLICY IF EXISTS interior_backend_restrictive ON logistics.traceability;
CREATE POLICY interior_backend_restrictive ON logistics.traceability AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_item_allowed(tenant_id,item_id)) WITH CHECK (public.interior_manufacturing_runtime_item_allowed(tenant_id,item_id));
GRANT SELECT,INSERT,UPDATE ON logistics.stock_in_idempotency TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON logistics.stock_in_idempotency;
CREATE POLICY interior_backend_permissive ON logistics.stock_in_idempotency AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (tenant_id=public.interior_actor_tenant() AND public.interior_manufacturing_runtime_order_allowed(tenant_id,NULLIF(current_setting('app.interior_order_id',true),'')::UUID)) WITH CHECK (tenant_id=public.interior_actor_tenant() AND public.interior_manufacturing_runtime_order_allowed(tenant_id,NULLIF(current_setting('app.interior_order_id',true),'')::UUID));
DROP POLICY IF EXISTS interior_backend_restrictive ON logistics.stock_in_idempotency;
CREATE POLICY interior_backend_restrictive ON logistics.stock_in_idempotency AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (tenant_id=public.interior_actor_tenant() AND public.interior_manufacturing_runtime_order_allowed(tenant_id,NULLIF(current_setting('app.interior_order_id',true),'')::UUID)) WITH CHECK (tenant_id=public.interior_actor_tenant() AND public.interior_manufacturing_runtime_order_allowed(tenant_id,NULLIF(current_setting('app.interior_order_id',true),'')::UUID));
GRANT SELECT,INSERT,UPDATE ON logistics.stock_out_idempotency TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON logistics.stock_out_idempotency;
CREATE POLICY interior_backend_permissive ON logistics.stock_out_idempotency AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (tenant_id=public.interior_actor_tenant() AND public.interior_manufacturing_runtime_order_allowed(tenant_id,NULLIF(current_setting('app.interior_order_id',true),'')::UUID)) WITH CHECK (tenant_id=public.interior_actor_tenant() AND public.interior_manufacturing_runtime_order_allowed(tenant_id,NULLIF(current_setting('app.interior_order_id',true),'')::UUID));
DROP POLICY IF EXISTS interior_backend_restrictive ON logistics.stock_out_idempotency;
CREATE POLICY interior_backend_restrictive ON logistics.stock_out_idempotency AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (tenant_id=public.interior_actor_tenant() AND public.interior_manufacturing_runtime_order_allowed(tenant_id,NULLIF(current_setting('app.interior_order_id',true),'')::UUID)) WITH CHECK (tenant_id=public.interior_actor_tenant() AND public.interior_manufacturing_runtime_order_allowed(tenant_id,NULLIF(current_setting('app.interior_order_id',true),'')::UUID));
GRANT SELECT ON logistics.locations TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON logistics.locations;
CREATE POLICY interior_backend_permissive ON logistics.locations AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (EXISTS(SELECT 1 FROM public.manufacturing_production_orders po WHERE po.tenant_id=locations.tenant_id AND public.interior_manufacturing_runtime_item_allowed(po.tenant_id,po.finished_good_item_id::UUID,locations.id))) WITH CHECK (EXISTS(SELECT 1 FROM public.manufacturing_production_orders po WHERE po.tenant_id=locations.tenant_id AND public.interior_manufacturing_runtime_item_allowed(po.tenant_id,po.finished_good_item_id::UUID,locations.id)));
DROP POLICY IF EXISTS interior_backend_restrictive ON logistics.locations;
CREATE POLICY interior_backend_restrictive ON logistics.locations AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (EXISTS(SELECT 1 FROM public.manufacturing_production_orders po WHERE po.tenant_id=locations.tenant_id AND public.interior_manufacturing_runtime_item_allowed(po.tenant_id,po.finished_good_item_id::UUID,locations.id))) WITH CHECK (EXISTS(SELECT 1 FROM public.manufacturing_production_orders po WHERE po.tenant_id=locations.tenant_id AND public.interior_manufacturing_runtime_item_allowed(po.tenant_id,po.finished_good_item_id::UUID,locations.id)));
GRANT SELECT ON logistics.items TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON logistics.items;
CREATE POLICY interior_backend_permissive ON logistics.items AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_item_allowed(tenant_id,id)) WITH CHECK (public.interior_manufacturing_runtime_item_allowed(tenant_id,id));
DROP POLICY IF EXISTS interior_backend_restrictive ON logistics.items;
CREATE POLICY interior_backend_restrictive ON logistics.items AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_item_allowed(tenant_id,id)) WITH CHECK (public.interior_manufacturing_runtime_item_allowed(tenant_id,id));
GRANT SELECT ON logistics.production_reservations TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON logistics.production_reservations;
CREATE POLICY interior_backend_permissive ON logistics.production_reservations AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id)) WITH CHECK (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id));
DROP POLICY IF EXISTS interior_backend_restrictive ON logistics.production_reservations;
CREATE POLICY interior_backend_restrictive ON logistics.production_reservations AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id)) WITH CHECK (public.interior_manufacturing_runtime_order_allowed(tenant_id,production_order_id));
GRANT SELECT ON logistics.interior_legacy_item_links TO bella_interior_manufacturing_runtime;
DROP POLICY IF EXISTS interior_backend_permissive ON logistics.interior_legacy_item_links;
CREATE POLICY interior_backend_permissive ON logistics.interior_legacy_item_links AS PERMISSIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_item_allowed(tenant_id,item_id,location_id)) WITH CHECK (public.interior_manufacturing_runtime_item_allowed(tenant_id,item_id,location_id));
DROP POLICY IF EXISTS interior_backend_restrictive ON logistics.interior_legacy_item_links;
CREATE POLICY interior_backend_restrictive ON logistics.interior_legacy_item_links AS RESTRICTIVE FOR ALL TO bella_interior_manufacturing_runtime USING (public.interior_manufacturing_runtime_item_allowed(tenant_id,item_id,location_id)) WITH CHECK (public.interior_manufacturing_runtime_item_allowed(tenant_id,item_id,location_id));

CREATE OR REPLACE FUNCTION public.logistics_read_interior_production_stock_balance(p_tenant UUID,p_item UUID,p_location UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_item RECORD;v_reserved NUMERIC;
BEGIN
 IF NOT public.interior_manufacturing_runtime_item_allowed(p_tenant,p_item,p_location) THEN
   RAISE EXCEPTION 'INTERIOR_MANUFACTURING_STOCK_DENIED' USING ERRCODE='42501';
 END IF;
 SELECT source.* INTO v_item FROM logistics.interior_legacy_item_links link
   JOIN public.inventory_items source ON source.tenant_id=link.tenant_id AND source.id=link.legacy_item_id
   WHERE link.tenant_id=p_tenant AND link.item_id=p_item AND link.location_id=p_location;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT COALESCE(sum(quantity-consumed_quantity),0) INTO v_reserved FROM logistics.production_reservations
   WHERE tenant_id=p_tenant AND item_id=p_item AND released_at IS NULL;
 RETURN jsonb_build_object('legacyItemId',v_item.id,'unit',v_item.unit,'onHand',v_item.stock_level,
   'allocated',v_reserved,'available',v_item.stock_level-v_reserved);
END $$;
REVOKE ALL ON FUNCTION public.logistics_read_interior_production_stock_balance(UUID,UUID,UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.logistics_read_interior_production_stock_balance(UUID,UUID,UUID),public.logistics_change_interior_legacy_stock(UUID,NUMERIC,NUMERIC,TEXT,TEXT,UUID) TO bella_interior_manufacturing_runtime;


CREATE OR REPLACE FUNCTION public.manufacturing_prepare_interior_execution_catalog(p_order UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_tenant UUID:=public.interior_actor_tenant();v_order RECORD;v_location RECORD;v_item RECORD;
BEGIN
 IF NOT public.interior_manufacturing_runtime_order_allowed(v_tenant,p_order) THEN RAISE EXCEPTION 'EXECUTION_CATALOG_DENIED' USING ERRCODE='42501'; END IF;
 SELECT po.*,rel.source_snapshot INTO v_order FROM public.manufacturing_production_orders po
   JOIN public.manufacturing_interior_releases rel ON rel.tenant_id=po.tenant_id AND rel.production_order_id=po.id
   WHERE po.tenant_id=v_tenant AND po.id=p_order;
 SELECT * INTO v_location FROM logistics.locations WHERE tenant_id=v_tenant AND id=(v_order.source_snapshot->>'warehouseId')::UUID AND status='ACTIVE';
 IF NOT FOUND THEN RAISE EXCEPTION 'EXECUTION_WAREHOUSE_REQUIRED' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM public.logistics_warehouse_bins WHERE id=v_location.id AND tenant_id<>v_tenant) THEN RAISE EXCEPTION 'EXECUTION_CATALOG_IDENTITY_CONFLICT' USING ERRCODE='23505'; END IF;
 INSERT INTO public.logistics_warehouse_bins(id,tenant_id,warehouse_id,bin_code,status)
   VALUES(v_location.id,v_tenant,v_location.id,v_location.location_code,'active') ON CONFLICT(id) DO NOTHING;
 FOR v_item IN SELECT i.* FROM logistics.items i WHERE i.tenant_id=v_tenant AND
   (i.id::TEXT=v_order.finished_good_item_id OR EXISTS(SELECT 1 FROM public.manufacturing_material_requirements m
     WHERE m.tenant_id=v_tenant AND m.production_order_id=p_order AND m.component_item_id=i.id::TEXT)) LOOP
   IF EXISTS(SELECT 1 FROM public.logistics_warehouse_skus WHERE id=v_item.id AND (tenant_id<>v_tenant OR sku_code<>v_item.sku_code)) THEN
     RAISE EXCEPTION 'EXECUTION_CATALOG_IDENTITY_CONFLICT' USING ERRCODE='23505'; END IF;
   INSERT INTO public.logistics_warehouse_skus(id,tenant_id,sku_code,description,uom,unit_cost,status)
     VALUES(v_item.id,v_tenant,v_item.sku_code,v_item.name,logistics.interior_item_source_unit(v_item.id,v_tenant),COALESCE(v_item.standard_cost,0),'active') ON CONFLICT(id) DO NOTHING;
 END LOOP;
 RETURN jsonb_build_object('warehouseBinId',v_location.id,'status','COMMITTED');
END $$;
REVOKE ALL ON FUNCTION public.manufacturing_prepare_interior_execution_catalog(UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.manufacturing_prepare_interior_execution_catalog(UUID) TO bella_interior_manufacturing_runtime;
GRANT SELECT ON public.logistics_warehouse_bins,public.logistics_warehouse_skus TO bella_interior_manufacturing_runtime;
CREATE POLICY interior_backend_catalog_bin ON public.logistics_warehouse_bins FOR SELECT TO bella_interior_manufacturing_runtime USING (
 EXISTS(SELECT 1 FROM public.manufacturing_production_orders po WHERE po.tenant_id=logistics_warehouse_bins.tenant_id AND public.interior_manufacturing_runtime_item_allowed(po.tenant_id,po.finished_good_item_id::UUID,logistics_warehouse_bins.warehouse_id::UUID)));
CREATE POLICY interior_backend_catalog_sku ON public.logistics_warehouse_skus FOR SELECT TO bella_interior_manufacturing_runtime USING(public.interior_manufacturing_runtime_item_allowed(tenant_id,id));
CREATE OR REPLACE FUNCTION public.interior_invalidate_manufacturing_execution()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_order UUID;v_project UUID;
BEGIN
 v_order:=CASE WHEN TG_TABLE_NAME='manufacturing_production_orders' THEN NEW.id ELSE NEW.production_order_id END;
 SELECT (source_snapshot #>> '{source,project_id}')::UUID INTO v_project FROM public.manufacturing_interior_releases WHERE tenant_id=NEW.tenant_id AND production_order_id=v_order;
 IF v_project IS NOT NULL THEN
   INSERT INTO public.interior_production_invalidations(tenant_id,project_id) VALUES(NEW.tenant_id,v_project)
     ON CONFLICT(project_id) DO UPDATE SET revision=interior_production_invalidations.revision+1;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.interior_invalidate_manufacturing_execution() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER interior_execution_order_invalidation AFTER UPDATE ON public.manufacturing_production_orders FOR EACH ROW EXECUTE FUNCTION public.interior_invalidate_manufacturing_execution();
CREATE TRIGGER interior_execution_progress_invalidation AFTER INSERT OR UPDATE ON public.manufacturing_operation_progress FOR EACH ROW EXECUTE FUNCTION public.interior_invalidate_manufacturing_execution();
CREATE TRIGGER interior_execution_record_invalidation AFTER INSERT ON public.manufacturing_production_executions FOR EACH ROW EXECUTE FUNCTION public.interior_invalidate_manufacturing_execution();

CREATE OR REPLACE FUNCTION public.logistics_change_interior_legacy_stock(
  p_item_id UUID,p_change NUMERIC,p_unit_price NUMERIC,p_notes TEXT,p_command_key TEXT,p_order_id UUID DEFAULT NULL
)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_tenant UUID := public.interior_actor_tenant();
  v_link RECORD; v_item RECORD; v_order RECORD; v_reservation RECORD;
  v_hash TEXT; v_existing RECORD; v_result JSONB;
  v_reserved NUMERIC; v_remaining NUMERIC; v_take NUMERIC; v_price NUMERIC;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'INVENTORY_ACTOR_REQUIRED' USING ERRCODE='42501'; END IF;
  IF v_tenant IS NULL THEN RETURN jsonb_build_object('handled',false); END IF;
  SELECT * INTO v_link FROM logistics.interior_legacy_item_links WHERE tenant_id=v_tenant AND legacy_item_id=p_item_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('handled',false); END IF;
  IF p_change IS NULL OR p_change=0 OR p_change::TEXT IN ('NaN','Infinity','-Infinity')
    OR length(COALESCE(p_command_key,'')) NOT BETWEEN 1 AND 160 OR length(COALESCE(p_notes,''))>2000
    OR (p_unit_price IS NOT NULL AND (p_unit_price<0 OR p_unit_price::TEXT IN ('NaN','Infinity','-Infinity'))) THEN
    RAISE EXCEPTION 'INVENTORY_MOVEMENT_INVALID' USING ERRCODE='22023';
  END IF;
  IF p_order_id IS NOT NULL THEN
    SELECT po.*, (release.source_snapshot #>> '{source,project_id}')::UUID AS project_id INTO v_order
    FROM public.manufacturing_production_orders po JOIN public.manufacturing_interior_releases release
      ON release.tenant_id=po.tenant_id AND release.production_order_id=po.id
    WHERE po.id=p_order_id AND po.tenant_id=v_tenant AND po.status IN ('released','in_progress') FOR SHARE OF po;
    IF NOT FOUND OR p_change>=0 OR NOT public.interior_has_permission('interior:production:update',v_tenant,v_order.project_id,NULL)
      OR NOT public.manufacturing_factory_access_allowed(v_tenant,v_order.factory_org_unit_id) THEN
      RAISE EXCEPTION 'INVENTORY_PRODUCTION_ISSUE_DENIED' USING ERRCODE='42501';
    END IF;
  ELSIF NOT public.interior_has_permission('interior:production:update',v_tenant,NULL,NULL) THEN
    RAISE EXCEPTION 'INVENTORY_MOVEMENT_DENIED' USING ERRCODE='42501';
  END IF;

  -- Lock the single existing stock source before inspecting reservations.
  SELECT * INTO v_item FROM public.inventory_items WHERE tenant_id=v_tenant AND id=p_item_id FOR UPDATE;
  IF NOT FOUND OR v_item.stock_level IS NULL OR v_item.stock_level<0 OR v_item.stock_level::TEXT IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'INVENTORY_SOURCE_NOT_FOUND' USING ERRCODE='23514'; END IF;
  v_hash := md5(jsonb_build_array(p_item_id,p_change,p_unit_price,p_notes,p_order_id)::TEXT);
  SELECT * INTO v_existing FROM logistics.interior_stock_commands
    WHERE tenant_id=v_tenant AND actor_id=auth.uid() AND command_key=p_command_key;
  IF FOUND THEN
    IF v_existing.payload_hash IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'INVENTORY_COMMAND_CONFLICT' USING ERRCODE='23505'; END IF;
    RETURN v_existing.result;
  END IF;

  IF p_order_id IS NOT NULL THEN
    v_remaining := -p_change;
    FOR v_reservation IN SELECT * FROM logistics.production_reservations
      WHERE tenant_id=v_tenant AND production_order_id=p_order_id AND item_id=v_link.item_id
        AND location_id=v_link.location_id AND released_at IS NULL AND consumed_quantity<quantity
      ORDER BY id FOR UPDATE LOOP
      v_take := least(v_remaining,v_reservation.quantity-v_reservation.consumed_quantity);
      UPDATE logistics.production_reservations SET consumed_quantity=consumed_quantity+v_take WHERE id=v_reservation.id;
      v_remaining := v_remaining-v_take;
      EXIT WHEN v_remaining=0;
    END LOOP;
    IF v_remaining>0 THEN RAISE EXCEPTION 'INVENTORY_ORDER_RESERVATION_SHORTAGE' USING ERRCODE='23514'; END IF;
  END IF;
  SELECT COALESCE(sum(quantity-consumed_quantity),0) INTO v_reserved FROM logistics.production_reservations
    WHERE tenant_id=v_tenant AND item_id=v_link.item_id AND released_at IS NULL;
  IF v_item.stock_level+p_change<0 OR v_item.stock_level+p_change<v_reserved THEN
    RAISE EXCEPTION 'INVENTORY_AVAILABLE_STOCK_SHORTAGE' USING ERRCODE='23514';
  END IF;
  v_price := v_item.price_per_unit;
  IF p_change>0 AND p_unit_price IS NOT NULL THEN
    v_price := (greatest(v_item.stock_level,0)*COALESCE(v_item.price_per_unit,0)+p_change*p_unit_price)/(greatest(v_item.stock_level,0)+p_change);
  END IF;
  UPDATE public.inventory_items SET stock_level=stock_level+p_change,price_per_unit=v_price WHERE id=p_item_id AND tenant_id=v_tenant;
  INSERT INTO public.inventory_logs(tenant_id,item_id,change_amount,reason,notes,created_by,accounting_metadata)
    VALUES(v_tenant,p_item_id,p_change,CASE WHEN p_order_id IS NOT NULL THEN 'production_consumption' WHEN p_change>0 THEN 'restock' ELSE 'session_consumption' END,
      p_notes,auth.uid(),jsonb_build_object('unit_price',CASE WHEN p_change>0 THEN COALESCE(p_unit_price,v_item.price_per_unit) ELSE v_item.price_per_unit END,
        'total_value',abs(p_change)*COALESCE(CASE WHEN p_change>0 THEN p_unit_price ELSE v_item.price_per_unit END,v_item.price_per_unit,0),
        'production_order_id',p_order_id));
  v_result := jsonb_build_object('handled',true,'newStock',v_item.stock_level+p_change,'itemId',p_item_id);
  INSERT INTO logistics.interior_stock_commands VALUES(v_tenant,auth.uid(),p_command_key,v_hash,v_result);
  IF p_order_id IS NOT NULL THEN
    INSERT INTO public.interior_production_invalidations(tenant_id,project_id) VALUES(v_tenant,v_order.project_id)
      ON CONFLICT(project_id) DO UPDATE SET revision=interior_production_invalidations.revision+1;
  END IF;
  RETURN v_result;
END $$;
CREATE OR REPLACE FUNCTION public.logistics_return_interior_production_material(
  p_project_id UUID,p_order_id UUID,p_item_id UUID,p_quantity NUMERIC,p_notes TEXT,p_command_key TEXT
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_tenant UUID:=public.interior_actor_tenant(); v_link RECORD; v_order RECORD;
  v_item RECORD; v_res RECORD; v_existing RECORD; v_hash TEXT; v_remaining NUMERIC;
  v_take NUMERIC; v_log UUID; v_result JSONB;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL OR NOT public.interior_has_permission('interior:production:update',v_tenant,p_project_id,NULL) THEN
    RAISE EXCEPTION 'INVENTORY_PRODUCTION_RETURN_DENIED' USING ERRCODE='42501';
  END IF;
  IF p_quantity IS NULL OR p_quantity<=0 OR p_quantity::TEXT IN ('NaN','Infinity','-Infinity')
    OR length(COALESCE(p_command_key,'')) NOT BETWEEN 1 AND 160 OR length(COALESCE(p_notes,''))>2000 THEN
    RAISE EXCEPTION 'INVENTORY_RETURN_INPUT_INVALID' USING ERRCODE='22023';
  END IF;
  SELECT po.* INTO v_order FROM public.manufacturing_production_orders po
    JOIN public.manufacturing_interior_releases r ON r.tenant_id=po.tenant_id AND r.production_order_id=po.id
    WHERE po.id=p_order_id AND po.tenant_id=v_tenant AND (r.source_snapshot #>> '{source,project_id}')::UUID=p_project_id
      AND public.manufacturing_factory_access_allowed(v_tenant,po.factory_org_unit_id) FOR SHARE OF po;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVENTORY_RETURN_ORDER_NOT_FOUND' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_link FROM logistics.interior_legacy_item_links WHERE tenant_id=v_tenant AND legacy_item_id=p_item_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVENTORY_RETURN_SOURCE_NOT_FOUND' USING ERRCODE='23514'; END IF;
  SELECT * INTO v_item FROM public.inventory_items WHERE tenant_id=v_tenant AND id=p_item_id FOR UPDATE;
  IF NOT FOUND OR v_item.stock_level IS NULL OR v_item.stock_level<0 OR v_item.stock_level::TEXT IN ('NaN','Infinity','-Infinity') THEN
    RAISE EXCEPTION 'INVENTORY_RETURN_SOURCE_INVALID' USING ERRCODE='23514';
  END IF;
  v_hash:=md5(jsonb_build_array('production_return',p_project_id,p_order_id,p_item_id,p_quantity,p_notes)::TEXT);
  SELECT * INTO v_existing FROM logistics.interior_stock_commands WHERE tenant_id=v_tenant AND actor_id=auth.uid() AND command_key=p_command_key;
  IF FOUND THEN
    IF v_existing.payload_hash IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'INVENTORY_COMMAND_CONFLICT' USING ERRCODE='23505'; END IF;
    RETURN v_existing.result;
  END IF;
  IF v_order.status NOT IN ('released','in_progress') THEN RAISE EXCEPTION 'INVENTORY_RETURN_ORDER_CLOSED' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM public.manufacturing_production_executions WHERE tenant_id=v_tenant AND production_order_id=p_order_id) THEN
    RAISE EXCEPTION 'INVENTORY_RETURN_EXECUTION_ALREADY_RECORDED' USING ERRCODE='23514';
  END IF;
  v_remaining:=p_quantity;
  FOR v_res IN SELECT * FROM logistics.production_reservations
    WHERE tenant_id=v_tenant AND production_order_id=p_order_id AND item_id=v_link.item_id AND location_id=v_link.location_id
      AND released_at IS NULL AND consumed_quantity>0 ORDER BY id FOR UPDATE LOOP
    v_take:=least(v_remaining,v_res.consumed_quantity);
    UPDATE logistics.production_reservations SET consumed_quantity=consumed_quantity-v_take WHERE id=v_res.id AND tenant_id=v_tenant;
    v_remaining:=v_remaining-v_take;
    EXIT WHEN v_remaining=0;
  END LOOP;
  IF v_remaining>0 THEN RAISE EXCEPTION 'INVENTORY_RETURN_EXCEEDS_ISSUED' USING ERRCODE='23514'; END IF;
  UPDATE public.inventory_items SET stock_level=stock_level+p_quantity WHERE id=p_item_id AND tenant_id=v_tenant;
  INSERT INTO public.inventory_logs(tenant_id,item_id,change_amount,reason,notes,created_by,accounting_metadata)
    VALUES(v_tenant,p_item_id,p_quantity,'production_return',p_notes,auth.uid(),jsonb_build_object(
      'production_order_id',p_order_id,'unit_price',v_item.price_per_unit,'total_value',p_quantity*COALESCE(v_item.price_per_unit,0))) RETURNING id INTO v_log;
  v_result:=jsonb_build_object('handled',true,'newStock',v_item.stock_level+p_quantity,'itemId',p_item_id,'movementId',v_log);
  INSERT INTO logistics.interior_stock_commands VALUES(v_tenant,auth.uid(),p_command_key,v_hash,v_result);
  INSERT INTO public.interior_production_invalidations(tenant_id,project_id) VALUES(v_tenant,p_project_id)
    ON CONFLICT(project_id) DO UPDATE SET revision=interior_production_invalidations.revision+1;
  RETURN v_result;
END $$;

CREATE OR REPLACE FUNCTION public.interior_release_completed_production_reservations()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_res RECORD;v_remaining NUMERIC;
BEGIN
 IF NEW.status='completed' AND OLD.status<>'completed' AND EXISTS(SELECT 1 FROM public.manufacturing_interior_releases WHERE tenant_id=NEW.tenant_id AND production_order_id=NEW.id) THEN
   FOR v_res IN SELECT * FROM logistics.production_reservations WHERE tenant_id=NEW.tenant_id AND production_order_id=NEW.id AND released_at IS NULL ORDER BY item_id,id FOR UPDATE LOOP
     v_remaining:=v_res.quantity-v_res.consumed_quantity;
     IF NOT EXISTS(SELECT 1 FROM logistics.interior_legacy_item_links l WHERE l.tenant_id=NEW.tenant_id AND l.item_id=v_res.item_id) AND v_remaining>0 THEN
       UPDATE logistics.inventory SET quantity_reserved=quantity_reserved-v_remaining
         WHERE tenant_id=NEW.tenant_id AND item_id=v_res.item_id AND location_id=v_res.location_id
           AND lot_number IS NOT DISTINCT FROM v_res.lot_number AND serial_number IS NOT DISTINCT FROM v_res.serial_number AND quantity_reserved>=v_remaining;
       IF NOT FOUND THEN RAISE EXCEPTION 'PRODUCTION_RESERVATION_BALANCE_MISMATCH' USING ERRCODE='23514'; END IF;
     END IF;
     UPDATE logistics.production_reservations SET released_at=now() WHERE id=v_res.id AND tenant_id=NEW.tenant_id;
   END LOOP;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.interior_release_completed_production_reservations() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER interior_complete_release_reservations AFTER UPDATE OF status ON public.manufacturing_production_orders
 FOR EACH ROW EXECUTE FUNCTION public.interior_release_completed_production_reservations();

COMMIT;
