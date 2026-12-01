import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('Interior BOQ Approval Audit Action Contract', () => {
  const migrationPath = join(
    process.cwd(),
    'supabase/migrations/20261201155345_bella_interior_boq_approval_requires_technical_drawing.sql'
  );
  let migrationSql: string;

  beforeAll(() => {
    migrationSql = readFileSync(migrationPath, 'utf8')
      .replace(/\r\n/g, '\n')
      .replace(/\s+/g, '')
      .toLowerCase();
  });

  it('defines canonical audit action UPDATE satisfying audit_logs_action_check', () => {
    // Check that BOQ approval uses canonical 'UPDATE' action
    expect(migrationSql).toContain(
      "values(v_tenant,'interior_boqs',v_boq.id,'update',to_jsonb(v_boq),"
    );

    // Verify non-canonical actions are NOT used
    expect(migrationSql).not.toContain(
      "values(v_tenant,'interior_boqs',v_boq.id,'approve',"
    );
  });

  it('preserves Four-Eyes principle preventing BOQ creator from self-approving', () => {
    expect(migrationSql).toContain(
      "ifv_boq.statusnotin('draft','under_review','review')orv_boq.prepared_by_user_idisnullorv_boq.prepared_by_user_id=v_actorthen"
    );
    expect(migrationSql).toContain(
      "returnqueryselect'denied'::text,'boq_creator_cannot_approve_or_state_not_approvable'::text,null::uuid;"
    );
  });

  it('preserves scoped permission check interior:boq:approve', () => {
    expect(migrationSql).toContain(
      "ifnotpublic.interior_has_permission('interior:boq:approve',v_tenant,v_boq.project_id,null)then"
    );
    expect(migrationSql).toContain(
      "returnqueryselect'denied'::text,'boq_approval_permission_required'::text,null::uuid;"
    );
  });

  it('preserves Lineage invariant requiring approved design revision', () => {
    expect(migrationSql).toContain(
      "ifnotexists(select1frompublic.interior_design_revisionsrwherer.id=v_boq.design_revision_idandr.project_id=v_boq.project_idandr.tenant_id=v_tenantandr.status='approved')then"
    );
    expect(migrationSql).toContain(
      "returnqueryselect'denied'::text,'approved_design_revision_required'::text,null::uuid;"
    );
  });

  it('requires a persisted technical drawing on the approved revision before BOQ approval', () => {
    expect(migrationSql).toContain("'approved_technical_drawing_required'");
    expect(migrationSql).toContain('frompublic.interior_design_assetsa');
    expect(migrationSql).toContain("andnullif(btrim(a.file_url),'')isnotnull");
    expect(migrationSql).toContain("'technical_2d','cad_dwg','pdf_drawing','technical_drawing'");
  });

  it('updates BOQ status to approved with approved_by_user_id and updated_at', () => {
    expect(migrationSql).toContain(
      "updatepublic.interior_boqssetstatus='approved',approved_by_user_id=v_actor,updated_at=statement_timestamp()"
    );
  });

  it('grants execute permissions to authenticated role and revokes from public/anon', () => {
    expect(migrationSql).toContain(
      'revokeallonfunctionpublic.interior_approve_boq(uuid)frompublic,anon,authenticated,service_role;'
    );
    expect(migrationSql).toContain(
      'grantexecuteonfunctionpublic.interior_approve_boq(uuid)toauthenticated;'
    );
  });

  it('enforces SECURITY DEFINER and search_path empty for defensive isolation', () => {
    expect(migrationSql).toContain(
      "languageplpgsqlvolatilesecuritydefinersetsearch_path=''"
    );
  });
});
