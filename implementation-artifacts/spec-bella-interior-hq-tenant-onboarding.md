---
title: "Đăng ký Bella Interior trong HQ không seed dữ liệu sai ngành"
type: "feature"
created: "2026-11-29"
status: "done"
baseline_commit: "149bd10091d4e24b7fd3fc59e0b82c31233987f8"
context:
  - "{project-root}/docs/governance/BELLA_AI_CODING_CONSTITUTION.md"
  - "{project-root}/supabase/migrations/20261106042111_onboard_manufacturing_tenant_without_demo_data.sql"
---

<frozen-after-approval reason="human-renegotiated scope: dedicated no-demo Bella Interior RPC and migration">

## Intent

**Problem:** Bella Interior đã có trong Product Registry, Vertical Registry và tenant module, nhưng không nằm trong allowlist của form tạo tenant HQ hay server onboarding. RPC onboarding chung hiện seed gói spa, KTV mẫu, khách mẹ/bé và booking; dùng nó cho Interior sẽ tạo dữ liệu sai ngành.

**Approach:** Thêm Bella Interior vào form HQ, gọi RPC mới riêng cho Interior để tạo tenant, admin và branch chính trong một giao dịch với product/module đúng và không seed dữ liệu demo. Bổ sung lọc và nhãn HQ; giữ nguyên xác thực Admin HQ và nghiệp vụ vận hành Interior.

## Boundaries & Constraints

**Always:** Dùng key `bella_interior` hiện có. Server gọi RPC riêng bằng service-role client sau `checkHqAuth`. Function dùng `SECURITY INVOKER`, `SET search_path = ''`, schema-qualify bảng và chỉ cấp EXECUTE cho `service_role`. RPC tạo tenant, admin và branch chính với `product_key = 'bella_interior'`, chỉ bật module Interior. Không seed package, KTV, customer hay booking. Không đổi shared `onboard_tenant` hoặc RPC Manufacturing.

**Ask First:** Dừng nếu phát hiện cần sửa RLS/policy, thay semantics RPC hiện có, hoặc mở rộng sang bảng/luồng ngoài tenant, user và org_units. Migration được tạo trong source; không apply trực tiếp lên Production, không tạo tenant/user thật trong phạm vi này.

**Never:** Không gọi RPC spa/BabyCare chung hoặc mượn RPC hard-code Manufacturing cho Interior. Không cho anon/authenticated gọi function mới. Không thay đổi quy tắc nghiệp vụ, theme, permission hay cách ly tenant của Interior.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| HQ onboarding | Admin HQ chọn Bella Interior | Auth check rồi tạo tenant, admin, branch MAIN và module Interior; không có dữ liệu demo ngành khác | Giữ lỗi RPC hiện tại và rollback Auth user khi RPC thất bại |
| Authorization | Tác nhân không phải Admin HQ gửi product Interior | Từ chối trước khi tạo Auth user | Giữ nguyên thông báo từ chối |
| RPC privilege | anon/authenticated gọi function mới | Không được EXECUTE; service_role được phép | PostgreSQL permission denied |
| HQ listing | Tenant có module Interior | Bộ lọc và badge nhận diện Bella Interior | Không phân loại thành Mẹ & Bé |

</frozen-after-approval>

## Code Map

- `src/app/hq/components/HqBranchRegistrationModal.tsx` — lựa chọn ngành và payload HQ.
- `src/services/onboarding-actions.ts` — Admin HQ guard, chọn RPC, cập nhật/rollback onboarding.
- `supabase/migrations/` — function mới dành riêng cho Interior; không thay bảng hoặc RPC dùng chung.
- `supabase/migrations/20261106042111_onboard_manufacturing_tenant_without_demo_data.sql` — mẫu no-demo về privilege và bootstrap; không gọi vì hard-code Manufacturing.
- `src/app/hq/components/HqBranchFilters.tsx`, `src/app/hq/hq-dashboard-client.tsx` — lọc ngành.
- `src/app/hq/components/HqBranchTable.tsx` — nhãn ngành.
- Product/Vertical Registry và tenant module đã có `bella_interior`; chỉ xác nhận, không thay đổi.

## Tasks & Acceptance

**Execution:**
- [x] `supabase/migrations/` — tạo migration cộng thêm function Interior-only với validation, đúng module/product key, tenant/admin/MAIN branch atomically, không demo seed; thu hồi quyền PUBLIC/anon/authenticated và grant service_role.
- [x] `src/services/onboarding-actions.ts` — gọi RPC Interior riêng; giữ checkHqAuth, tạo Auth user/rollback và franchise fields; không chạy bootstrap branch trùng.
- [x] `src/app/hq/components/HqBranchRegistrationModal.tsx` — thêm option, product key và business module Interior.
- [x] `src/app/hq/components/HqBranchFilters.tsx` và `src/app/hq/hq-dashboard-client.tsx` — lọc đúng module và nhãn chip.
- [x] `src/app/hq/components/HqBranchTable.tsx` — hiển thị badge Bella Interior.
- [x] `src/types/database.types.ts` — xác nhận cột tenant/org_units đủ dùng; không sửa generated types nếu RPC tiếp tục theo manual server-side cast.

