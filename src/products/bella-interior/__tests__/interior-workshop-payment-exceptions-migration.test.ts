import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const sql = readFileSync(join(process.cwd(), 'supabase/migrations/20261212180000_interior_workshop_payment_gate_exceptions.sql'), 'utf8')
  .replace(/\r\n/g, '\n');

describe('Interior workshop payment exception migration', () => {
  it('keeps exception records private and exposes only scoped, authenticated RPCs', () => {
    expect(sql).toContain('ALTER TABLE public.interior_workshop_payment_exceptions ENABLE ROW LEVEL SECURITY');
    expect(sql).toMatch(/REVOKE ALL ON public\.interior_workshop_payment_exceptions FROM PUBLIC,anon,authenticated,service_role/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.interior_workshop_payment_gate_snapshot\(uuid,uuid,uuid,uuid,uuid\)\s+FROM PUBLIC,anon,authenticated,service_role/);
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.interior_read_workshop_payment_gate');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.interior_request_workshop_payment_exception');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.interior_decide_workshop_payment_exception');
    expect(sql).toContain('interior:approval:submit');
    expect(sql).toContain('interior:approval:decide');
    expect(sql).toContain("':interior-payment-exception:'");
  });

  it('binds request, decision, and single-use consumption to the same tenant/project/contract/BOM/workshop/warehouse', () => {
    for (const source of ['tenant_id=v_tenant', 'project_id=p_project_id', 'contract_id=p_contract_id',
      'bom_revision_id=p_bom_revision_id', 'factory_id=p_factory_id', 'source_location_id=p_source_location_id']) {
      expect(sql).toContain(source);
    }
    expect(sql).toContain('interior_actor_is_scoped_owner_admin');
    expect(sql).toContain('INTERIOR_APPROVAL_SEPARATION_OF_DUTIES');
    expect(sql).toContain('consumed_idempotency_key=p_idempotency_key');
    expect(sql).toContain('INTERIOR_PAYMENT_EXCEPTION_CONSUMPTION_CONFLICT');
    expect(sql).toContain('INTERIOR_WORKSHOP_PAYMENT_EXCEPTION_REQUESTED');
    expect(sql).toContain('INTERIOR_WORKSHOP_PAYMENT_EXCEPTION_CONSUMED');
  });

  it('preserves all production checks through the existing atomic release operation', () => {
    expect(sql).toContain('interior_workshop_payment_gate_snapshot');
    expect(sql).toContain('INTERIOR_PAYMENT_GATE_EXCEPTION_REQUIRED');
    expect(sql).toContain('manufacturing_release_interior_item_unchecked(');
    expect(sql).toContain('INTERIOR_PAYMENT_EXCEPTION_IDEMPOTENCY_CONFLICT');
    expect(sql).toContain('pg_advisory_xact_lock(hashtextextended(v_tenant::text || \':interior-production\',0))');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.manufacturing_release_interior_item_unchecked');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.manufacturing_release_interior_item(uuid,uuid,uuid,uuid,uuid,text) TO authenticated');
  });

  it('derives the threshold from the signed contract schedule and posted receipt rows, with no default percentage', () => {
    expect(sql).toContain('FROM public.interior_payment_milestones m');
    expect(sql).toContain('FROM public.interior_payment_transactions t');
    expect(sql).toContain('v_paid>=v_first.amount');
    expect(sql).not.toMatch(/0\.5\s*\*|50\s*%|0\.50/);
  });
});
