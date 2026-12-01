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

## Owner-approved scope amendment — 2026-12-02

**Decision:** `PASS` for the two requested Bella Interior corrections only. This does not claim whole-workflow Production readiness.

### Business semantic proof

- **Contract invariant:** `current_contract_value` is the current contract-summary value; `baseline_contract_value` is the pre-addendum baseline. Persisted payment milestones alone represent scheduled payment triggers. A positive `current_contract_value - sum(milestones)` is unscheduled value, not a due receivable, and must not be assigned to a date, milestone, or collection action without the actual contract term.
- **Canonical Production evidence:** the signed Golden River contract stores 550,000,000 baseline and 600,000,000 current value; the approved LED-upgrade addendum is +50,000,000, but `proposed_payment_schedule` is empty, `payment_terms` is null, and `customer_approval_id` is null. The existing two milestones sum to 550,000,000. No 50,000,000 payment schedule can be inferred from these records.
- **Expected contract behavior:** show 600,000,000 as the current database value, 550,000,000 as the saved schedule, and 50,000,000 as not allocated. Preserve every contract, addendum, milestone, and receipt row. Do not report the 50,000,000 as currently due or create a payment trigger.
- **QC invariant:** an empty punch list is not an inspection result. On the zero-defect path, `READY FOR HANDOVER` requires the latest persisted `FINAL_HANDOVER` session to be `ACCEPTED_WITHOUT_ISSUES`, separately linked to a stored inspection-evidence object, and `APPROVED` with the existing approval audit. The existing conditional/remarks path for projects with punch-list items remains unchanged.
- **Expected QC behavior:** create a real inspection session with `PENDING_REMEDIATION` as the default; only a person who performed the inspection may choose its observed result. Approval of a clean final session requires at least one visual/product evidence object (`OVERALL`, `DETAIL`, or `COMPLETED_PRODUCT`). A zero-defect handover request is rejected if the newest final inspection is absent, not clean, not approved, or lacks that evidence. The current Golden River `ROOM_BY_ROOM / ACCEPTED_WITH_REMARKS / PENDING / no evidence` record does not qualify and will not be rewritten.
- **Negative behavior:** no generated customer/inspector/contact/date values; no zero-defect inference; no self-created Production evidence; no direct DB bypass; no cross-tenant/project reads or writes.
- **Tenant/authorization invariant:** reuse existing acceptance read/evidence permissions in the QC page, existing session approval permission in `interior_decide_acceptance_session`, and `interior:handover:approve` in the handover RPC. Preserve tenant/project predicates and empty `search_path`. The two actor RPCs retain authenticated access and remove the currently observed redundant service-role grant; the existing token-based customer transition remains service-role-only.
- **Evidence sources:** owner request in this conversation; live Production read-only rows; existing Product domain types, acceptance APIs/RPCs, and migration contracts. No business rule is inferred from tests alone.

### Change map and migration

- Correct only the Product-local contract adapter and its existing read-only UI to use the current value and show unscheduled variance.
- Extend the existing Product-local acceptance form/service/API and QC gate to consume persisted clean-result evidence and approval. Keep existing permissions and tenant scoping.
- Add one forward-only migration that replaces three existing acceptance/handover RPC bodies, including a current-QC recheck at customer signature time. No table, column, grant widening, or business-row migration is applicable.
- No contract, addendum, payment, QC, or handover business row will be modified in Production by this correction. Production schema function deployment is authorized; use post-deployment function/ACL and unchanged-row read-back before claiming DB completion.
