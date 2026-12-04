---
title: 'Bella Interior: hoàn thiện độ tin cậy workflow đầu-cuối'
type: 'bugfix'
created: '2026-12-01'
status: 'in-progress'
baseline_commit: 'eea4fa7d572adfd7ad49247b1a49b64edfb6b6b4'
context:
  - '{project-root}/implementation-artifacts/investigations/bella-interior-full-workflow-audit-20261201.md'
  - '{project-root}/docs/governance/BELLA_AI_CODING_CONSTITUTION.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Bella Interior currently mixes live and seeded values, loses selected project scope, and can report successful writes after API failures. Production also has an authenticated schedule table whose RLS policies do not restrict tenant access. These faults make operators unable to trust project, financial, production, quality, warranty, and reporting screens as one workflow.

**Approach:** Repair the existing Product-local UI/API/RPC/persistence paths using their current contracts. Enforce tenant isolation at the database boundary, make selected project and actor identities explicit, remove operational sample fallbacks and success claims unsupported by persisted responses, and present unknown or inconsistent source data as such. Keep existing business process, page layout, and canonical values; do not invent transactions or reconcile financial records automatically.

## Boundaries & Constraints

**Always:** Preserve tenant/role/project authorization server-side and in RLS; honor approved design locks and workflow transitions; use persisted canonical data; keep absence distinct from zero, empty, or completed; retain current product appearance and business semantics; validate writes before showing success; use only additive, scoped migrations and existing RPC/public contracts where they suffice. Never change customer Production records as cleanup.

**Ask First:** Stop only the affected action if implementation requires changing the canonical meaning/ownership of contract value, milestone totals, collection, accounting reconciliation, inventory opening balances, QC acceptance criteria, or public/shared contracts. The observed 600m contract versus 550m milestones remains an explicit discrepancy until an existing approved contract rule resolves it. Stop a Production mutation if current target, migration state, effective authority, or applicable recovery evidence cannot be established.

**Never:** Seed demo figures into operational analytics; infer approval from an empty list; silently choose a project; auto-change financial or stock records; weaken grants/RLS; bypass approved locks; introduce Platform/Core abstractions; change page visual design; claim a browser/source/isolated check proves Production behavior.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| TENANT_DENIED | Authenticated actor requests another tenant's scheduled events directly or via API | No rows or mutation; tenant-scoped access only | Explicit forbidden/empty contract; no leak |
| BOQ_EMPTY | Selected real project has no BOQ | Empty state tied to that project; no fixture data | Preserve selection; actionable error when RPC fails |
| WRITE_REJECTED | Create/update/delete API returns non-2xx, failure body, or network error | No persisted-success notice or false local record/state | Keep form/context; show failure and allow retry |
| PROJECT_SWITCH | Operator changes project and opens downstream production, installation, QC, design, or BOQ view | Downstream route/data retain the selected project ID | Missing/invalid scope fails closed or requests selection |
| SOURCE_INCOMPLETE | Analytics inputs are missing, inconsistent, or only opening balances | Show unavailable/incomplete/reconciliation status; do not fabricate zeros, ISO/compliance, or performance | Identify missing source and preserve usable underlying records |

</frozen-after-approval>

## Code Map

- `supabase/migrations/*interior_scheduled_events*` -- schedule table grants and RLS boundary.
- `src/app/api/interior/schedule/route.ts`, `src/app/dashboard/interior/schedule/page.tsx` -- event identity, selectors, and mutation responses.
- `src/app/api/interior/boq/route.ts`, `src/app/dashboard/interior/boq/page.tsx` -- project BOQ RPC path and sample fallback.
- `src/app/dashboard/interior/projects/page.tsx`, `src/app/dashboard/interior/customers/page.tsx` -- persisted write handling and tenant-scoped browser cache.
- `src/app/dashboard/interior/production/page.tsx`, `installation/page.tsx`, `qc-handover/page.tsx` -- project propagation and evidence-based handover state.
- `src/products/bella-interior/services/interior-{contract,finance,reports,warranty}-analytics.service.ts` -- canonical field mapping and data-backed analytics.
- `src/app/dashboard/accounting` and Interior Inventory UI/service -- source completeness and opening-balance labeling.
- Existing Interior route/RPC tests and migrations -- preserve canonical authorization and verify denied paths.

