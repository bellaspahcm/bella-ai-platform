---
title: 'Sản xuất Interior: dữ liệu thật và cập nhật trực tiếp'
type: 'bugfix'
created: '2026-11-30'
status: 'done'
baseline_commit: '9090b8373e3bd94581ab40052cdb780c6516252a'
context:
  - 'docs/governance/BELLA_AI_CODING_CONSTITUTION.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Dashboard sản xuất trộn DB với số mẫu; công đoạn, phần trăm, người phụ trách và cảnh báo chưa đáng tin. Trang chưa tự cập nhật.

**Approach:** Đọc các trường đã lưu, bỏ fallback mẫu, thể hiện thiếu dữ liệu rõ ràng và dùng Realtime hiện có để tải lại API.

## Boundaries & Constraints

**Always:** Giữ quy trình ghi, quyền và giao diện/theme đã duyệt. Mọi truy vấn giới hạn tenant và dự án hợp lệ bằng client người dùng. Không suy diễn phần trăm từ tên trạng thái.

**Ask First:** Quy tắc tính hiệu suất/tiến độ chưa có nguồn; thay đổi quyền, schema hoặc public contract Manufacturing.

**Never:** Ghi/bù lịch sử, tự chuyển công đoạn, dựng dữ liệu giả, mở khóa adapter phát lệnh hoặc đọc bảng nội bộ Manufacturing.

## I/O & Edge-Case Matrix

| Tình huống | Kết quả |
|---|---|
| Có lệnh/hạng mục | Hiện mã, dự án, vùng phòng, công đoạn và người phụ trách từ DB |
| Thiếu phần trăm/lịch sử/năng suất | “Chưa có dữ liệu”, không 0% giả hoặc đường mẫu |
| Không có lệnh | Danh sách rỗng và số đếm 0 |
| DB lỗi | API lỗi, trang báo lỗi/thử lại; không mock |
| Dự án không hợp lệ/không được đọc | Không thay bằng dự án đầu tiên; không lộ dữ liệu |
| DB thay đổi | Tải lại API qua subscription; bỏ kết quả cũ khi đổi dự án |

</frozen-after-approval>

## Code Map

- `src/products/bella-interior/services/interior-production-analytics.service.ts`: ánh xạ DB và số đếm.
- `src/products/bella-interior/domain/production-overview.types.ts`: biểu diễn dữ liệu thiếu.
- `src/products/bella-interior/domain/interior-query.types.ts`: trường DB đang có.
- `src/products/bella-interior/domain/manufacturing-install/types.ts`: 9 mã công đoạn tracking hiện hữu.
- `src/products/bella-interior/lib/operational-audit-trail.ts`: lịch sử và lead time.
- `src/app/api/interior/production/analytics/route.ts`: API có auth/productionRead.
- `src/app/dashboard/interior/production/page.tsx`: panels, lọc, selector, refresh, subscription.

## Change Map / Architecture Gate

**Classification:** EXISTING_CAPABILITY_REUSE + BACKEND_EXTENSION trong read model Product. **Gate: PASS cho phạm vi dưới đây**; user đã duyệt spec và triển khai ngày 30/11/2026.

**Ownership:** Interior sở hữu tracking hiện hữu trong `interior_projects`, `interior_production_orders`, `interior_production_order_items`. Manufacturing vẫn sở hữu routing/engine; adapter hiện đóng và không được thay đổi.

**Evidence:** Catalog Production 30/11: audit fields có sẵn; hai bảng đã bật Realtime. 17 lệnh/18 items; chưa có started/completed/history. Chưa có nguồn năng suất xưởng. Snapshot khảo sát không thay thế phạm vi tenant của API.

**Authority:** User yêu cầu sửa mapping/hard-code. Dùng API/client/RLS hiện có. Migration: NOT_APPLICABLE. Rollback: revert ứng dụng.

## Tasks & Acceptance

**Execution:**
- [x] Service/types: đọc audit, manager, item stages theo project/order; xử lý errors.
- [x] Panels: đếm status gốc, cảnh báo deadline thực; bỏ trend/sparkline mẫu.
- [x] Công đoạn: hiện trạng thái tracking và số items thực; không gán phần trăm bằng ordinal.
- [x] Charts: chỉ vẽ khi có nguồn/ngữ nghĩa; thiếu dữ liệu dùng unavailable.
- [x] Page: audit/lead time thật; search/tab/filter cùng nguồn. “7 ngày” chưa có series phải báo chưa khả dụng.
- [x] Realtime: scoped subscription, debounce, cleanup, refresh khi focus; báo mất kết nối.
- [x] Tests: mapping, isolation, error, empty, null, mixed stages, request race.

**Acceptance Criteria:**
- Given dữ liệu lưu, when mở/chọn dự án, then bảng và panels phản ánh đúng phạm vi đó.
- Given thiếu nguồn, when xem chart/KPI, then không xuất hiện số mẫu, tên giả hoặc phần trăm suy diễn.
- Given thay đổi được commit trong DB, when subscription nhận event, then UI tải lại và hiển thị dữ liệu mới.
- Given đổi dự án, when request cũ về, then không ghi đè dữ liệu hiện tại.

