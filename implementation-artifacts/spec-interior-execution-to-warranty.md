---
title: 'Hoàn thiện luồng Interior từ xưởng tới bảo hành'
status: implementation-complete; release-pending; business-evidence-pending
created: '2026-12-06'
baseline_commit: cff3e6e25
---

## Scope and authority

User authorized completion of the Interior operational workflow, additive Production DB changes, controlled writes in the test tenant, a dedicated backend DB login and Production secrets, and release actions. Preserve the current inventory source via the Logistics adapter. User asked not to monitor CI in real time. Single-agent execution; no sub-agents.

Use canonical Manufacturing execution/routing/BOM and Logistics stock contracts with Product-local Interior APIs/UI. Keep browser client roles closed to direct writes. Never represent software-test evidence as physical production or customer evidence. Healthcare and sealed Logistics kernels were not modified.

## Implemented scope

- Order-bound material return uses the existing stock source through the Logistics adapter. The DB path locks the order, balance and reservations, rejects over-return, checks project/factory/actor scope, records idempotent movement evidence, and leaves client table grants closed.
- Manufacturing execution uses the canonical Manufacturing service and scoped backend role for routing, stage execution, quality, finished-goods receipt and completion. No duplicate engine or synthetic physical receipt was introduced.
- Production analytics use persisted values; absent source measurements remain absent rather than being replaced with illustrative percentages.
- Installation plan creation writes the supported audit action `INSERT`; the Production audit constraint remains unchanged.
- Warranty ticket UI maps the legacy `open` label to persisted `submitted` without silently advancing a ticket to `assigned`.
- Migration filenames for the 10 DB migrations applied through Supabase MCP now match the Production ledger versions. Normalized local SQL was compared with each Production `statements` record: 10/10 exact matches.

## Production evidence

- Supabase project `lvnvkpyxtuilhrabtlwv` is active. Backend role `bella_interior_runtime_login` has LOGIN, NOINHERIT and NOBYPASSRLS, with SET membership only for `bella_interior_manufacturing_runtime`.
- Fresh dedicated login was tested against the direct project DB endpoint with the pinned Supabase root CA and hostname verification. Verified `SET ROLE bella_interior_manufacturing_runtime` and `row_security=on` in a transaction. No role bypass was used.
- `BELLA_INTERIOR_MANUFACTURING_DATABASE_URL` and `BELLA_INTERIOR_MANUFACTURING_DB_CA` were updated as Sensitive values for Production only. Values are intentionally not copied into this artifact or logs. They take effect on the next deployment.
- Test-tenant Manufacturing order `3bd1a646-6246-4f84-8df1-94918beac8d7` exercised all seven routing stages and a 4.2 m finished-goods receipt using `SEED-RUNTIME-PROBE`. This proves software flow only; it is not a physical inspection or inventory claim.
- Production UI created installation plan `SEED-INST-QA-20261206` in the authorized demo tenant. Reload showed the persisted plan and room at 0% progress; DB readback showed audit action `INSERT`. The plan is explicitly labeled test-only.
- An earlier transactional stock probe verified issue/return/retry, over-return denial and wrong-project denial, then rolled back its stock movements.
- Existing handover request `2613803d-26c9-45eb-af6f-7c8312f53629` remains pending customer acceptance because no signed acceptance evidence exists. Orphaned acceptance data was removed; no signature was fabricated.
- Warranty certificate `BH-CERT-0246` remains `PENDING_TERMS`, with no issue date, because no approved warranty terms exist. No certificate was issued.
- Warranty ticket `BH-TICKET-0602` is stored as `submitted`; the corrected UI mapping is source-only until the new deployment.

## Verification

- Production build: PASS on Next.js 16.4.6 with webpack; 388 static pages generated. Existing Sentry/dependency warnings remain.
- Focused Interior Jest: 6 suites, 40 tests PASS.
- Focused ESLint: PASS; repository emits an `.eslintignore` deprecation warning.
- TypeScript `npx tsc --noEmit --pretty false`: PASS.
- `npm run logistics:verify`: PASS, Architecture Guard plus 15 suites / 547 tests (run before this final source-only warranty update; sealed Logistics kernel files were not changed).
- `git diff --check`: PASS before final commit preparation.
- Migration guard Jest: 21/21 PASS. E2E aliases are accepted only when isolated E2E mode is enabled and normalized stored SQL exactly matches one local migration; static aliases are reserved for Production records with recorded provenance. Production contains none of the five E2E alias versions.
- CI has not been monitored, by user instruction. No commit, push, PR, merge or source deployment has been completed yet.

## Remaining operational acceptance

- Push/PR and complete applicable release gates; deploy source so the Production runtime can consume the newly saved DB secrets, then verify the deployed runtime.
- Cross-session realtime delivery is not proven by the current reload/readback check.
- Obtain actual customer acceptance evidence before completing the pending handover, and obtain approved warranty terms before issuing a certificate. These are real business inputs, not seed values.
- Physical shop-floor receipt, inventory movement and customer acceptance remain unproven by the software test seed.

Current status: implementation and scoped DB/secret setup are complete; release and real-world business evidence are pending. Do not report full Go-Live readiness until these gates pass.