## Tasks & Acceptance

**Execution:**
- [ ] Add a schedule RLS/grant migration scoped to the current authenticated tenant and project authorization; include reversible exact pre-state and do not grant broader access.
- [x] Make BOQ RPC response handling match its real contract; remove sample fallbacks from operational project views and scope reads by selected project.
- [x] Route BOQ line mutations through the existing atomic authorized save RPC; route revision forks, approvals, and contract locking through their DB transaction boundaries; refresh only from the scoped read RPC after commit.
- [x] Add a timestamp-based DB compare-and-save guard because the BOQ revision number does not change on each content edit; stale writers now fail with a reload message rather than replacing newer content.
- [x] Fix project/customer/schedule write handlers to require successful HTTP and application responses before updating persisted UI state; namespace/clear customer cache by authenticated tenant.
- [x] Replace hard-coded schedule project/assignee choices with authorized persisted choices and stable IDs using existing identity contracts.
- [x] Preserve project ID in Production → Installation/QC and other relevant route links; remove seed-default project selection when an explicit project is present.
- [x] Map a persisted revision approver UUID to the validated current actor's profile name for self-approval; show recorded-but-unresolved state for another approver instead of reporting “Chưa ghi nhận” or substituting a guessed name.
- [ ] Keep empty or unloaded QC data from implying completion. A clean project may legitimately have zero punch items; the current schema has no separate persisted “inspection passed with zero findings” record. Do not use `total_punch_list_items > 0` as a proxy or deploy a constraint that would reject clean handovers. Keep independent inspection-evidence semantics on hold for a business owner decision.
- [x] Normalize Warranty RPC field names at its adapter so real certificates and tickets display by project and tenant.
- [ ] Replace hard-coded Finance/Reports chart, cashflow, COGS/margin, and compliance conclusions with available source data; label missing or inconsistent inputs. Preserve contract and milestone values without automatic reconciliation.
- [ ] Correct Accounting readiness so missing/incomplete source data cannot yield healthy/preflight-pass claims. Distinguish inventory opening seed from operational in/out transactions without changing balances.
- [ ] Run applicable tenant/role/project deny and allow checks, affected workflow tests, typecheck/lint, migration compatibility and CI required for this scope; record exact environment and result.

**Current implementation holds:** Existing BOQ line edits now use the project-scoped atomic RPC, revision fork uses the existing authorized DB function, and approval/contract lock use separated DB transitions. Initial BOQ creation and project-room zone CRUD still lack a complete supported UI-to-DB contract; those actions remain unavailable rather than creating sample records. Finance remains withheld while contract/milestone totals are inconsistent and no reconciled ledger contract is available. A zero-findings QC inspection has no independent persisted evidence contract, so the added positive-punch migration was removed. Production migrations and business-data writes have not been executed. Static application typecheck/lint could not run because this checkout has no `node_modules`; no tests were run.

**Acceptance Criteria:**
- Given authenticated users of two tenants, when either accesses schedule via Data API or application, then only their authorized tenant/project rows are readable or mutable.
- Given a project selection, when BOQ or downstream operations load, then displayed records and links refer to that project and never a seeded different project.
- Given a rejected or failed write, when a handler completes, then no success state, modal close, fake record, or optimistic persisted claim is shown.
- Given actual warranty RPC records, when analytics loads, then certificates use canonical response values and match the authorized scope.
- Given missing, seeded-only, or contradictory financial/operational evidence, when a dashboard or report renders, then it marks the data incomplete/needs reconciliation and does not assert a proven KPI or compliance result.
- Given empty QC data, when handover eligibility is evaluated, then it remains unproven/ineligible until existing required checks have persisted evidence.
- Existing approved project, design-lock, payment, inventory, and handover transitions remain intact; no Production business record is altered by remediation.

## Verification

**Commands:**
- Targeted existing Interior service/API/RLS tests -- expected: allow/deny, contract mapping, and failure-path criteria pass.
- Repository-required typecheck/lint/build and CI checks identified by current workflow -- expected: pass on exact source revision; unrun checks remain explicit.
- Migration compatibility and Production post-state read-back -- expected: only intended schedule policy/grant changes; no business rows changed.

