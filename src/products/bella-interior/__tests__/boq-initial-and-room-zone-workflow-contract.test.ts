import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('Bella Interior initial BOQ and room zone workflow DB contract', () => {
  const migrationPath = join(
    process.cwd(),
    'supabase/migrations/20261201161835_bella_interior_boq_draft_and_room_zone_workflows.sql'
  );
  let sql: string;

  beforeAll(() => {
    sql = readFileSync(migrationPath, 'utf8').replace(/\s+/g, '').toLowerCase();
  });

  it('creates only a tenant-authorized draft linked to the active approved revision and its drawing', () => {
    expect(sql).toContain("interior_has_permission('interior:boq:create',v_tenant,p_project_id,null)");
    expect(sql).toContain('v_project.active_approved_revision_id');
    expect(sql).toContain("'approved_design_revision_required'");
    expect(sql).toContain("'approved_technical_drawing_required'");
    expect(sql).toContain("v_project.active_approved_revision_id,v_boq_number,1,'draft',0,0,0,0,v_actor_name,v_actor,statement_timestamp()");
    expect(sql).toContain("'boq_already_exists'");
    expect(sql).toContain("'insert',null,jsonb_build_object(");
  });

  it('creates and audits room zones only with project-scoped design create permission', () => {
    expect(sql).toContain("interior_has_permission('interior:design:create',v_tenant,p_project_id,null)");
    expect(sql).toContain('forupdate');
    expect(sql).toContain('lower(btrim(z.name))=lower(btrim(p_name))');
    expect(sql).toContain("'room_zone_name_already_exists'");
    expect(sql).toContain("'interior_project_room_zones',v_zone_id,'insert'");
  });

  it('deletes only unused room zones with project-scoped design update permission', () => {
    expect(sql).toContain("interior_has_permission('interior:design:update',v_tenant,p_project_id,null)");
    expect(sql).toContain("'room_zone_in_use'");
    expect(sql).toContain('interior_boq_itemsiwherei.room_zone_id=p_zone_id');
    expect(sql).toContain('interior_design_assetsawherea.room_zone_id=p_zone_id');
    expect(sql).toContain('interior_takeoff_componentscwherec.room_zone_id=p_zone_id');
    expect(sql).toContain("'interior_project_room_zones',p_zone_id,'delete'");
  });

  it('keeps all three security definer RPCs restricted to authenticated actors', () => {
    expect(sql.match(/securitydefinersetsearch_path=''/g)).toHaveLength(3);
    expect(sql).toContain('revokeallonfunctionpublic.interior_create_boq_draft(uuid)frompublic,anon,authenticated,service_role;');
    expect(sql).toContain('revokeallonfunctionpublic.interior_create_project_room_zone(uuid,text)frompublic,anon,authenticated,service_role;');
    expect(sql).toContain('revokeallonfunctionpublic.interior_delete_project_room_zone(uuid,uuid)frompublic,anon,authenticated,service_role;');
    expect(sql).toContain('grantexecuteonfunctionpublic.interior_create_boq_draft(uuid)toauthenticated;');
    expect(sql).toContain('grantexecuteonfunctionpublic.interior_create_project_room_zone(uuid,text)toauthenticated;');
    expect(sql).toContain('grantexecuteonfunctionpublic.interior_delete_project_room_zone(uuid,uuid)toauthenticated;');
  });
});
