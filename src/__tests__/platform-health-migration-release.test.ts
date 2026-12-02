export {};

const { decideMigrationAction, EXPECTED_VERSION } = require('../../scripts/apply-platform-health-probe-migration.cjs');

describe('Production release ledger boundary', () => {
  it('recognizes the content-verified Interior alias while rejecting unknown versions and absent canonical files', () => {
    const local = [EXPECTED_VERSION, '20261201163412'];
    expect(decideMigrationAction(local, [EXPECTED_VERSION, '20261201222033'])).toBe('already-applied');
    expect(() => decideMigrationAction(local, [EXPECTED_VERSION, '20261201222034']))
      .toThrow('versions missing from Git');
    expect(() => decideMigrationAction([EXPECTED_VERSION], [EXPECTED_VERSION, '20261201222033']))
      .toThrow('versions missing from Git');
  });
});
