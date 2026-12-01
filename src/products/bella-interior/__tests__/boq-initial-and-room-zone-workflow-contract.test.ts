import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('Bella Interior initial BOQ and room zone workflow DB contract', () => {
  const migrationPath = join(
    process.cwd(),
    'supabase/migrations/20261201161835_bella_interior_boq_draft_and_room_zone_workflows.sql'
  );
  const correctionPath = join(
    process.cwd(),
    'supabase/migrations/20261201163412_bella_interior_room_zone_optional_takeoff_history.sql'
  );
  let sql: string;
  let correctionSql: string;

  beforeAll(() => {
    sql = readFileSync(migrationPath, 'utf8').replace(/\s+/g, '').toLowerCase();
    correctionSql = readFileSync(correctionPath, 'utf8').replace(/\s+/g, '').toLowerCase();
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

  it('keeps takeoff history protected when its canonical table exists and tolerates profiles without it', () => {
    expect(correctionSql).toContain("securitydefinersetsearch_path=''");
    expect(correctionSql).toContain("interior_has_permission('interior:design:update',v_tenant,p_project_id,null)");
    expect(correctionSql).toContain('wherez.id=p_zone_idandz.tenant_id=v_tenantandz.project_id=p_project_idforupdate');
    expect(correctionSql).toContain("pg_catalog.to_regclass('public.interior_takeoff_components')isnotnull");
    expect(correctionSql).toContain(
      "execute'selectexists(select1frompublic.interior_takeoff_componentscwherec.room_zone_id=$1)'intov_zone_in_useusingp_zone_id;"
    );
    expect(correctionSql).toContain(
      'revokeallonfunctionpublic.interior_delete_project_room_zone(uuid,uuid)frompublic,anon,authenticated,service_role;'
    );
    expect(correctionSql).toContain(
      'grantexecuteonfunctionpublic.interior_delete_project_room_zone(uuid,uuid)toauthenticated;'
    );
    expect(correctionSql).toContain(
      "v_tenant,'interior_project_room_zones',p_zone_id,'delete',to_jsonb(v_zone),null,v_actor,statement_timestamp()"
    );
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
