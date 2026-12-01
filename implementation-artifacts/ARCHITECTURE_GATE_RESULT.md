# Architecture Gate — Bella Interior workflow remediation

**Decision: PASS**  
**Scope:** Product-local repair of audit findings F-01–F-14 from the read-only audit at release `07c62360759539bfa138560c5613588e6a8de068`.  
**Implementation status:** In progress on the approved bounded Product scope. Bounded semantic holds remain as described below.

## Product Manifest and capability scope

Bella Interior owns project delivery from customer/project intake through design/revision, BOQ/contract, payment/accounting, production/inventory, installation, QC/handover, warranty, and reports. This change repairs existing views and workflows in those capabilities; it introduces no new vertical, shared platform service, or business process.

## Business truth and ownership

- Interior project, schedule, BOQ, design, production, inventory, installation, QC, and warranty data remain owned by Bella Interior's Product schemas/RPCs, subject to their existing tenant, actor, and project scopes.
- Contract amount, payment milestones, receipts, and accounting ledger retain their existing owning contracts. No amount is recomputed or written to resolve the observed discrepancy without an approved business rule.
- Tenant identity and authorization are established by the existing server context / authorization functions. Database RLS remains the final boundary for direct PostgREST access.
- Existing public Product-to-platform contracts are reused; no Platform/Core kernel or public contract change is proposed.

## Contract dependency map

`Interior UI → existing Interior API/routes → existing Product services and RPCs → Product-owned tables`

Schedule direct Data API access is additionally constrained by `authenticated → Postgres grants/RLS → tenant/project-scoped scheduled events`. Analytics must consume persisted contract responses and map their actual DTO shape; UI presentation cannot redefine the source contract. Approval locks and lifecycle transitions remain enforced by existing APIs/RPCs.

## Change authority and proportional map

- **Authorized:** Bella Interior UI adapters and pages, Product-local APIs/services, scoped tests, and an additive schedule RLS/grant migration needed to close confirmed F-01.
- **Not authorized by this gate:** altering financial or stock records, changing contract/milestone semantics, changing shared Platform/Core contracts, granting broad table privileges, weakening RLS, or changing unrelated visual design.
- **Classification:** `CONTRACT MATCH` for most consumers; `MAPPING BUG` for Warranty and RPC/UI DTO mismatches; `STALE UI / FALSE FALLBACK` for seeded BOQ, analytics and project defaults; `AUTHORIZATION DEFECT` for schedule RLS; `BUSINESS_SEMANTICS = NOT_PROVEN` for financial reconciliation, incomplete accounting, opening-stock interpretation, and QC evidence criteria where existing approved rules do not settle them.
- **UI-to-contract reconciliation:** repair consumers and explicit project scoping; retain screen structure and workflows. No public contract change unless source review proves existing RPCs cannot satisfy accepted behavior; that dependency must be held for owner review.

## Migration applicability and recovery

**Applicable:** three additive Product-local migrations: (1) replace permissive schedule policies and add nullable `assignee_user_id` referencing `auth.users`; the API already supplies `project_id`; (2) align BOQ approval with the existing `under_review` submission state and add a narrowly scoped contract-lock RPC that reuses existing contract permissions and audit logging; (3) add a timestamp compare-and-save wrapper because BOQ `version_number` tracks revisions and does not detect edits within one revision. The candidate QC constraint was removed: `total_punch_list_items` is a defect count, so a valid clean inspection may have zero findings, and the current data model has no separate persisted zero-finding inspection record. Do not deploy a positive-count constraint or invent a QC evidence contract.

**Production read-only preflight captured 2026-12-01 (project `lvnvkpyxtuilhrabtlwv`, distinct from E2E `bmnbqbcdbuklhopfbopv`):** Production is `ACTIVE_HEALTHY` on Postgres 17.6.1.121. Latest Interior migrations present are `20261201024937_interior_material_rpc_access` and `20261201030300_interior_design_asset_commands`; the initially drafted `20261201000001/2/3` versions were out of order, so retained migrations were renamed after the latest version. Schedule table owner is `postgres`, RLS is enabled and not forced, `assignee_user_id` is absent. It has four authenticated permissive policies (`SELECT/DELETE USING true`, `INSERT WITH CHECK true`, `UPDATE USING/WITH CHECK true`). Authenticated has CRUD grants; existing grants to `bella_developer` (SELECT), `bella_migration_executor` (all), `verification_executor` (SELECT), `service_role` (all), and `postgres` were observed and are not removed by the candidate migration. `interior_handover_dossiers` exists with no proposed positive-QC constraint. None of these remediation migrations is in Production history. No Production DDL/data write has been executed.

**Recovery boundary:** all three candidates are transactional, Product-local, and change no business rows; failed application rolls back the transaction. Schedule post-commit recovery is forward-only while preserving scoped access. Do not restore the captured `USING (true)` policies because that re-opens the observed authorization defect. BOQ post-commit correction is forward-only and the new functions can be replaced/revoked without touching BOQ records. Capture post-apply ACL/policy/function state and business-row counts before claiming completion. Confirm current grants/policy definitions and target again immediately before any Production mutation.

**Not applicable:** migrations for analytics-only mapping, cache namespacing, project URL propagation, or write-response handling unless inspection proves a missing Product-owned identity column is required. If so, stop and revise this gate/spec before coding that schema dependency.

## Verification plan

- Static: targeted diff review, typecheck, lint, relevant build and repository Architecture/Security/required CI gates.
- Behavior: successful and rejected write responses; BOQ actual/empty/error RPC shapes; selected project propagation; no empty-QC approval; incomplete finance/report/accounting states; Warranty camelCase RPC records.
- Authorization: permitted same-tenant access plus cross-tenant direct-table and API read/insert/update/delete denials; role/project denials; no secrets or service-role bypass.
- Migration: additive compatibility, exact ACL/policy pre/post read-back, unchanged business-row counts, and recoverability evidence in an authorized environment. Supabase tools showed no candidate migrations applied, so this is only Production preflight evidence, not deployment evidence.
- Runtime: source/isolated results and Production results are separate claims. Do not claim end-to-end Production readiness without real scoped runtime evidence.

## Remaining holds

Financial reconciliation and clean-inspection evidence semantics remain explicitly excluded from automatic mutation. If the existing contract does not define these decisions, display a truthful incomplete/unproven state and hold only those dependent actions. Production migration requires a fresh target, authority, precondition, and applicable recovery check; historical user authorization is retained only for its stated scope and does not waive current safeguards.

## Current execution update

The preflight above is historical. Production migrations were applied on 2026-12-01: 20261201151353, 20261201151440, 20261201151445. Exact postflight and local verification are recorded in the spec verification update. No business rows were rewritten; row counts remain 9 scheduled events, 20 BOQs and 20 items. Runtime source release and actor-based allow/deny proof remain pending.