**Acceptance Criteria:**
- Given Admin HQ mở form đăng ký, when chọn Bella Interior, then form gửi product key và business module `bella_interior`.
- Given Admin HQ tạo tenant Interior hợp lệ, when RPC commit, then tenant, admin và đúng một branch MAIN được tạo atomically với product key Interior và chỉ module Interior bật.
- Given onboarding Interior thành công, when đọc tenant mới, then không có package spa, KTV mẫu, customer mẹ/bé hay booking demo.
- Given tác nhân không phải Admin HQ gọi server action, when guard chạy, then bị từ chối trước khi tạo Auth user.
- Given anon hoặc authenticated gọi function trực tiếp, when privilege kiểm tra, then EXECUTE bị từ chối; service_role được gọi.
- Given tenant Interior có trong HQ, when dùng filter hoặc xem bảng, then hiển thị và lọc với nhãn Bella Interior.
- Given migration hoàn thành trong source, when bàn giao nhánh, then không có migration Production apply hay tenant/user Production được tạo.

## Verification

**Commands:**
- `npm run type-check -- --incremental false` — expected: no TypeScript errors; avoids writing .next cache in this worktree.
- `npm run lint -- src/app/hq/components/HqBranchRegistrationModal.tsx src/services/onboarding-actions.ts src/app/hq/components/HqBranchFilters.tsx src/app/hq/hq-dashboard-client.tsx src/app/hq/components/HqBranchTable.tsx` — expected: no lint errors.

**Manual checks:**
- Inspect function body, signature and grants; confirm the Interior path never calls either seeded `onboard_tenant` or Manufacturing-specific RPC.
- Confirm checkHqAuth runs before Auth user creation; no test tenant or Production database operation.

**Execution results:**
- Type-check: PASS (`npm run type-check -- --incremental false`).
- Lint: PASS for the five changed TS/TSX files; ESLint emitted its existing `.eslintignore` deprecation warning.
- Diff whitespace: PASS (`git diff --check`).
- No tests, browser onboarding, local/Production DB operation, migration apply, or tenant creation were performed. Database/runtime acceptance remains NOT_PROVEN until the migration and app change are deployed and verified in an authorized environment.

## Suggested Review Order

**HQ authorization and RPC routing**

- Start with the server entry point; the HQ guard runs before Auth user creation, and Interior has its own no-demo RPC.
  [`onboarding-actions.ts:210`](../src/services/onboarding-actions.ts#L210)

**No-demo persistence and database privilege boundary**

- Review the Interior-only transaction: product/module identity, admin, and exactly one MAIN branch are written together.
  [`20261129034440_onboard_bella_interior_tenant_without_demo_data.sql:3`](../supabase/migrations/20261129034440_onboard_bella_interior_tenant_without_demo_data.sql#L3)

- Confirm EXECUTE is revoked from public application roles and granted only to service_role.
  [`20261129034440_onboard_bella_interior_tenant_without_demo_data.sql:107`](../supabase/migrations/20261129034440_onboard_bella_interior_tenant_without_demo_data.sql#L107)

**HQ selection and tenant visibility**

- The registration option emits the existing Interior product and module keys.
  [`HqBranchRegistrationModal.tsx:114`](../src/app/hq/components/HqBranchRegistrationModal.tsx#L114)

- The existing tenant-module predicate now supports the Interior filter value.
  [`hq-dashboard-client.tsx:760`](../src/app/hq/hq-dashboard-client.tsx#L760)

- The HQ filter control exposes and labels Bella Interior.
  [`HqBranchFilters.tsx:103`](../src/app/hq/components/HqBranchFilters.tsx#L103)

- The tenant table displays an Interior-specific badge.
  [`HqBranchTable.tsx:35`](../src/app/hq/components/HqBranchTable.tsx#L35)

## Release Authorization Amendment — 2026-11-29

The owner explicitly expanded the release authority after implementation: push the onboarding commit, open a PR to `main`, apply this exact additive migration to the verified Production Supabase project after the applicable release gates, and deploy the merged application through the existing Production workflow. This supersedes the original source-only/no-Production-apply boundary for this migration only.

The Production workflow now includes a dedicated, SHA-pinned migration runner for this migration and verifies its exact ledger entry and function ACL before deployment proceeds. This authorization does not request creation of a real or test tenant, user, or demo records. The release remains incomplete until PR checks, a recoverable backup is verified, Production migration read-back, and the exact Production deployment workflow are verified.

Preflight found the Production Supabase organization is on the Free plan and the Management API returned no available backups on 2026-11-29. The migration and deployment remain gated until the required recovery evidence is available.
