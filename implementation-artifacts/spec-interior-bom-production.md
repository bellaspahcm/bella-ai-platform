---
title: 'Bella Interior — lập BOM và phát lệnh theo dữ liệu thực'
type: 'feature'
created: '2026-12-02'
status: 'in-progress'
baseline_commit: 'c22ed12c0ddfdfa67146ab84f5dba2bb33da29df'
context:
  - '{project-root}/implementation-artifacts/interior-bom-manufacturing-change-map-20261202.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Tab BOM của Interior chưa lấy hoặc lưu BOM thực; adapter sản xuất đang đóng và Production chưa có bảng Manufacturing. Vì vậy không thể lập, duyệt BOM hay phát lệnh đáng tin cậy từ Interior.

**Approach:** Cho phép nhập và duyệt BOM tại Interior trên dữ liệu Manufacturing có thẩm quyền, gắn chính xác với dự án/hạng mục và vật tư kho. Kết nối phát lệnh qua hợp đồng Manufacturing khi chuỗi thương mại, BOM, xưởng và điều kiện vật tư đều hợp lệ.

## Boundaries & Constraints

**Always:** Admin, Owner và người dùng được ủy quyền cụ thể được lập và duyệt BOM; chỉ Admin/Owner có quyền duyệt workflow được phát lệnh. Kiểm quyền và phạm vi tenant/dự án/xưởng trên máy chủ và DB, kể cả truy cập trực tiếp. Phiên bản BOM đã duyệt bất biến; sửa đổi tạo phiên bản mới. Dùng định danh dự án, mặt hàng, vật tư và vị trí kho thực do người vận hành chọn; lưu vết người lập/người duyệt, thời gian, revision và nguồn lệnh. Phát lệnh gắn đúng revision thiết kế, BOQ, báo giá, hợp đồng và bằng chứng khách hàng theo hợp đồng Interior. Giữ fail-closed khi thiếu điều kiện và ngăn phát trùng khi retry/đồng thời.

**Ask First:** Quy tắc nghiệp vụ mới không thể suy ra từ hợp đồng hoặc người dùng; thay đổi quyền/scope vượt ủy quyền nêu trên; thay đổi Kernel đóng băng hoặc nguồn tài chính/tồn kho.

**Never:** Bỏ qua hợp đồng Manufacturing/Logistics, tạo bản sao nguồn thật BOM, coi mẫu vật liệu là tồn kho, tự gán chi nhánh thành xưởng, tự thêm tồn kho hoặc BOM mẫu, dùng service-role hoặc grants rộng để vượt RLS, phát lệnh thiếu nguồn thương mại hoặc thông báo thành công trước khi lưu. Không tự chỉnh hợp đồng hay milestone 50 triệu chưa có điều khoản.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|---|---|---|---|
| BOM_DRAFT | Dự án và hạng mục hợp lệ; người có quyền nhập vật tư thực, định mức, đơn vị, hao hụt | Lưu và đọc lại cùng dự án, đúng phiên bản và actor | Số lượng không hợp lệ, vật tư/đơn vị sai scope hoặc lỗi lưu: báo lỗi, không báo thành công |
| BOM_APPROVE | Admin/Owner hoặc người được ủy quyền duyệt BOM hợp lệ | Lưu trạng thái approved cùng người và thời điểm duyệt; revision không thể chỉnh | Người không có quyền, tenant/dự án khác, draft rỗng hoặc revision cũ: từ chối |
| ORDER_RELEASE | Admin/Owner đủ quyền workflow, xưởng/kho hợp lệ, BOM approved khớp hạng mục, đủ vật tư và nguồn thương mại hợp lệ | Tạo/phát lệnh qua Manufacturing, lưu liên kết chính xác và chỉ một kết quả cho cùng idempotency key | Không cho tạo/phát khi điều kiện chưa chứng minh; hiển thị lý do có thể xử lý |
| CONCURRENT_RETRY | Hai yêu cầu hoặc retry cùng khóa/nội dung | Không tạo hai lệnh; trả kết quả đã lưu | Khóa trùng với nội dung khác hoặc lỗi một phần: báo xung đột, không phát trùng |
| ACCESS_DIRECT | User thiếu quyền hoặc khác dự án/tenant truy cập API hoặc Data API | Không đọc/ghi vượt phạm vi, không đổi BOM đã duyệt hoặc trực tiếp phát lệnh | Từ chối phía DB và API |

</frozen-after-approval>

## Code Map

