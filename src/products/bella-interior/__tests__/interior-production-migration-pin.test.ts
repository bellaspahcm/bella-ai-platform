import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const runner = readFileSync(join(root, 'scripts/apply-interior-workshop-release-migrations.cjs'), 'utf8');
const workflow = readFileSync(join(root, '.github/workflows/deploy-production.yml'), 'utf8');

describe('Interior workshop identity Production migration pin', () => {
  it('pins the approved finished-good identity artifact exactly', () => {
    const file = '20261212160000_interior_manufacturing_boq_finished_good_identity.sql';
    const expectedSha = 'B00B502999797B419BFD10B384F6F1E42DFE8A9BFF5FD9309ABAB90432806A04';
    const bytes = readFileSync(join(root, 'supabase/migrations', file));

    expect(createHash('sha256').update(bytes).digest('hex').toUpperCase()).toBe(expectedSha);
    expect(runner).toContain(file);
    expect(runner).toContain(expectedSha);
    expect(runner).toContain('PROTECTED_MAIN_WORKFLOW_REQUIRED');
    expect(runner).toContain('PRODUCTION_DATABASE_OWNER_REQUIRED');
    expect(runner).toContain('IDENTITY_TRIGGER_READBACK_FAILED');
  });

  it('pins the approved unit-alignment migration artifact exactly', () => {
    const file = '20261213030000_interior_workshop_release_unit_alignment.sql';
    const expectedSha = 'CA425286EE1DCB68780819F2C5EA50AC2B474684CCFB3628363313D9514E5F02';
    const bytes = readFileSync(join(root, 'supabase/migrations', file));

    expect(createHash('sha256').update(bytes).digest('hex').toUpperCase()).toBe(expectedSha);
    expect(runner).toContain(file);
    expect(runner).toContain(expectedSha);
    expect(runner).toContain('UNIT_ALIGNMENT_RPC_READBACK_FAILED');
  });

  it('pins the approved BOQ one-time snapshot seal migration artifact exactly', () => {
    const file = '20261213040000_interior_boq_one_time_snapshot_seal.sql';
    const expectedSha = 'CE7D97FC1C528A3DA3C6C4BA67A365AB58EC13B545773F5CCBCF79C0220BACD3';
    const bytes = readFileSync(join(root, 'supabase/migrations', file));

    expect(createHash('sha256').update(bytes).digest('hex').toUpperCase()).toBe(expectedSha);
    expect(runner).toContain(file);
    expect(runner).toContain(expectedSha);
    expect(runner).toContain('BOQ_ONE_TIME_SEAL_READBACK_FAILED');
  });

  it('pins the approved BOQ restore-approved-seal migration artifact exactly', () => {
    const file = '20261213050000_interior_restore_approved_boq_snapshot_seal.sql';
    const expectedSha = '2D236F9A4488B5F4B282DC5999B33E98A79DC792698ABA14C586999B8501D4C2';
    const bytes = readFileSync(join(root, 'supabase/migrations', file));

    expect(createHash('sha256').update(bytes).digest('hex').toUpperCase()).toBe(expectedSha);
    expect(runner).toContain(file);
    expect(runner).toContain(expectedSha);
    expect(runner).toContain('BOQ_RESTORE_APPROVED_SEAL_READBACK_FAILED');
  });

  it('pins the approved fix-sealed-snapshot-check migration artifact exactly', () => {
    const file = '20261213060000_interior_fix_sealed_snapshot_check.sql';
    const expectedSha = '1BBE54A60E9FBD6BCCCF742A0F85A47F72D2742EF72C2250492D349099475051';
    const bytes = readFileSync(join(root, 'supabase/migrations', file));

    expect(createHash('sha256').update(bytes).digest('hex').toUpperCase()).toBe(expectedSha);
    expect(runner).toContain(file);
    expect(runner).toContain(expectedSha);
    expect(runner).toContain('FIX_SEALED_SNAPSHOT_CHECK_READBACK_FAILED');
  });
  it('runs after the reviewed payment/TT99 group and before migration-ledger verification without creating a backup', () => {
    const payment = workflow.indexOf('node scripts/apply-interior-payment-tt99-migrations.cjs');
    const identity = workflow.indexOf('node scripts/apply-interior-workshop-release-migrations.cjs');
    const ledger = workflow.indexOf('npm run db:migration:check');

    expect(payment).toBeGreaterThan(-1);
    expect(identity).toBeGreaterThan(payment);
    expect(ledger).toBeGreaterThan(identity);
    expect(workflow).not.toContain('pg_dump');
    expect(workflow).not.toContain('Create and verify pre-migration Production backup');
  });
});
