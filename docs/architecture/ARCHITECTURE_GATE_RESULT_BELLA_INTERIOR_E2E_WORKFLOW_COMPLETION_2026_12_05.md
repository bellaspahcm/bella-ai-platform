# ARCHITECTURE GATE RESULT — BELLA INTERIOR E2E WORKFLOW COMPLETION (2026-12-05)

**STATUS:** `PASS`

## 1. Bella OS/Product Development Process Gate
- **Entry Rule:** Product-local completion of existing `bella-interior` operational flows from Lead to Warranty, following `PRODUCT-FIRST -> PLATFORM-REUSE -> OS-ON-EVIDENCE` and `REUSE -> EXTEND -> LOCAL -> ABSTRACT` in `docs/governance/BELLA_AI_CODING_CONSTITUTION.md`.
- **Business Logic Preservation:** No business rules, pricing/margin formulas, approval separation-of-duties, or frozen Kernel contracts are modified. No fake/fallback data is added to runtime paths.

## 2. Product Manifest (Capabilities & Scope)
- **Product:** `bella_interior` (`src/products/bella-interior/`, `src/app/api/interior/`, `src/app/dashboard/interior/`)
- **In-Scope Completion Items:**
  1. **Phase 0 — RBAC Contract Test Alignment:** Update `src/products/bella-interior/__tests__/rbac-migration-contract.test.ts` to include `20261204154824_interior_crm_lead_stage_history.sql` (`interior:customer:stage:override`, already deployed in Production).
  2. **Phase 1 — Evidence Deletion DB Migration:** Promote reviewed `supabase/production-pending/P4-evidence-deletion.request.sql.draft` into a canonical additive migration (`CREATE TABLE`, `CREATE FUNCTION SECURITY DEFINER SET search_path=''`, RLS, restrictive guards, `interior:evidence:delete` permission) so `/api/interior/delivery/evidence-deletions` has its required 5 RPCs (`interior_request_evidence_deletion`, `interior_list_evidence_deletion_requests`, `interior_prepare_evidence_deletion`, `interior_finish_evidence_deletion`, `interior_fail_evidence_deletion`).
  3. **Phase 2.1 — Warranty Ticket Lifecycle Completion (`/warranty`):**
     - Fix `WarrantyCertificateRow` (`id`, `projectId`) and `/dashboard/interior/warranty` ticket submission so `warrantyId` sends the certificate UUID instead of `certificateNo`.
     - Add additive RPC `interior_update_warranty_ticket` (`interior:warranty:update`, plus `interior:warranty:close` when transitioning to `closed`), `PATCH /api/interior/delivery/warranty`, and a real Tickets tab table + status-update modal on `/dashboard/interior/warranty` (also exposing `GET /api/interior/delivery/warranty?type=tickets` fields cleanly).
  4. **Phase 2.2 — Finance Payment Entry Wiring (`/finance`):**
     - Reuse the existing canonical `/api/interior/contracts` (`action: 'record-payment'`) + `InteriorContractLifecycleService.recordPayment` + existing DB triggers (`guard_interior_payment_transaction_insert`, `reconcile_interior_payment_milestone_after_receipt`); surface a direct entry/modal or contract-milestone payment action from `/dashboard/interior/finance` without duplicating contract payment logic.
  5. **Phase 2.3 — Installation Plan & Room Progress Completion (`/installation`):**
     - Add additive RPCs `interior_upsert_installation_plan` and `interior_update_room_installation` (`interior:installation:create` / `interior:installation:update`, scoped via `interior_has_permission` and `interior_projects`, logged to `audit_logs`).
     - Add `POST`/`PATCH` route `/api/interior/installation/plans` mapped in `server-context.ts`, plus create/update modals in `/dashboard/interior/installation`.
- **Out of Scope:** Healthcare OS Kernel (H1-H12), Logistics OS Kernel (E7.1-E7.3), Accounting/Platform Core contracts, and unrelated verticals.

