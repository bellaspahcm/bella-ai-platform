import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const sql = readFileSync(join(root, 'supabase/migrations/20261211140000_interior_workshop_payment_gate_exceptions.sql'), 'utf8')
  .replace(/\r\n/g, '\n');
const alignment = readFileSync(join(root, 'supabase/migrations/20261212150000_interior_workshop_release_evidence_alignment.sql'), 'utf8')
  .replace(/\r\n/g, '\n');

describe('Interior workshop payment gate migrations', () => {
  it('keeps exception rows closed and exposes only scoped approval RPCs', () => {
    expect(sql).toContain('ALTER TABLE public.interior_workshop_payment_exceptions ENABLE ROW LEVEL SECURITY');
    expect(sql).toMatch(/REVOKE ALL ON public\.interior_workshop_payment_exceptions FROM PUBLIC,anon,authenticated,service_role/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.interior_workshop_payment_gate_snapshot\(uuid,uuid,uuid,uuid,uuid\)\s+FROM PUBLIC,anon,authenticated,service_role/);
    expect(sql).toContain("interior_has_permission('interior:approval:submit'");
    expect(sql).toContain("interior_has_permission('interior:approval:decide'");
    expect(sql).toContain('INTERIOR_APPROVAL_SEPARATION_OF_DUTIES');
  });

  it('binds exceptions to the current release and consumes them once', () => {
    expect(sql).toContain('INTERIOR_PAYMENT_GATE_EXCEPTION_REQUIRED');
    expect(sql).toContain('consumed_idempotency_key=p_idempotency_key');
    expect(sql).toContain('manufacturing_release_interior_item_unchecked(');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.manufacturing_release_interior_item_unchecked');
    expect(sql).toContain('FROM public.interior_payment_milestones');
    expect(sql).toContain('FROM public.interior_payment_transactions');
    expect(sql).toContain('v_paid>=v_first.amount');
    expect(sql).not.toMatch(/0\.5\s*\*|50\s*%|0\.50/);
  });

  it('preserves internal sign-off proof and BOQ snapshot sealing as separate source evidence', () => {
    expect(alignment).toContain('snapshot_sealed_at = v_sealed_at');
    expect(alignment).toContain('interior_contract_internal_signoffs');
    expect(alignment).toContain('signature_sha256_hash');
    expect(alignment).toContain('MANUFACTURING_BOQ_SNAPSHOT_UNSEALED');
    expect(alignment).toContain('GRANT EXECUTE ON FUNCTION public.interior_lock_boq_for_contract(uuid) TO authenticated');
  });
});
