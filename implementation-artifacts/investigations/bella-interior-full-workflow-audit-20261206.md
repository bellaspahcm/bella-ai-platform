# Bella Interior — workflow audit, 2026-12-06

## Result and provenance

**PARTIAL — remaining confirmed defects and operational evidence gaps.** This audit does not certify Go-Live.

- Checkout: `D:/CodexWorktrees/bella-interior-workflow-fixes-20261205/BELLA SPA ERP`.
- Branch/HEAD: `codex/interior-execution-to-warranty` / `f576007ee7ce5ddfc18da8b2df490e39273f952a`.
- GitHub PR #664 is merged; GitHub reports merge commit `e90f9f0c6fa2d51d15744d359b33be9c5695fda2`, merged at 2026-12-06 14:42:13 Asia/Saigon. Checkout remains the PR head; this audit did not switch/reset the worktree.
- Read-only source/catalog audit. No application source, schema, customer data, role, credential, or deployment was changed. Existing untracked files were preserved.
- Single-agent execution. No continuous CI monitoring.
- Inventory: 19 Interior dashboard page entrypoints, 70 Interior API route files. Supporting Product services, repositories, context, Manufacturing integration and selected SQL reviewed. An inventory is not proof that every branch of all files was manually reviewed.
- No authenticated browser traversal or visual/mobile/theme inspection was completed in this pass. No live workflow mutations, cross-tenant JWT probes, physical receipts or customer signatures were executed.

## Confirmed findings

### A-01 — P1: execution body is consumed before project/action authorization reads it

Evidence:
- `src/app/api/interior/production/execution/route.ts:89`: POST calls `interiorJsonBody(request)`.
- `src/products/bella-interior/lib/rbac-api.ts:33`: this consumes `request.json()`.
- POST then calls `resolve(request, body)`; `resolve` calls `resolveInteriorContext(request)` at route line 24.
- `src/products/bella-interior/lib/server-context.ts:454`: scope/action resolution attempts `request.clone().json()`; errors become `body = null`.
- Execution permission selection at context lines 334–336 depends on that body to choose QC approval / release rather than production update.
- The current route tests mock `resolveInteriorContext`; they cannot detect this integration defect.

Read-only deterministic reproduction using a native Request: consume JSON, then clone/read → `unusable`; scope body becomes null. The UI sends projectId/orderId/action in JSON without a query scope.

Impact: project-scoped operators can lose their project scope at authorization, and QC/release-only actors can be evaluated against the wrong permission. This is not a claim that the backend approval guard is bypassed; lower-layer checks still exist. Full authenticated denied/allowed reproduction remains pending.

Fix direction: preserve the request body for context (clone as the BOM route already does, or authenticate/resolve context before consuming), then verify real context selection for production update, QC approval, release and malformed/conflicting project scopes.

### A-02 — P1 capability gap: Finance cannot serve persisted operational reporting

Evidence:
- `src/products/bella-interior/services/interior-finance-analytics.service.ts:198`–208: `getDbFinanceOverview` always throws `INTERIOR_FINANCE_SOURCE_NOT_AUTHORITATIVE`.
- `src/app/api/interior/finance/route.ts:29`–37 maps this deliberately to HTTP 503.

Every authenticated request reaching this DB read path lacks a finance overview, irrespective of whether receipts/contracts exist. The earlier fabricated financial overview was safely disabled, but authoritative P&L, cashflow and receivables integration remains unfinished. Passing the error-state UI test proves error handling, not a working Finance capability.

Fix direction: reconcile authoritative payment/contract/ledger sources through existing contracts; explicitly mark unavailable cost/ledger measurements; preserve reconciliation and permission checks. Do not restore mock aggregates.

### A-03 — P1: generic local test execution can opt into Production mutations by default

Evidence:
- `src/products/bella-interior/__tests__/post-golive-operational-validation.test.ts:15`–20 defaults to the Production URL and enables live verification when a service-role key exists, CI is absent, and `ENABLE_PROD_LIVE_VERIFICATION !== 'false'`.
- The suite calls `customerRepo.create` at line 108 and exercises persistent customer/contact/address operations.
- `real-production-runtime-verification.test.ts:6`–11 has the same implicit live-selection pattern (its sampled checks read Production).
- Jest loads environment files; the current local runner reported a service-role key present. No value was printed.

Impact: a developer running general tests outside CI can reach Production without explicitly opting into that specific live run. This pass explicitly excluded the live suites and disabled live verification.

Fix direction: require explicit opt-in and exact target identity for live suites; keep routine tests local/mocked. Test the default-denial path and isolate fixture lifetime. Changing this test gate must retain the repository's protection-change authority requirements.

## End-to-end coverage by workflow