**Manual checks (if no CLI):**
- Review project selection propagation and incomplete/empty/error states on impacted pages with at least two authorized roles and two tenant contexts in an appropriate environment.


## Verification update — 2026-12-01

- Dependencies restored with npm ci (lockfile unchanged).
- Full TypeScript: zero diagnostics. ESLint: zero errors (3 warnings). Architecture Guard, zero-downtime migration guard and secret guard passed.
- Seven existing suites / 89 tests passed (Warranty, Reports, Finance, schedule route, BOQ approval contract, QC analytics, accounting health). These do not prove new live write flows.
- Production migrations applied: 20261201151353 schedule RLS, 20261201151440 BOQ review approval/lock, 20261201151445 BOQ timestamp guard. Postflight: 9 schedule / 20 BOQ / 20 items unchanged. Four schedule policies now enforce tenant and project permission; assignee_user_id exists. BOQ RPCs have empty search_path and authenticated-only execute; missing actor approval/lock return DENIED. No customer record updated.
- Browser write success, cross-tenant actors and initial BOQ/room-zone creation remain NOT_PROVEN/held. Financial reconciliation and zero-finding inspection contract remain owner decisions. Source release/CI pending.

- CI Core Freeze held accounting service changes: approved Core metadata is absent. Reverted only src/core/services/accounting/health.ts to baseline; source-unavailable UI handling remains. Shared accounting readiness semantics require separately approved Core change.

## Verification update — 2026-12-01 (continued)

- Production preflight and postflight were read through the connected Supabase project `lvnvkpyxtuilhrabtlwv`. BOQs awaiting review/approval: 0 before and after; no Production business records were inserted or updated by this remediation.
- Production migration history now includes `20261201155345 bella_interior_boq_approval_requires_technical_drawing` and `20261201161835 bella_interior_boq_draft_and_room_zone_workflows`, after the previously applied schedule/BOQ migrations.
- The new Product-local RPCs create one idempotent draft only from the project's active approved revision with a persisted technical drawing; add zones with `interior:design:create`; and delete only unreferenced zones with `interior:design:update`. They write actor-scoped audit entries. Production read-back confirms empty `search_path`, SECURITY DEFINER, EXECUTE for `authenticated` only, and no EXECUTE for `anon` or `service_role`.
- The BOQ page now includes persisted empty zones and shows “—” for totals when a real draft has no BOQ items. Add-item validates the zone against the project's persisted zone list; the existing confirmation flow still requires a technical drawing before approval.
- Source checks on this continuation: changed-scope TypeScript passed with zero diagnostics; ESLint passed with zero errors; 2 focused contract suites / 12 tests passed; RPC grants 36/36; zero-downtime migration check passed for 6 changed migrations; `git diff --check` passed.
- Real Database Business E2E is pending the PR CI run; this checkout has no isolated E2E credentials. The local migration-history script also could not run because this checkout is not linked with `supabase link`; Production migration history was verified through the connected Supabase MCP instead.
- Finance remains held because the observed 600m contract value versus 550m milestones has no approved reconciliation rule. A zero-finding QC acceptance remains unproven because no independent persisted inspection-evidence contract exists. No money or QC acceptance criteria were invented or changed. Application source release is pending exact-head CI.

## CI correction — 2026-12-01

- The exact-head Real Database Business E2E failed when deleting an empty room zone because its isolated DB profile does not contain `public.interior_takeoff_components`; Production has that canonical table. Keep the takeoff-history guard active when the relation exists, and make the RPC safe to execute on isolated profiles where that table is absent. Do not weaken the other project/tenant and history checks.
- Added forward migration `20261201163412` with the optional-relation guard and the same authenticated-only RPC ACL. Local verification: 2 suites / 13 tests passed, changed-scope TypeScript had zero diagnostics, ESLint had zero errors, RPC grants 36/36, zero-downtime migration gate 7/7, and `git diff --check` passed. CI rerun and Production migration read-back remain pending.
- The next E2E pass reached the approval check and exposed a fixture-only direct BOQ total update with no authenticated actor. Removed that unnecessary update: the approval RPC does not depend on BOQ totals for its missing-drawing result, so the test no longer bypasses the BOQ write contract.

## Owner-approved scope amendment — 2026-12-02

### Business truth and expected behavior

