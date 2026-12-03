import { readFileSync } from 'fs';
import path from 'path';

const migrationPath = path.resolve(
  __dirname,
  '../../../../supabase/migrations/20261202152601_interior_manufacturing_bom_scoped_persistence.sql',
);
const migrationSql = readFileSync(migrationPath, 'utf8');

describe('Interior Manufacturing BOM scoped persistence migration', () => {
  it('keeps the Manufacturing BOM linked to a same-tenant Interior project, approved BOQ line, design, finished good, and factory', () => {
    for (const source of [
      'project_id UUID NOT NULL',
      'boq_id UUID NOT NULL',
      'boq_item_id UUID NOT NULL',
      'design_revision_id UUID NOT NULL',
      'finished_good_item_id UUID NOT NULL REFERENCES logistics.items(id)',
      'factory_org_unit_id UUID NOT NULL',
      'manufacturing_bom_revision_id UUID NOT NULL',
      "b.status IN ('approved', 'locked_for_contract')",
      "r.status = 'approved'",
      "factory.unit_type = 'factory'",
    ]) expect(migrationSql).toContain(source);
  });

  it('blocks direct writes to the linkage/idempotency tables and scopes Manufacturing BOM access through Interior permissions', () => {
    expect(migrationSql).toContain('ALTER TABLE public.interior_manufacturing_bom_links ENABLE ROW LEVEL SECURITY');
    expect(migrationSql).toContain('ALTER TABLE public.interior_manufacturing_bom_commands ENABLE ROW LEVEL SECURITY');
    expect(migrationSql).toMatch(/REVOKE ALL ON public\.interior_manufacturing_bom_links FROM PUBLIC, anon, authenticated, service_role/);
    expect(migrationSql).toMatch(/REVOKE ALL ON public\.interior_manufacturing_bom_commands FROM PUBLIC, anon, authenticated, service_role/);
    expect(migrationSql).toContain('CREATE POLICY interior_manufacturing_bom_revision_interior_scope');
    expect(migrationSql).toContain('CREATE POLICY interior_manufacturing_bom_components_interior_scope');
  });

  it('fails closed for direct Interior production-order and inventory-requirement access until the adapter is safe', () => {
    expect(migrationSql).toContain('interior_manufacturing_direct_order_access_blocked');
    for (const policy of [
      'interior_manufacturing_orders_block_direct_access',
      'interior_manufacturing_order_lines_block_direct_access',
      'interior_manufacturing_requirements_block_direct_access',
      'interior_manufacturing_command_log_block_direct_access',
    ]) expect(migrationSql).toContain(policy);
    expect(migrationSql).toContain("tenant.product_key = 'bella_interior'");
  });

  it('requires real active Logistics goods and rejects BOM changes after approval', () => {
    expect(migrationSql).toContain("finished_good.type IN ('GOODS', 'KIT', 'BUNDLE')");
    expect(migrationSql).toContain("item.status = 'ACTIVE'");
    expect(migrationSql).toContain("lower(btrim(finished_good.category)) = 'finished_good'");
    expect(migrationSql).toContain("lower(btrim(item.category)) IN ('raw_material', 'component', 'packaging', 'consumable')");
    expect(migrationSql).toContain("'finishedGoods', COALESCE");
    expect(migrationSql).toContain("IF OLD.status IN ('approved', 'archived') THEN");
    expect(migrationSql).toContain('MANUFACTURING_BOM_COMPONENTS_IMMUTABLE');
    expect(migrationSql).toContain("v_quantity::TEXT IN ('NaN', 'Infinity', '-Infinity')");
  });

  it('uses idempotency and never fabricates inventory, master items, or facility rows', () => {
    expect(migrationSql).toContain('uq_interior_manufacturing_bom_command');
    expect(migrationSql).toContain('pg_advisory_xact_lock');
    expect(migrationSql).not.toMatch(/INSERT\s+INTO\s+logistics\.(items|inventory|locations)/i);
    expect(migrationSql).not.toMatch(/INSERT\s+INTO\s+public\.org_units/i);
  });
});
