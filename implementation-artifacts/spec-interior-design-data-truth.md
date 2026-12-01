---
title: 'Design Studio: danh mục và hồ sơ dùng dữ liệu thực'
type: 'bugfix'
created: '2026-12-01'
status: 'done'
baseline_commit: '9b0ebdb8b6e8d45f01a0ab5ed10e20e4a3b80bc1'
---

<frozen-after-approval reason="human-owned intent">

## Intent

**Problem:** Danh mục dùng số/ảnh mẫu, sai mapping và bộ lọc revision. Chi tiết còn vật liệu và kết luận đạt chuẩn giả; quay lại danh mục bị lỗi.

**Approach:** Đọc đúng API/RPC hiện có; giữ bố cục/theme và quy trình ghi. Hoàn thiện luồng danh mục → tìm/lọc → chi tiết → quay lại → tải lại. Chủ sở hữu duyệt mở rộng ngày 01/12/2026: sửa RPC vật tư/ảnh R2 và áp Production theo proposal-interior-material-rpc-access.md; giữ bảng đóng và approved lock.

## Boundaries & Constraints

**Always:** Giữ tenant/project scope và dữ liệu bị che theo quyền. Revision mới nhất quyết định trạng thái; asset theo active approved → latest approved → latest, như luồng hiện tại. Vật liệu phải thuộc revision đang trình bày, ảnh qua proxy R2 riêng tư. Thiếu dữ liệu/lỗi/quyền phải có trạng thái riêng.

**Ask First:** Thay đổi quy tắc duyệt, active pointer lịch sử, ACL, schema hoặc hợp đồng Kernel.

**Never:** Tạo dữ liệu nghiệp vụ giả, sửa bản ghi approved để thử, dùng service role né RLS, thay số thiếu bằng số mẫu; refactor ngoài Interior.

## I/O & Edge-Case Matrix

| State | Expected |
|---|---|
| Approved, 0 asset | Đã duyệt; 0 phối cảnh/bản vẽ, không ảnh mẫu |
| Active cũ, draft mới | Trạng thái latest và asset vận hành phân biệt rõ |
| Không có quyền thiết kế/tài chính | Không lộ asset/ngân sách, không suy diễn số 0 |
| Lỗi/đổi dự án/đổi actor | Báo lỗi, retry; không áp response cũ sang scope mới |
| Có/không vật liệu | Chỉ dữ liệu revision thực; không suy ra kiểm định từ approvedForUse |

</frozen-after-approval>

## Code Map

- `src/app/api/interior/projects/route.ts`: list có quyền, bổ sung tùy chọn summary.
- `src/app/api/interior/design/route.ts`: snapshot chi tiết, vật liệu, R2.
- `src/app/dashboard/interior/design/page.tsx`: mapping, bộ lọc, URL, empty/error.
- `src/products/bella-interior/lib/`: mapper/hook Product-local, tái sử dụng mẫu refresh Production.
- `src/products/bella-interior/__tests__/`: regression API/UI.
- `src/app/api/interior/materials/` và `dashboard/interior/materials/page.tsx`: RPC có quyền, revision nháp rõ ràng, ảnh R2 và CAS.
- `src/app/api/interior/upload/route.ts`, `design/files/[blobId]/[filename]/route.ts` và `lib/design-file-storage.ts`: tệp riêng tư theo project/revision, reference có xác thực và URL ký ngắn hạn.
- `supabase/migrations/20261201024937_interior_material_rpc_access.sql`, `20261201030300_interior_design_asset_commands.sql`: lệnh Product-local có audit, đã áp Production.

## Tasks & Acceptance

**Execution:**
- [x] Bổ sung summary bằng `interior_list_design_portfolio_summaries`, giữ list mặc định tương thích; không mở quyền mới.
- [x] Mapping camelCase; đếm/ảnh theo asset thực; lọc revision riêng với giai đoạn dự án.
- [x] Xóa seed chi tiết và chuẩn hóa vật liệu theo revision, ảnh R2; không khẳng định kiểm định.
- [x] Đồng bộ URL hai chiều; retry, refresh/focus và invalidation Realtime có fallback, chống stale scope; không báo live giả.
- [x] Kiểm tra các ca trong matrix và luồng đọc thật trên localhost/DB.
- [x] RPC ghi/xóa tài sản Design Studio, đọc revision được chọn rõ ràng, upload ghi đúng project/revision và đọc lại; không fallback in-memory hay báo thành công khi DB lỗi. Giữ upload hiện bị chặn khi thiếu private storage.
- [x] RPC đọc/ghi vật tư, CAS image key; chuyển API khỏi truy cập bảng trực tiếp; kiểm tra quyền và transaction, áp Production sau review.

