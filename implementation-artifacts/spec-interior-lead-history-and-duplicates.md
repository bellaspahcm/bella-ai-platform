---
title: 'Bella Interior CRM lead intake, history, and stage integrity'
type: 'feature'
created: '2026-12-04'
status: 'in-review'
baseline_commit: '455874c5277ae3a81114f88969fe22e05943a635'
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Bella Interior CRM needs trustworthy lead intake time and an auditable history of stage changes. A user must not move a lead backward after it advances; only Admin and Owner may override that rule. Staff also need an advisory warning when a lead may already exist by phone or name.

**Approach:** Persist canonical lead stage, creator, and database timestamps; append stage events with actor and time; enforce forward-only movement in the database and reflect permissions in the UI. Check likely duplicates within the current tenant during intake, warn without merging or blocking.

## Boundaries & Constraints

**Always:** Keep customer identity and history tenant-scoped under existing Bella Interior authorization. Use the authenticated actor and DB time; never accept creator, tenant, actor, or audit timestamps from the browser. Preserve the existing stage vocabulary, project-derived relationship status, merge rules, and customer data. New history is append-only to application users. Existing rows get a clearly marked baseline at migration time; do not invent prior transition dates. Exact normalized phone match or close normalized name may warn; warning is advisory and does not imply duplicate identity.

**Ask First:** Stop if implementation requires changing the existing stage vocabulary/order, allowing non-Admin/Owner rollback, merging/deleting records automatically, broadening tenant access, or changing a protected/shared contract.

**Never:** Do not grant broad table access, bypass RLS, use service role for user-facing operations, expose phone numbers in duplicate previews, infer historical transitions, or alter unrelated sales/workflow behavior.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| New lead | Authenticated user submits customer | DB records creator/time and initial stage; history records creation | Reject invalid stage or unauthorized tenant |
| Duplicate candidate | Same-tenant customer shares normalized phone or close name | Show candidate names/codes and match reason before save; user may continue | If lookup fails, show a recoverable warning and allow retry; never claim “no duplicate” |
| Forward transition | Authorized CRM user advances stage | Persist stage and append actor/time/from/to event | Failed write keeps prior stage and surfaces failure |
| Backward transition | Non-Admin/Owner requests an earlier stage through UI or API | Reject; persisted stage/history remain unchanged | Return permission-safe error |
| Admin/Owner correction | Admin or Owner requests backward change | Persist override and append ordinary auditable transition event | Require normal customer update authorization |

</frozen-after-approval>

## Code Map

- `src/app/dashboard/interior/customers/page.tsx` -- lead intake, duplicate warning, stage controls, and entry-time display.
- `src/app/api/interior/crm/customers/route.ts` and `src/app/api/interior/crm/customers/[id]/route.ts` -- authenticated create/update and history reads.
- `src/app/api/interior/crm/customers/duplicate-check/route.ts` -- tenant-scoped advisory lookup.
- `src/products/bella-interior/domain/crm/customer.types.ts` -- canonical stage and creator/time domain fields.
- `src/products/bella-interior/repositories/crm/` -- persisted profile mapping.
- `src/products/bella-interior/services/crm/customer-duplicate-detection.service.ts` -- normalized matching rules.
- `supabase/migrations/20261204154824_interior_crm_lead_stage_history.sql` -- additive fields, history, RLS, permission, and DB enforcement.

## Architecture Change Map

- Ownership: Bella Interior CRM owns lead stage, customer attribution, and its history. The existing customer profile remains the source of identity and creation time.
- Contract: CRM route handlers use the authenticated Interior context and the existing role authorization contract. No Platform or frozen Kernel code changes.
- Persistence: The additive product migration adds customer columns and an append-only history table with tenant-scoped RLS and a DB rollback guard. The legacy notes tag remains readable during transition.
- UI binding: Customer intake and Customer 360 use persisted CRM fields. Duplicate suggestions are advisory and restricted to the same tenant.
- Review boundary: The migration must be applied before the new history read can operate. Source checks do not establish Production behavior.

## Tasks & Acceptance

**Execution:**
- [x] Add the additive migration with tenant-scoped, read-only-to-users history and DB-enforced actor/time, append-only events, and Admin/Owner rollback capability.
- [x] Connect profile fields and history through authorized repositories and CRM APIs; preserve current customer/project projections.
- [x] Add advisory duplicate check and display create time, creator, stage history, transition time, and actor in CRM.
- [x] Keep stage controls consistent with server authorization and show failed writes without optimistic false success.