## Spec Change Log

## Verification

- Chạy Jest cho analytics/API/refresh có liên quan; lint và TypeScript phạm vi sửa.
- Browser đối chiếu API/DB read-only; kiểm tra empty/error, selector, refresh/realtime. Không tạo dữ liệu Production để kiểm chứng.
- Review diff, CI/PR/Production theo quyền release đã có; tách bằng chứng data/realtime với build/health.

## Verification Evidence (30/11/2026)

- Source: ESLint các file sửa PASS. Bốn suite analytics/API/lifecycle/refresh: 48 tests PASS. TypeScript toàn repo PASS trên bản patch cuối (node node_modules/typescript/bin/tsc --noEmit --pretty false --incremental false, exit0).
- Browser local, client đăng nhập Production: PRJ-OPVAL-0566 hiển thị 1 lệnh order_released, 1 item cutting_cnc, manager thật. INT-THD-2026 hiển thị 0 lệnh. SQL read-only đối chiếu hai dự án khớp.
- Browser: search không khớp -> empty, reset -> row; premium filter, tab, chuyển project và audit modal đã kiểm tra. Không có số mẫu 82% hoặc biểu đồ giả.
- Realtime: browser đã SUBSCRIBED; event invalidation/debounce/reconnect/race/cleanup được kiểm tra unit. Chưa có mutation thực qua DB để chứng minh live event end-to-end vì spec không cho tạo dữ liệu Production để thử.
- QA roles: blind hunter chỉ đọc diff; edge hunter đọc các nhánh liên quan; acceptance auditor đối chiếu spec/Constitution. Ownership read-only, không sửa code hoặc DB.

## Review Triage

- PATCH, đã sửa: actor thiếu tên vẫn bị gán Quản lý; tôn trọng missingDataLabel, giữ defaults cũ cho caller khác.
- PATCH, đã sửa: phục hồi chọn project sau404 bằng lựa chọn thủ công; không tự thay bằng project đầu.
- PATCH, đã sửa: coalescing chống starvation/abort khi event liên tục;60s safety refresh khi tab visible.
- PATCH, đã sửa: pagination dùng cursor id, presentation giữ thứ tự created_at. Không dùng offset thay đổi theo dữ liệu đồng thời.
- ESLint refs rule: actor/tenant sở hữu cache dùng state; che cache cũ ngay khi identity đổi.
- Blind/edge/acceptance review v2: không còn P1/P2. Event DB thực E2E vẫn NOT_PROVEN như evidence trên.

## QA Ownership

ROLE: QA & Testing (blind, edge, acceptance)
SKILL: bmad-quick-dev Step4; bmad-review-adversarial-general; bmad-review-edge-case-hunter
WHY REQUIRED: review độc lập mapping, isolation, refresh.
INPUTS: diff; acceptance reviewer thêm spec/Constitution.
OUTPUTS: findings/triage, current v2 không còn P1/P2.
OWNERSHIP BOUNDARY: read-only; Lead duy nhất sửa source; không truy cập DB.
EVIDENCE REQUIRED: vị trí/trigger cụ thể; tests và runtime do Lead ghi riêng.

## Suggested Review Order

- Đọc các nguồn theo tenant/project; lỗi không trả số mẫu.
  [interior-production-analytics.service.ts:89](../src/products/bella-interior/services/interior-production-analytics.service.ts#L89)

- Đếm trạng thái và phân bố công đoạn thật.
  [interior-production-analytics.service.ts:125](../src/products/bella-interior/services/interior-production-analytics.service.ts#L125)

- Loại request cũ và đồng bộ quyền sở hữu cache.
  [use-production-overview.ts:43](../src/products/bella-interior/lib/use-production-overview.ts#L43)

- Subscription chỉ invalidation; đọc dữ liệu qua API.
  [use-production-overview.ts:125](../src/products/bella-interior/lib/use-production-overview.ts#L125)

- Binding UI, bộ lọc, empty/error và missing-data.
  [page.tsx:250](../src/app/dashboard/interior/production/page.tsx#L250)

- Regression mapping và thiếu dữ liệu.
  [production-analytics.test.ts:36](../src/products/bella-interior/__tests__/production-analytics.test.ts#L36)

- Regression stream/race/reconnect.
  [use-production-overview.test.tsx:24](../src/products/bella-interior/__tests__/use-production-overview.test.tsx#L24)

## Local Seal

48 tests / 4 suites PASS; changed-file ESLint PASS; full TypeScript PASS; Architecture Guard checked12 staged files PASS. Implementation reviewed locally. Publication/Production verification tracked separately in PR/workflow; this is not a Go-Live or real DB-event E2E claim. VS Code command unavailable; spec review links remain available here.