**Acceptance Criteria:**
- Given PRJ-OPVAL-0566, when mở danh mục, then ngân sách 1,2 tỷ và số tệp 0 khớp DB.
- Given tìm khách hàng/lọc approved, when thao tác, then trả đúng dự án được phép xem; ảnh không đổi do vị trí.
- Given mở/thoát chi tiết và Back/Forward, when điều hướng, then URL và màn hình thống nhất, không giữ dữ liệu scope cũ.

## Design Notes

Change Map: EXISTING_CAPABILITY_REUSE + BACKEND_EXTENSION trong Interior. Chủ sở hữu: interior_projects, interior_design_revisions/assets/material_specs. Không đổi public Kernel contract. Danh mục không cần migration. RPC vật tư/ảnh bổ sung bằng migration đã được chủ sở hữu duyệt riêng; không cấp quyền bảng trực tiếp. Realtime chỉ invalidation, dữ liệu luôn đọc lại qua API; fallback và trạng thái mất kết nối phải trung thực.

## Verification

- Jest API/UI: mapping, revision, quyền, lỗi, race, navigation, refresh.
- TypeScript, changed-file ESLint, diff check và Architecture Guard theo repo.
- Browser localhost đối chiếu DB Production chỉ đọc; không ghi dữ liệu thử. Luồng upload/approve giữ regression hiện có; không tuyên bố đã thử ghi Production nếu chưa chạy.
- Commit/PR/release theo quyền đã cấp và gate repo; không thêm nhãn CI E2E.

## Spec Change Log

- 01/12/2026: Browser bắt lỗi đọc metadata ảnh; Production xác nhận authenticated không có SELECT bảng vật tư. Chủ sở hữu duyệt proposal mở rộng RPC/Production. KEEP: mapping, revision/asset selection, URL navigation, redaction, bảng đóng; không dùng grant rộng hay service role để né lỗi.

## Execution Evidence

- Nhánh `codex/interior-design-data-truth`, baseline như frontmatter; phần triển khai và review hoàn tất, phát hành theo quyền đã cấp.
- Jest mới: 4 suites / 26 tests PASS (mapping, quyền API, lỗi/race/tenant refresh, material snapshot); cần chạy lại phần affected sau hoàn tất RPC.
- Browser localhost: Golden River 1,2 tỷ/0 asset; Thảo Điền Pearl 0 phối cảnh/2 bản vẽ/1 tài liệu; tìm khách hàng có kết quả; approved filter 22 dự án khớp Production. Quay lại danh mục, Back và Forward đồng bộ URL/màn hình. Chi tiết vật liệu từ RPC, không kết luận kiểm định.
- Pre-apply SQL review độc lập `material_rpc_security`: phát hiện lock inversion insert/approve; đã bỏ project FOR UPDATE trước revision lock, review lại không còn P1/P2 trong phạm vi nguồn. Chưa chứng minh thực thi DB/concurrency.
- Dữ liệu lịch sử: URL `interior/blueprints/DET-04.dwg` dùng bởi 2 bản ghi Thảo Điền Pearl trả HTTP 404 (HEAD). Số asset DB không chứng minh tệp tồn tại. Không sửa URL, tạo binary hay sửa approved record để che khoảng trống này.
- Migration đã áp Production: canonical version `20261201024937_interior_material_rpc_access.sql` (SQL giữ nguyên từ file CLI tạo lúc 02:38:52 UTC). Read-back 5 functions tồn tại; authenticated EXECUTE=true, anon/service_role=false; bảng vật tư SELECT/UPDATE=false; 12 vật tư/22 revision không đổi. Không có dữ liệu nghiệp vụ thử được tạo/sửa.