| Step / entrypoint | What was examined | Evidence / result | Remaining proof |
|---|---|---|---|
| Lead/customer and Customer 360 | Duplicate validation, persisted lead stage/history, CRM repository, customer routes | Local CRM/domain/persistence-mock suites passed; lead-stage SQL contains history and backward-transition guard | Actual role-based backward transition and concurrent duplicate requests not exercised against Production |
| Project / rooms | Project list/detail, BOQ room-zone workflow, scoped authorization | Room-zone workflow and project lifecycle tests passed | Browser create/reload, project branch assignment denial |
| Design / revisions / drawings / materials | Exact revision approval RPC, file/material R2 routes and lock tests | Design, asset, image authorization/storage/route tests passed | Real R2 upload/download/delete under allowed/denied actors and revision changes |
| Takeoff / BOQ | Stable component identity, sync/versioning, room-zone CRUD, approval | Takeoff, diff, sync and BOQ suites passed | Real concurrent edits/approval, stale-revision persistence |
| Quotation / contract / addendum | BOQ/design lineage, customer approval, schedule reconciliation and immutable collected milestones | Commercial validation/margin/contract/milestone suites passed; Production aggregate: 18 contracts, 0 milestone-total mismatches in audited tenant | Live public acceptance and customer-signature lifecycle |
| Payment / finance / reports | Receipt insert and trigger-based reconciliation, outbox, report scope, finance route | Payment/regression suites passed; Finance capability gap A-02 remains | Ledger/outbox delivery/reconciliation and authoritative report amounts |
| BOM / factory / production release | Scoped BOM RPC, factory/order routes, Manufacturing adapters and approval gates | BOM/factory/order tests passed; runtime migration ledger through 20261206040702 present | New tenant/factory and delegated actor workflow with real data |
| Production execution / routing / stock / QC | Body/context integration, canonical Manufacturing service and Logistics source stock adapter, execution policy/grants | A-01 found despite passing mock tests; no client direct-write grants on checked runtime tables | Successful operator/QC/admin browser flow; concurrency, retry and rollback across stock/execution boundaries |
| Installation / site diary | Installation create RPC/audit vocabulary, project navigation, PWA evidence/upload | Installation, site-operations/PWA suites passed | Mobile/offline/reconnect and persisted field operations on deployed runtime |
| QC / handover | Stored evidence, acceptance guard, public token routes | Acceptance, handover-evidence, public-route suites passed; pending count below | Real staff separation and customer response; no signature fabricated |
| Warranty / aftercare | Confirmed terms gate, issued certificate mapping, ticket state | Issuance/status/analytics/UI suites passed | Approved terms and customer handover required before issuing pending certificates |
| Schedule / dashboard / settings / users / roles | Navigation, project scope, context mapping, read models, delegation/RBAC suites | Local tests passed; no service-role key references found in scanned client components | Authenticated role matrix, actual invitation/delegation, visual theme and responsive coverage |

The 19 entrypoints include overview, projects, project detail, customers, schedule, design, materials, BOQ, contracts, finance, production, installation, site diary, QC/handover, warranty, reports, settings, users and roles. Shared routes outside `/dashboard/interior` (inventory/accounting/copilot) were not fully browser-audited.

## Production catalog / aggregate observations

Read at project `lvnvkpyxtuilhrabtlwv` without writes:
- 72 `public.interior_*` / `public.manufacturing_*` base tables checked; 0 without RLS.
- Checked direct INSERT/UPDATE/DELETE grants to anon/authenticated on all four existing execution, quality, operation progress and production-order completion tables: none.
- Backend role is NOLOGIN/NOINHERIT/NOBYPASSRLS; connection role is LOGIN/NOINHERIT/NOBYPASSRLS.
- Latest runtime/install migration ledger includes all 11 migrations through `20261206040702`. This pass checked versions; earlier SQL-content comparisons are historical evidence, not rerun here.
- Realtime publication includes production invalidations, execution/quality/operation progress, routing, BOM and other Interior tables. The source hook subscribes to production invalidations and has a 60-second fallback. Publication/subscription configuration does not establish delivery latency or cross-session correctness.
- Audited test tenant: 18 contracts, 0 differences between current contract value and milestone sums.
- Warranty certificates: 2 CONFIRMED, 17 PENDING_TERMS.
- Handover requests: 1 approved, 1 pending. These states alone do not establish physical/customer evidence quality.

RLS enabled is not an exhaustive isolation audit: policy semantics, indirect RPC/Storage reachability and negative JWT probes remain unproven in this pass.

## Executed verification and limits

- Current HEAD local command: selected `jest --runInBand --runTestsByPath ...` → **110 suites / 1,063 tests PASS**, 43.784 seconds.
- Excluded four live/DB suites from the 114-file selection: commercial-customer-real-db, real-production-runtime-verification, post-golive-operational-validation and interior-tenant-isolation-runtime. No live suite skip is counted as DB success.
- Selected-suite list: `tmp/interior-audit-20261206-test-files.json`.
- Raw local log: `tmp/interior-audit-20261206-jest.log`.
- Route/page inventory: `tmp/interior-audit-20261206-inventory.json`.
- Native Request consumption reproducer confirmed A-01 without network or DB writes.
- PR merge state refreshed once; no CI polling, no source deployment verification. The GitHub deployments lookup was unsupported by the connector; deployed source SHA is NOT_PROVEN.
- No application fixes performed during this audit. No new tests were added.

## Next corrective sequence

1. Repair A-01 and verify allowed/denied project/QC/release requests through real context integration.
2. Make live-test execution explicit and exact-target guarded (A-03).
3. Complete authoritative Finance read models (A-02), including reconciliation and missing-source states.
4. Verify the deployed source identity, then authenticate and exercise one coherent test-tenant workflow through all stages, including two independent sessions for realtime.
5. Resolve pending business inputs using approved test fixtures where appropriate; keep software evidence labeled and do not equate seed signatures with actual customer acceptance.

This report is a source/catalog audit with local regression evidence, not completion of full browser, real DB authorization or physical operations acceptance.

## Corrective implementation follow-up

The user authorized all three findings. Branch codex/interior-audit-final-remediation from merged main e90f9f0c6 implements A-01 stream preservation, A-03 explicit exact-target live-test opt-in, and A-02 persisted operational Finance (contracts/schedules/receipts with reconciliation). The implementation record is ../spec-interior-final-audit-remediation.md. A-02's accounting-source limitations remain explicitly visible: no recognized revenue, actual COGS/profit or cash-out forecast is claimed. Source corrections require publication and deployed runtime/browser verification; the original audit snapshot above is retained unchanged.