- Production's signed Golden River contract row stores 550,000,000 baseline and 600,000,000 current value. Its approved +50,000,000 LED-upgrade addendum has no proposed payment schedule; `payment_terms` and `customer_approval_id` are null. The two persisted payment milestones still sum to 550,000,000. `current_contract_value` is the current summary value; saved milestones alone are payment triggers. The remaining 50,000,000 is unscheduled, not a due amount. The UI must show that variance and must not alter/create milestones or receipts.
- A clean QC state is not implied by an empty punch list. On the zero-defect path, the latest persisted `FINAL_HANDOVER` session must be `ACCEPTED_WITHOUT_ISSUES`, carry at least one stored `OVERALL`, `DETAIL`, or `COMPLETED_PRODUCT` evidence object, and be manager-approved with the existing actor/time/audit record. Existing conditional/remarks handling for projects with punch-list items remains unchanged. Existing Production session rows are evidence and will not be rewritten.

### Owner amendment tasks

- [x] Map contract summaries to `current_contract_value`, keep milestone sums intact, and show a clear unscheduled variance state in Contracts.
- [x] Record real QC inspection outcomes through the existing session form; require linked inspection evidence before approval of a clean final inspection.
- [x] Enforce the same final-QC evidence gate in handover request and customer-signature RPCs and mirror it in the QC page. Deployment tracked below.
- [x] Run type/lint checks and review the exact migration and ACL. Production DB read-back passed; PR CI/web deployment tracked below.

### Owner amendment acceptance criteria

- Given a 600,000,000 current contract value and 550,000,000 in persisted milestones, when Contracts loads, then it displays 600,000,000 and identifies 50,000,000 as unscheduled without changing stored finance data or enabling collection against that difference.
- Given a new acceptance session, when the form opens, then it defaults to `PENDING_REMEDIATION` and contains no fictitious date/customer/session details.
- Given a `FINAL_HANDOVER` session marked `ACCEPTED_WITHOUT_ISSUES`, when it has no persisted inspection evidence, then both manager approval and handover request are rejected with an actionable message.
- Given no punch-list items exist and the latest final inspection has qualifying saved evidence and is `APPROVED`, when the scoped handover approver requests customer acceptance, then the existing customer-acceptance flow proceeds. Projects with punch-list items retain the current conditional-handover rules.
- Given another tenant, project, or caller without the existing scoped permission, when they read or invoke these flows, then the existing authorization boundary rejects the request.
- No contract, addendum, milestone, receipt, acceptance, evidence, or handover business row is modified by code deployment.

The earlier broad audit findings outside these two owner-approved corrections remain governed by their recorded status; completing this amendment alone is not evidence that all Interior routes or tenant roles are Production-ready.

### Amendment verification and release — 2026-12-02

- Direct single-agent execution, as requested. Review covered unauthorized reads, empty findings, latest-session ordering, conditional Minor handling, project-switch races, rejection behavior, and rechecking current QC at signature time. Review found the customer-signature gap and the inconsistent Minor gate; both are corrected. No independent-agent review is claimed.
- Five focused suites / 92 tests pass, including contract baseline/current divergence, all unproven clean-inspection states, evidenced zero-defect readiness, conditional Minor/Critical/Major behavior, actionable approval errors, and signature cleanup when QC no longer qualifies.
- Full TypeScript passed after removing an already-narrowed finance-access condition; final incremental check and changed-file lint are tracked in release evidence. Architecture Guard, zero-downtime check (one function-only migration), RPC grants (36/36), and diff whitespace check pass.
- Standalone migration CLI check could not run: first a telemetry-file write was denied; after disabling telemetry, the CLI reported this checkout is not linked. Production ledger verification uses the existing authorized Supabase MCP connection instead; no database is relinked or provisioned.
- Target: Production `lvnvkpyxtuilhrabtlwv`, PostgreSQL 17, healthy, administrative executor `postgres` owns the three existing functions. Their full pre-change definitions and exact ACL were retained in the execution record for forward recovery. Previous ACL: actor approval/request functions granted to `postgres`, `authenticated`, `service_role`; customer transition granted to `postgres`, `service_role`. Recovery restores the retained bodies and applicable ACL, without widening current access.
- Migration changes only function definitions/EXECUTE ACL; it contains no immediate business-row mutation. Golden River preflight fingerprints cover one contract, two milestones, one acceptance session, and one handover; verify these after deployment. No active zero-punch customer request existed at preflight.
- Production database application, exact ledger version, postflight, PR CI and web deployment are pending until recorded below. A scoped source PASS does not establish live browser completion.

