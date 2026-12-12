import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const runner = readFileSync(join(root, 'scripts/apply-interior-workshop-release-migrations.cjs'), 'utf8');
const workflow = readFileSync(join(root, '.github/workflows/deploy-production.yml'), 'utf8');

describe('Interior workshop Production migration pins', () => {
  it('pins the separately approved identity migration and exact atomic payment-gate pair', () => {
    const expected = [
      ['20261212160000_interior_manufacturing_boq_finished_good_identity.sql', 'B00B502999797B419BFD10B384F6F1E42DFE8A9BFF5FD9309ABAB90432806A04'],
      ['20261212170000_interior_contract_payment_readback.sql', 'E65B530D136E4864BAA3AD3D8B1C2FA5307391D2DCFB05E14714B0147596F977'],
      ['20261212180000_interior_workshop_payment_gate_exceptions.sql', '79A7A24B19397F295439316F99DD0ED4DEE92CEA4F6FF980E5F94075D7D7DE7E'],
    ] as const;

    for (const [file, hash] of expected) {
      const bytes = readFileSync(join(root, 'supabase/migrations', file));
      expect(createHash('sha256').update(bytes).digest('hex').toUpperCase()).toBe(hash);
      expect(runner).toContain(file);
      expect(runner).toContain(hash);
    }

    expect(runner).toContain("version: '20261212170000'");
    expect(runner).toContain("version: '20261212180000'");
    expect(runner).toContain('await applyGroup(client, PAYMENT_GATE_MIGRATIONS, paymentSources, verifyPaymentGateMigrations)');
    expect(runner).toContain('PARTIAL_APPROVED_MIGRATION_GROUP');
    expect(runner).toContain('RELEASE_SHA_INVALID');
    expect(runner).toContain('PRODUCTION_DATABASE_OWNER_REQUIRED');
  });

  it('runs the pinned migration runner after verified backup and before ledger verification', () => {
    const backup = workflow.indexOf('Upload verified pre-migration Production backup');
    const apply = workflow.indexOf('Apply only reviewed Interior workshop release migrations');
    const ledger = workflow.indexOf('Verify Production migration ledger');
    expect(backup).toBeGreaterThan(-1);
    expect(apply).toBeGreaterThan(backup);
    expect(ledger).toBeGreaterThan(apply);
    expect(workflow).toContain('node scripts/apply-interior-workshop-release-migrations.cjs');
  });
});