- `src/app/dashboard/interior/boq/page.tsx` — tab BOM hiện luôn nhận mảng rỗng từ DB.
- `src/app/dashboard/interior/production/page.tsx` — màn phát lệnh hiện đóng.
- `src/products/bella-interior/lib/server-context.ts`, `role-authorization.ts` và các RPC RBAC Interior — nguồn actor, quyền và scope; bổ sung quyền BOM có thể ủy quyền.
- `src/products/bella-interior/services/commercial-intake-validation.service.ts` và `ports/interior-production-request.port.ts` — chuỗi thương mại, phiên bản và cổng tích hợp; kiểm tra runtime và tính nguyên tử thay vì chỉ dựa vào `notes`.
- `src/products/bella-interior/adapters/platform-manufacturing.adapter.ts` — adapter hiện fail-closed, chỉ mở khi xác thực actor/xưởng và xử lý từng hạng mục đã chứng minh.
- `src/platform/manufacturing/manufacturing-slice1.service.ts`, `operational-runtime.ts`, `ports.ts` và `src/app/api/manufacturing/operational-readiness/route.ts` — khả năng BOM, nhu cầu vật tư và phát lệnh thuộc chủ sở hữu Manufacturing.
- `supabase/migrations/20261010010000_create_manufacturing_slice1_foundation.sql` và các migration Manufacturing/Interior liên quan — baseline schema; quyền trực tiếp hiện quá rộng, không áp nguyên trạng.
- `src/platform/logistics/contracts/inventory.contract.ts` — hợp đồng tồn khả dụng; không suy ra tồn từ `interior_design_material_specs`.

## Tasks & Acceptance

**Execution:**
- [ ] `implementation-artifacts/interior-bom-manufacturing-change-map-20261202.md` — hoàn thiện quyết định tích hợp, danh mục migration phụ thuộc và biên quyền/khôi phục trước khi sửa DB.
- [ ] `supabase/migrations/` — tạo migration additive có thứ tự, bảo vệ tenant/dự án và trạng thái approved, quyền ủy quyền BOM và audit; khắc phục direct Data API bypass mà vẫn tương thích hợp đồng sở hữu. Kiểm tra ledger và trạng thái thực trước áp dụng.
- [ ] `src/products/bella-interior/lib/server-context.ts` và `src/app/api/interior/` — endpoints có actor/scope tin cậy, quyền BOM riêng và xử lý lỗi; không nhận tenant/role từ client.
- [ ] `src/products/bella-interior/adapters/platform-manufacturing.adapter.ts` và chủ sở hữu Manufacturing — nối BOM/order và lưu immutable lineage theo từng hạng mục, đảm bảo idempotency nguyên tử, quyền xưởng và kiểm chứng tồn tại thời điểm phát.
- [ ] `src/app/dashboard/interior/boq/page.tsx` và `production/page.tsx` — hiển thị/lập/duyệt BOM, chọn các liên kết thực, trạng thái tải/lỗi và điều kiện phát lệnh; giữ giao diện hiện tại.
- [ ] `src/products/bella-interior/__tests__/` và kiểm thử DB/RLS — bao phủ toàn bộ ma trận, cross-tenant/project, direct API, race, retry, lỗi giữa các bước và tính bất biến revision.
- [ ] `implementation-artifacts/interior-bom-manufacturing-change-map-20261202.md` — ghi kết quả source, kiểm thử, migration ledger, CI và xác minh Production riêng biệt.

**Acceptance Criteria:**
- Given dự án hợp lệ, when người có quyền lập và duyệt BOM, then dữ liệu được đọc lại đúng hạng mục và revision sau reload.
- Given BOM đã duyệt cùng chuỗi thương mại và vật tư hợp lệ, when Admin/Owner có quyền workflow phát lệnh, then lệnh được lưu một lần với nguồn và xưởng chính xác.
- Given thiếu dữ liệu, quyền hoặc sự nhất quán, when người dùng thử phát lệnh, then thao tác bị từ chối và không tạo trạng thái thành công giả.

## Design Notes

Production hiện có danh mục vật liệu và `public.inventory_items` riêng nhưng chưa chứng minh mapping. Tồn Logistics tham chiếu `logistics.items`, và tenant demo chưa có item, vị trí hay số dư Logistics; cần liên kết thực có xác minh, không ghép tự động theo tên. Xưởng vật lý duy nhất vẫn cần một tổ chức và vị trí kho được cấu hình/ủy quyền rõ. Kiểm tra tồn đã lưu không đồng nghĩa đặt chỗ tồn; phải dùng khả năng Logistics có thẩm quyền hoặc giữ phát lệnh đóng khi chưa chứng minh race-safety.

## Verification

- Chạy kiểm thử mới và hồi quy liên quan; lint/typecheck và gate kiến trúc tương ứng.
- Đọc lại migration catalog, ACL/RLS và kết quả dùng actor thật sau Production deploy; không tạo dữ liệu hoặc lệnh giả trên Production để thử.
- CI Production chạy tự động theo chỉ đạo; tách kết quả CI, rollout và chứng cứ luồng người dùng thật.