### Production DB postflight — 2026-12-02

- Applied `20261201233122_interior_final_qc_evidence_handover_gate.sql` through authorized Supabase MCP; ledger reports success. Remote recorded SQL exactly matches the submitted SQL. Filename uses the actual server-assigned version, so no migration alias is introduced.
- All three deployed definitions include the evidence gate, retain owner `postgres`, `SECURITY DEFINER`, and empty `search_path`. Actor approval/request: authenticated EXECUTE allowed, anon/service-role denied. Customer token transition: service-role allowed, anon/authenticated denied. No table ACL changed.
- Actual calls as `anon` to all three functions raised insufficient privilege; transaction rolled back. No fixture or customer-data write was used. Scoped allowed/denied tenant runtime paths remain covered by source permission predicates and existing tests; no new authenticated Production acceptance is claimed.
- Golden River fingerprints are identical before/after: contract `d7b9e2a49367b1330d19dab294454e84`, milestones `cb2180fbeadabca4f42efaeb55830162`, session `1065a2ce2440feac4e7ae70d3359a78d`, handover `ce65d9f542732a07bed1fd3e3c434624`. Counts remain 1/2/1/1.
- Final full/incremental TypeScript and changed-file ESLint both exited 0; diff whitespace check passed. No Production browser write or clean-inspection attestation was manufactured.
- The actual 50,000,000 remains unscheduled until the contract owner records its real payment terms. The repaired application identifies this fact and uses current value 600,000,000; deployment does not turn an absent agreement into a milestone.
- PR #644 first CI run reached the existing commercial E2E and failed with `INTERIOR_HANDOVER_CLEAN_QC_EVIDENCE_REQUIRED`: its synthetic fixture requested zero-defect handover without any final inspection. Updated only that isolated CI fixture to assert rejection without an inspection, assert approval rejection without evidence, upload a real synthetic PNG to the private evidence bucket, register it through the trusted evidence RPC, and approve through the authenticated approval RPC before handover. Fixture rows roll back and the uploaded object is explicitly removed; no Production fixtures were created. CI rerun is required for this test change.
- PR #644 merged as `1cf67e65d83a13a7cab28a0d4b4700c2218e14fb` after all required/affected gates, E2E, migration gates and Vercel preview succeeded. The new E2E passed on actual isolated PostgreSQL and Storage (1 suite / 1 full commercial-chain test).
- Production release run `46772867651` passed full lint, critical regressions, security, API versioning, migration safety and application build. Its automatic backup completed, then the old health-migration helper rejected pre-existing ledger alias `20261201222033` (canonical Git `20261201163412`). Independent read-back of recorded SQL matches the canonical file after newline/comment normalization; the shared drift checker already recognizes this exact alias. Proportional release-tool correction: add only that verified mapping to the old helper, with tests retaining denial for unknown versions and absent canonical files. This changes no SQL, runtime contract, grants, protected hash or Production records.
- The broad pre-existing `supabase-migration-check.test.ts` reported 16 passed / 1 failed: its Construction default-alias expectation contradicts the existing unconditional alias implementation on main. Neither that behavior nor its test expectation is changed here. The release-helper regression lives in a focused test and passes; unknown versions and missing canonical files remain denied.

## Suggested Review Order

- Canonical current value and preserved payment schedule.
  [interior-contract-analytics.service.ts:1469](../src/products/bella-interior/services/interior-contract-analytics.service.ts#L1469)
- Saved inspection evidence controls approval, request, and signature transitions.
  [interior_final_qc_evidence_handover_gate.sql:1](../supabase/migrations/20261201233122_interior_final_qc_evidence_handover_gate.sql#L1)
- Project-scoped evidence reads fail closed.
  [analytics/route.ts:30](../src/app/api/interior/qc-handover/analytics/route.ts#L30)
- Form records observed inspection results and links actual evidence.
  [acceptance-session-modal.tsx:117](../src/app/dashboard/interior/qc-handover/acceptance-session-modal.tsx#L117)