## 3. Ownership Map ("WHO OWNS THIS DATA?")
- `interior_evidence_deletion_requests`, `interior_evidence_deletion_events`: Owned by `bella-interior` (O3/O4 evidence governance metadata; storage objects in private bucket `interior-site-evidence` accessed strictly via server-authorized flows).
- `interior_warranty_service_tickets`: Owned by `bella-interior` (Aftercare/Warranty domain).
- `interior_site_installation_plans`, `interior_site_room_installations`: Owned by `bella-interior` (Site Operations/Installation domain).
- `interior_payment_milestones`, `interior_payment_transactions`: Owned by `bella-interior` (Commercial/Contract Lifecycle; already handled by `InteriorContractLifecycleService` and `enqueue_interior_finance_event`).

## 4. Contract Dependency Map (`Product -> Contract -> Kernel`)
- `Product API (/api/interior/*)` -> `resolveInteriorContext` (`src/products/bella-interior/lib/server-context.ts`) -> `interior_has_permission` RPC -> Product `SECURITY DEFINER` RPCs (`SET search_path=''`).
- No `hc_*` tables, no frozen Logistics E7.1-E7.3 artifacts, and no Platform Kernel engines are touched or bypassed.

## 5. Change Authority
- Authorized layers for this task:
  - `src/products/bella-interior/**` (Product domain types, services, lib, tests)
  - `src/app/api/interior/**` (Product API routes)
  - `src/app/dashboard/interior/**` (Product UI pages)
  - `supabase/migrations/**` (Additive Product-local migrations only; Production DB apply remains gated through reviewed deployment/explicit owner execution)

## 6. UI -> Contract Reconciliation
- `/dashboard/interior/warranty`:
  - `WarrantyCertificateRow` adds optional `id?: string` and `projectId?: string` populated from `interior_list_warranty_certificates`.
  - Ticket creation submits UUID `warrantyId` + `projectId` to `POST /api/interior/delivery/warranty`.
  - Ticket list & status update bind to `GET /api/interior/delivery/warranty?type=tickets` and `PATCH /api/interior/delivery/warranty`.
- `/dashboard/interior/installation`:
  - Plan creation & room progress updates bind to `POST /api/interior/installation/plans` and `PATCH /api/interior/installation/plans` -> `interior_upsert_installation_plan` / `interior_update_room_installation`.
- `/dashboard/interior/finance`:
  - Reuses existing `POST /api/interior/contracts` (`action: 'record-payment'`) via contract/milestone selection or direct link to `/dashboard/interior/contracts`.

## 7. Migration Applicability & Additive Migration Plan
- **Applicable:** Yes — additive migrations only (no `DROP`, no column type narrowing, no `ALTER` on existing constraints):
  1. `supabase/migrations/20261205083518_interior_p4_evidence_deletion.sql` — promotes `P4-evidence-deletion.request.sql.draft` (creates `interior_evidence_deletion_requests`, `interior_evidence_deletion_events`, RLS, triggers, 5 RPCs, `interior:evidence:delete` permission).
  2. `supabase/migrations/20261205083553_interior_warranty_ticket_and_installation_plan_rpcs.sql` — creates `interior_update_warranty_ticket`, `interior_create_installation_plan`, `interior_update_room_installation` (`SECURITY DEFINER SET search_path=''`, `REVOKE ALL ... FROM PUBLIC,anon,authenticated,service_role`, `GRANT EXECUTE ... TO authenticated`, `audit_logs` inserts).
- All indexes on newly created tables carry `-- zero-downtime: allow blocking-index` rationale or `CONCURRENTLY` where applicable.

## 8. Verification Plan
- **Automated Tests:**
  - `npx jest src/products/bella-interior/__tests__/rbac-migration-contract.test.ts` (must PASS including `interior:customer:stage:override` & `interior:evidence:delete`).
  - `npx jest src/products/bella-interior/__tests__` (all non-live-DB suites must PASS, including new RBAC/route negative tests for warranty `PATCH` and installation plans `POST`/`PATCH`).
  - `npx jest src/products/bella-interior/__tests__/server-context-rbac-routes.test.ts` (verify every new route/method requires explicit RBAC permission).
- **Static & Migration Gates:**
  - `npm run lint` (or ESLint on modified files)
  - `npx tsc --noEmit`
  - `node scripts/check-zero-downtime-migrations.mjs` (or `npm run db:migration:zero-downtime`)
  - No `any` types introduced in modified/created TypeScript files.
