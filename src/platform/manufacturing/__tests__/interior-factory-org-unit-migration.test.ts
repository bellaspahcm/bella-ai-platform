import { readFileSync } from 'fs';
import path from 'path';

const migrationPath = path.resolve(
  __dirname,
  '../../../../supabase/migrations/20261202150828_interior_factory_org_unit_type.sql'
);

const migrationSql = readFileSync(migrationPath, 'utf8');

describe('Manufacturing factory org unit type migration', () => {
  it('adds factory while preserving every existing org unit type', () => {
    for (const unitType of [
      'company',
      'region',
      'branch',
      'department',
      'team',
      'project',
      'task_force',
      'committee',
      'factory',
    ]) {
      expect(migrationSql).toContain(`'${unitType}'`);
    }
  });

  it('keeps the new constraint not-valid for historical rows and replaces the old constraint transactionally', () => {
    const addIndex = migrationSql.indexOf('ADD CONSTRAINT org_units_unit_type_factory_check');
    const dropIndex = migrationSql.indexOf('DROP CONSTRAINT org_units_unit_type_check');
    const renameIndex = migrationSql.indexOf(
      'RENAME CONSTRAINT org_units_unit_type_factory_check TO org_units_unit_type_check'
    );

    expect(addIndex).toBeGreaterThan(-1);
    expect(migrationSql.slice(addIndex, dropIndex)).toContain('NOT VALID');
    expect(dropIndex).toBeGreaterThan(addIndex);
    expect(renameIndex).toBeGreaterThan(dropIndex);
    expect(migrationSql).toMatch(/BEGIN;[\s\S]*COMMIT;\s*$/);
  });

  it('does not seed facility, inventory, or access records', () => {
    expect(migrationSql).not.toMatch(/INSERT\s+INTO/i);
    expect(migrationSql).not.toMatch(/UPDATE\s+/i);
    expect(migrationSql).not.toContain('manufacturing_inventory');
  });
});
