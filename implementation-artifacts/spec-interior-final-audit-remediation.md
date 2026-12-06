---
title: Interior audit corrective implementation
status: implementation-complete; release-pending
baseline_commit: e90f9f0c6fa2d51d15744d359b33be9c5695fda2
---

User approved all three findings from the 2026-12-06 audit. Existing publication authority applies. Direct single-agent execution, no subagents; preserve untracked artifacts. No repeated approval for the same scope.

## Change map and architecture gate

PASS for Product-local reuse/extension. Execution uses existing verified context and Manufacturing contracts; preserve the original Request stream. Live tests require explicit opt-in and exact Production/test-tenant targeting; retain all assertions. Finance reuses authenticated scoped PostgREST reads of projects, contracts, milestones and payment transactions. No new tables, grants, policies, kernel code, financial postings or revenue recognition rules. UI adds a persisted operational finance view, with explicitly unavailable ledger/COGS metrics. Operational receipts are not recognized revenue. Migration applicability: NOT_APPLICABLE.

## Tasks & Acceptance

- [x] Execution preserves JSON for project/action permission resolution; quality/release actions keep distinct permissions; existing scope-denial coverage retained. Native Request/action integration tests verify scope mapping and stop before runtime after denial.
- [x] Routine tests never enable live Production merely because credentials exist; live mutations additionally require explicit mutation and approved test-tenant targeting. Existing business assertions remain intact.
- [x] Finance returns scoped real contract/milestone/receipt data, pagination, reconciliation discrepancies and receipt-period cash totals; it excludes unsigned/terminated contracts from contracted totals and never invents cost, recognized revenue, forecasts or profit.
- [x] Finance UI shows persisted totals, project navigation, payment schedule and receipts, missing-source states, empty/error handling. Tenant/project scope enforced by authenticated context and existing RLS.
- [x] Meaningful regression tests for changed paths, typecheck, lint, build and read-only Production DB checks completed. Review performed directly under the user's single-agent constraint. Publication follows separately; CI runs unattended.

## Verification and evidence

- Interior regression: 114 suites / 1,078 tests PASS (44.13 seconds). Excluded three legacy live suites; no Production mutation tests were run. Additional project-alias UI test run recorded in tmp/interior-final-ui.log.
- TypeScript noEmit: PASS. Changed-file ESLint: PASS (existing .eslintignore deprecation warning). Build: PASS, 388/388 static pages. Build preceded the final equivalent Finance URL construction cleanup; its follow-up lint/typecheck/UI checks are separate evidence.
- Read-only Production transaction, SET LOCAL ROLE authenticated and the approved demo actor claims: 29 projects, 18 contracts, 39 milestones and 18 receipts readable through existing RLS. This is DB-role evidence, not browser/JWT login evidence.
- Negative read-only transaction with nonexistent actor: rejected with SQLSTATE 42501 / PLATFORM_CURRENT_ACTOR_DENIED. No grant, policy, schema or business data writes.
- Local dev restarted on http://127.0.0.1:3000, session 80092. Authenticated browser workflow and deployed source remain NOT_PROVEN.

## Financial semantics

Contract and milestone totals are lifetime obligations of signed/active/completed contracts visible to the actor. Cash-period totals and month breakdown use persisted receipt dates. Schedule collected and receipt evidence are intentionally compared, never added together; initial/legacy differences produce visible reconciliation warnings. Overdue uses due date and outstanding milestone amount, not a guessed stage. Revenue recognition, actual COGS/profit, cash outflows and forecasts explicitly have no reconciled source in this read model; no financial posting or accounting rule was invented.

## Source review

Checked request stream lifetime, context-based action permissions, authenticated client usage, tenant filters on every paginated read, project scoping, receipt-to-contract/milestone lineage, draft exclusion, error sanitization, unavailable-vs-zero UI, and live suite default denial. No shared Kernel or protection waiver was introduced. Legacy mock Finance fixture generation remains for existing isolated unit consumers; the authenticated Finance route uses the persisted reader exclusively.

## PR #665 CI follow-up

At head 9952ea83, Type Check, Architecture Guard/Gate, Quality and Security, Quality Gates, Scope and No-New-Debt passed. Static Analysis run 47631304606 failed in Semgrep job 146024238329: SCANNER_WARNING_ON_CHANGED_OR_UNKNOWN_FILE at OperationalFinanceView.tsx:15, unexpected raw JSX text '& phiếu thu'. The source now escapes this ampersand as &amp;, preserving rendered text. No scanner rule, selector, baseline or warning gate changed. After correction, Finance UI 2 suites / 4 tests and ESLint passed; diff-check passed. Semgrep was not run locally (not installed; Docker Linux daemon unavailable). The new CI run is left to execute unattended, not reported as passing.