- 01/12/2026: Lead xác minh authenticated không có SELECT/INSERT/UPDATE trên revisions/assets; add_visual chỉ lưu in-memory, add_drawing/document bỏ qua lỗi DB; mở rộng cùng mục tiêu dữ liệu thật qua RPC Product-local create/delete có audit và khóa draft. Upload route hiện trả INTERIOR_PRIVATE_STORAGE_NOT_CONFIGURED; giữ nguyên chặn bảo mật, không tự mở lại public R2. Historical DWG 404 là gap dữ liệu, không sửa approved để thử.
- 01/12/2026: Hoàn thiện điều kiện private-storage bằng bucket/config riêng tư đã được duyệt: namespace design-files tách biệt material-images, upload tối đa 4 MiB, kiểm tra định dạng/bytes và draft trước PUT. DB chỉ lưu reference app; download xác thực lại project/revision và reference đã persistence trước khi ký GET 60 giây. Không cấu hình bucket/credentials/quyền công khai mới. Tệp orphan riêng tư sau lỗi DB không chắc commit được giữ; chưa có cleanup tự động.
- Migration asset canonical `20261201030300_interior_design_asset_commands.sql`: create/delete có revision lock và audit cùng transaction. Read-back authenticated EXECUTE=true, anon/service_role=false; bảng asset vẫn đóng, 3 asset không đổi. Review SQL độc lập không còn P1/P2.
- Probe R2 bằng tệp kết nối sinh tự động, không phải hồ sơ nghiệp vụ: PUT thành công, signed GET 200 đúng bytes, unsigned GET 400, document attachment/octet-stream; URL ký hết hạn trả 403 sau 65 giây; đã xóa đúng object probe. Không ghi DB nghiệp vụ và không coi probe là E2E nhập hồ sơ.
- Browser trang vật tư Thảo Điền Pearl đọc 4 vật tư từ RPC, không ảnh mẫu; revision approved khóa thêm/sửa ảnh và xác nhận mẫu. Không tạo draft để thử trên Production.
- Kiểm tra hồi quy: 16 suites/158 tests PASS; sau review chỉ thay page và test upload, chạy lại suite affected 10/10 PASS (thêm 5 ca, tổng phạm vi 163 tests). TypeScript toàn repo PASS trước các patch review; TypeScript scoped Design sau patch PASS; changed-file ESLint, Architecture Guard, diff-check và zero-downtime 2 migrations PASS.
- Review độc lập blind/edge/acceptance: các finding patch đã sửa (reset modal khi refresh, revision race trong upload, đọc lại sau commit lỗi, giấy tài liệu và trạng thái ký/duyệt giả); reviewer kiểm lại không còn finding trong phần patch. URL của asset lịch sử và quy tắc duyệt canonical được giữ: bản ghi có URL không chứng minh binary đang tồn tại. Không bổ sung attestation vật lý hay thay đổi điều kiện duyệt.

## Suggested Review Order

**Nguồn dữ liệu và revision**

- Đọc summary tùy chọn qua quyền dự án hiện có.
  [projects/route.ts:55](../src/app/api/interior/projects/route.ts#L55)
- Phân biệt revision mới nhất và hồ sơ vận hành, giữ số liệu thiếu trung thực.
  [design-catalogue.ts:48](../src/products/bella-interior/lib/design-catalogue.ts#L48)
- Snapshot chi tiết không seed, vật tư cùng revision được trình bày.
  [design/route.ts:61](../src/app/api/interior/design/route.ts#L61)

**Persistence và cách ly**

- RPC vật tư giữ bảng đóng, draft lock, CAS và audit.
  [material_rpc_access.sql:36](../supabase/migrations/20261201024937_interior_material_rpc_access.sql#L36)
- Lệnh asset ghi và audit cùng transaction, khóa revision.
  [design_asset_commands.sql:2](../supabase/migrations/20261201030300_interior_design_asset_commands.sql#L2)
- Download kiểm tra reference đã lưu trước khi cấp URL ký ngắn hạn.
  [files/route.ts:9](../src/app/api/interior/design/files/[blobId]/[filename]/route.ts#L9)

**Giao diện và kiểm tra**

- Refresh chỉ invalidation và có fallback, dữ liệu luôn đọc lại có quyền.
  [use-design-catalogue.ts:8](../src/products/bella-interior/lib/use-design-catalogue.ts#L8)
- Kiểm tra race, form, lỗi đọc lại và nội dung tài liệu trung thực.
  [design-upload-page.test.tsx:33](../src/products/bella-interior/__tests__/design-upload-page.test.tsx#L33)