**Acceptance Criteria:**
- Given a new lead, when an authenticated user saves it, then the DB timestamp and creator are visible and a creation event is recorded.
- Given a pre-existing lead, when history tracking is enabled, then the UI shows its current stage and baseline time without fabricating earlier changes.
- Given a lead has advanced, when an ordinary user attempts rollback via UI or direct API, then DB state is unchanged and the request is denied.
- Given an Admin or Owner has normal update access, when they correct the stage backward, then the change succeeds and records actor, time, previous stage, and new stage.
- Given a possible same-tenant duplicate by normalized phone or close name, when intake runs, then a non-blocking warning lists safe identifying details; no cross-tenant candidate appears.
- Given the duplicate/history read or write fails, when the UI responds, then it reports the failure accurately and does not imply a successful save or clean duplicate check.

## Verification

**Commands:**
- `git diff --check` -- expected: no whitespace errors.
- Focused CRM checks for authorized create/update, forward-only and Admin/Owner rollback, tenant-isolated history/duplicate lookup, and migration policy behavior -- expected: all applicable cases pass before release.

**Manual checks:**
- Confirm ordinary users cannot bypass the rollback restriction through API/PostgREST; confirm Admin and Owner can override and the event is visible in Customer 360.
- Confirm entry time uses DB time, old leads show only a baseline, duplicate results stay within tenant, and match warnings do not block or merge.

## Source Evidence

- `npm run typecheck:changed`: PASS, zero diagnostics after the local history schema mapping.
- `npx jest ...crm-customer-routes.test.ts ...crm-customer-domain.test.ts --runInBand --silent`: PASS, 37 tests across 2 suites after the CodeQL review fix.
- Targeted ESLint, `npm run arch:guard`, `npm run db:migration:zero-downtime`, and `git diff --check`: PASS.
- Production migration applied by Supabase MCP as `20261204220316`; its recorded SQL exactly matches local `20261204154824` after the repository's normalization. Readback: 24 customer baselines for 24 customers; history RLS and FORCE RLS enabled; authenticated history SELECT only; guard and history triggers enabled; stage override assigned only to ADMIN and OWNER.
- The remote ledger still contains historical pending-local drift. The current migration has a verified version alias; the historical drift must remain visible rather than be silently marked applied.
- `MIGRATION_BASE_REF=origin/main npm run db:migration:check`: PASS with no new drift; 183 older pending-local versions remain grandfathered at the baseline.
- Production authenticated user flows and UI deployment remain to be verified separately.
- PR review: replaced the polynomial note-tag replacement regex with a shared linear scan; targeted TypeScript, ESLint, and CRM tests passed again.

## Suggested Review Order

**Quy tắc và dữ liệu**

- Chặn lùi bước ở DB, kể cả sau trạng thái phụ.
  [migration:118](../supabase/migrations/20261204154824_interior_crm_lead_stage_history.sql#L118)
- Lưu lịch sử bất biến và giới hạn đọc theo tenant.
  [migration:52](../supabase/migrations/20261204154824_interior_crm_lead_stage_history.sql#L52)
- Gắn thời điểm và người chuyển trạng thái sau ghi thành công.
  [migration:203](../supabase/migrations/20261204154824_interior_crm_lead_stage_history.sql#L203)

**API và giao diện**

- Đọc lịch sử cùng Customer 360 qua client đã xác thực.
  [route.ts:115](../src/app/api/interior/crm/customers/[id]/route.ts#L115)
- Tìm gợi ý trùng ở tenant hiện tại, không lộ số điện thoại.
  [route.ts:18](../src/app/api/interior/crm/customers/duplicate-check/route.ts#L18)
- Đọc đủ các trang hồ sơ khi đối chiếu trùng.
  [supabase-customer.repository.ts:283](../src/products/bella-interior/repositories/crm/supabase-customer.repository.ts#L283)
- Hiển thị thời điểm nhập và chặn chọn bước lùi ở giao diện.
  [page.tsx:1459](../src/app/dashboard/interior/customers/page.tsx#L1459)

**Kiểm tra**

- Xác nhận cảnh báo trùng số/tên và cách ly tenant.
  [crm-customer-domain.test.ts:95](../src/products/bella-interior/__tests__/crm-customer-domain.test.ts#L95)
