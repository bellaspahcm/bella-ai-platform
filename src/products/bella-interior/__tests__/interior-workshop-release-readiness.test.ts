import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const sql = readFileSync(join(process.cwd(), 'supabase/migrations/20261212160000_interior_manufacturing_boq_finished_good_identity.sql'), 'utf8')
  .replace(/\r\n/g, '\n');

describe('Interior manufacturing release identity guards', () => {
  it('checks finished-good identity against the persisted BOQ item and active logistics item', () => {
    expect(sql).toContain('public.interior_bom_finished_good_matches_source');
    expect(sql).toContain('finished_good.status = \'ACTIVE\'');
    expect(sql).toContain("finished_good.type IN ('GOODS', 'KIT', 'BUNDLE')");
    expect(sql).toContain("lower(btrim(finished_good.category)) = 'finished_good'");
    expect(sql).toContain('boq_item.id = p_boq_item_id');
    expect(sql).toContain('translate(');
  });

  it('validates design assets and customer-approved addenda before release persistence', () => {
    expect(sql).toContain('trg_interior_bom_finished_good_identity');
    expect(sql).toContain('trg_manufacturing_interior_release_identity');
    expect(sql).toContain('MANUFACTURING_FINISHED_GOOD_SOURCE_MISMATCH');
    expect(sql).toContain('MANUFACTURING_INTERIOR_DESIGN_ASSETS_REQUIRED');
    expect(sql).toContain('MANUFACTURING_INTERIOR_ADDENDUM_EVIDENCE_REQUIRED');
    expect(sql).toContain('signature_sha256_hash');
  });

  it('keeps guard functions private to database triggers', () => {
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.interior_bom_finished_good_matches_source\([\s\S]*?FROM PUBLIC, anon, authenticated, service_role/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.interior_guard_bom_finished_good_identity\(\)[\s\S]*?FROM PUBLIC, anon, authenticated, service_role/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.interior_guard_manufacturing_release_identity\(\)[\s\S]*?FROM PUBLIC, anon, authenticated, service_role/);
  });
});
