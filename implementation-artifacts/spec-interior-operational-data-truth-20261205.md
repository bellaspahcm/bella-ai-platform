---
title: 'Bella Interior — nối dữ liệu vận hành và kiểm chứng tenant seed'
type: 'remediation'
created: '2026-12-05'
status: 'in-review'
baseline_commit: '325b736a576d5f856ae9e7e1810c1ed0fe02a97c'
context:
  - 'spec-interior-bom-production.md'
---

## Authorized scope

The user explicitly authorized completing the previously audited Bella Interior workflow defects, correcting mismatched contract milestone seeds, and adding test-only BOM, BOM components, and a Manufacturing order in the identified test tenant. This renegotiates the prior spec's seed-data prohibition for that tenant only. Do not alter production business records, fabricate payments, QC evidence, warranty terms, stock, or permissions.

## Data and authority

- Tenant: `686884d2-6a4a-4581-ac8f-6ae69666b31d` in Supabase project `lvnvkpyxtuilhrabtlwv`.
- Preserve source contract value and payment transactions; reconcile milestone schedule to contract totals while preserving collected amounts.
- BOM/release must use authenticated user-facing routes and existing Manufacturing/Logistics RPCs, with existing real warehouse, factory, inventory, approval, idempotency, and RLS checks.
- Product-local fixes only. Keep all tenant/project permission checks; no direct table grants, service-role bypass, or fabricated availability.

## Tasks & acceptance

- [x] Production list/readback includes canonical Manufacturing orders; realtime invalidates from published canonical tables.
- [x] Readback preserves any persisted current stage; no stage is inferred for the released seed order. The deployed database has no manufacturing_operation_progress table, so execution/routing is not proved by this seed.
- [x] Report schedule KPI compares target dates for active projects and excludes completed/warranty/cancelled projects lacking an actual completion date.
- [x] Snapshot source failures remain visible rather than becoming false zero/empty evidence.
- [x] Customer duplicate check is revalidated on the server before create; user can explicitly continue after a warning, and failed checks fail closed.
- [x] Correct mismatched test-tenant milestones only, preserving collected amounts and histories.
- [x] Create and approve a seed BOM with components using real catalog/inventory, then release one idempotent test order through the authenticated workflow if inventory permits.
- [x] Focused tests, build/typecheck as applicable, DB readback, and CI/Production release evidence are recorded separately.

## Decision log

- 2026-12-05 — User confirmed data are test seeds and authorized updates; payment mismatch may be corrected. Do not retain the old no-seed/no-correction restriction for this named test tenant.

## Evidence — 2026-12-05

- Single-agent implementation and self review per user instruction; no independent agent review claimed.
- 7 focused Jest suites, 83 tests passed (6 suites / 80 tests plus unified readback / 3 tests).
- Full TypeScript check passed, exit 0; scoped ESLint quiet passed, exit 0; diff check passed.
- Corrected 16 seed schedules from 550m to 600m by adding 50m to the final unpaid milestone. Existing collected amount, paid_at, status and status_history unchanged (0 changes). Recomputed 32 percentages. Corrected the PILOT schedule percentage total from 110 to 100, preserving amounts. Final tenant readback: zero contract schedule/percentage mismatches.
- Existing Golden River BOQ sealed once without changing its content; quotation legacy status reconciled to accepted against its existing approved customer approval. No new signature/customer evidence fabricated.
- BOM R1: 835d6218-f596-4d76-8014-0d88bbbae17d; 2 components, approved using existing RPC.
- Released Manufacturing order: 0a4af17f-675e-4863-908a-7f5a1b50f156. Repeating the same idempotency key returned the same order. Tenant order count remains 1.
- Material reservations: MDF 8.82 sheets and hinges 16.8 units; consumed quantities 0; source stocks remain 120 and 240. These are test fixture quantities, not a certified workshop BOM.
- DB execution used an authenticated role with an existing active tenant admin actor in a scoped transaction, not a browser session or service-role bypass. This proves RPC permission/readback and persistence, not browser E2E.
- Foreign project RPC read returned empty orders/items; separate unit test rejects foreign-tenant payloads.
- No schema migration needed for these changes. Canonical realtime tables already published; actual browser event delivery remains unproven.
- Source publication/deployment evidence will be added after CI. Prior deployed source predates this patch.
