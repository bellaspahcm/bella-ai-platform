# Audit Bella Interior theo workflow nghiệp vụ — 01/12/2026

## Kết luận

**NOT READY / NOT PROVEN cho vận hành toàn trình.** Đã phát hiện một lỗi cách ly tenant ở bảng lịch Production, các số liệu thương mại/tài chính không nhất quán với nhau, BOQ fallback dữ liệu mẫu, và bộ đếm chứng thư bảo hành bằng 0 dù DB có 17 bản ghi. Một số màn vận hành hiện đã thể hiện trạng thái “chưa có dữ liệu” rõ ràng, nhưng điều đó không chứng minh toàn bộ luồng ghi và quyền hoạt động đúng.

Audit chỉ đọc trên checkout `07c62360759539bfa138560c5613588e6a8de068`, trình duyệt localhost đã đăng nhập bằng Bella Interior Demo Manager, và Supabase Production `lvnvkpyxtuilhrabtlwv`. Không sửa code/runtime/permission/schema/config, không ghi DB, không duyệt, ký nghiệm thu, thanh toán, tạo lệnh, seed, hoặc mở modal nghiệm thu nội bộ có side effect.

## Thứ tự workflow và độ phủ

| Bước | Trang/luồng | Kết quả audit |
|---|---|---|
| 1. Tổng quan & trợ lý | Dashboard, AI Copilot | Trang tải. Dashboard chứa KPI/fallback mẫu còn phải đối chiếu với các trang nguồn. AI hiển thị “RLS secured tenant B”; câu hỏi/đề xuất hành động chưa gửi. |
| 2. Khách hàng → dự án | Customers, Projects, project detail | 27 khách hàng và 25 dự án được hiển thị sau tải; state cache trình duyệt và số liệu mẫu còn xen lẫn. Tạo dự án có thể báo thành công dù API từ chối hoặc mất mạng (F-04). Thông tin project detail/overview/list có tiến độ không khớp (F-05). |
| 3. Lịch & phân công | Schedule | Trang hiển thị 0 việc nhưng gợi ý 100% đúng hạn; phần trăm tiến độ project khác Projects/Overview. Danh sách chọn dự án/người phụ trách khi tạo là hằng số và lưu dạng text (F-06). DB RLS có lỗi cách ly tenant P0 (F-01). |
| 4. Thiết kế → revision → vật liệu | Design Studio, materials | Trang chọn được dự án thật; Golden River báo 0 hạng mục vật liệu, Thảo Điền có CAD. Không ghi thử và không mở khóa revision. Chưa chứng minh end-to-end upload/approval mới trong lần audit này. |
| 5. BOQ → báo giá → hợp đồng | BOQ, Contracts | BOQ hiển thị fixture Villa Sunrise dù selector/URL chuyển Golden River; DB Golden River có 1 BOQ/1 item (F-02). Trang hợp đồng có dữ liệu đọc từ DB, nhưng giá trị hợp đồng hiển thị 550 triệu trong khi cột current contract value là 600 triệu (F-03). |
| 6. Thanh toán → finance → kế toán | Finance, Accounting | Finance có biểu đồ/giao dịch/dossier không phải dữ liệu giao dịch hiện hành và lệch với hợp đồng/milestone DB (F-03). Kế toán ban đầu 0/N-A rồi hiện 3,825 tỷ, vẫn có thông báo thiếu dữ liệu; đối soát trạng thái chưa đáng tin (F-10). Không tạo giao dịch. |
| 7. Sản xuất → kho → lắp đặt | Production, Inventory, Installation | Production có 1 lệnh, 1 hạng mục CNC; chart năng suất/tiến độ đo hiển thị “chưa có dữ liệu” và status cập nhật realtime. Kho có 8 SKU, 498 đơn vị nhưng DB chỉ có 8 log ban đầu, không có log nhập/xuất hoạt động (F-07). Installation mặc định dự án Aqua Bay dù sản xuất đang chọn Golden River; dữ liệu phòng thay đổi từ 0 sang 2 sau khi tải (F-08). |
| 8. Nhật ký → QC → bàn giao | Site Diary, QC/Handover | PWA ban đầu chờ xác thực, sau tải có project được phân công; không gửi báo cáo. QC cho thấy “Đủ điều kiện” với 0 khiếm khuyết trên dự án mặc định (F-09). Không mở “Đợt nghiệm thu nội bộ” vì khi mở có thể POST tạo campaign. Không ký bàn giao. |
| 9. Bảo hành → báo cáo | Warranty, Reports | UI bảo hành báo 0 chứng thư, DB có 17; 13 ticket trên UI khớp 13 DB (F-11). Báo cáo gắn “Đạt chuẩn ISO”/100% đúng tiến độ trong khi không có QC/timeline xác thực đầy đủ (F-12). |
| 10. Quản trị dùng chung | Roles, Settings, Accounting, AI | Đã đọc một tài khoản ADMIN trong browser; không thử quyền bằng các actor/tenant khác, không đổi preset/theme hoặc gán vai trò. Phân quyền đầy đủ chưa được chứng minh. |

## Findings đã xác nhận

### F-01 — P0: RLS của lịch không cô lập tenant

Production cấp `SELECT/INSERT/UPDATE/DELETE` cho role `authenticated` trên `public.interior_scheduled_events`; bốn policy hiện hành dùng `USING (true)` / `WITH CHECK (true)`. Bảng có `tenant_id`; API lịch tự lọc tenant ở một số đường gọi, nhưng quyền trực tiếp qua Supabase Data API không có bộ lọc tenant ở RLS. Vì vậy tài khoản authenticated có thể đọc/sửa/xóa lịch tenant khác khi truy cập bảng trực tiếp. Đây là lỗi cấu hình DB đã chứng minh từ privileges + `pg_policies`, chưa chạy khai thác bằng user thứ hai.

Nguồn: `supabase/migrations/20261123000001_interior_scheduled_events.sql:11-78`; `src/app/api/interior/schedule/route.ts:763-795` (API path có filter tenant, không thay thế RLS).

### F-02 — P1: BOQ không đọc bộ dữ liệu project đã chọn

`/api/interior/boq` chỉ trả nhánh DB khi RPC có `hasBoq: true`; RPC Production `interior_read_boqs` trả `{projectId, boqs, total, totals}` và không có `hasBoq`. Nhánh fallback gọi analytics in-memory. Browser cho thấy BOQ mặc định là Villa Sunrise với 7 cấu kiện mẫu; khi chọn Golden River URL/selector đổi sang project UUID thật nhưng phần thân trở lại Villa Sunrise. Production DB có 20 BOQ toàn tenant, Golden River có 1 BOQ và 1 item. Vì vậy số tiền và cấu kiện trên trang không phải BOQ của project đang chọn.

Nguồn: `src/app/api/interior/boq/route.ts:123-138`; `supabase/migrations/20261109130000_bella_interior_rbac_scopes.sql:1321-1376`; `src/app/dashboard/interior/boq/page.tsx:140-170` (fixture).

### F-03 — P1: Giá trị hợp đồng khác nhau giữa DB, trang hợp đồng và finance

Production DB của Golden River lưu hợp đồng `HD-OPVAL-2478` giá trị hiện hành 600 triệu; hai milestone tổng 550 triệu, đã thu 275 triệu. Trang Contracts hiển thị tổng hợp đồng 550 triệu; Finance/Reports hiển thị 600 triệu. Đây là mâu thuẫn về số gốc: chưa xác định hợp đồng hay tổng milestone là nguồn chuẩn để phát hành và ghi nhận. Không thể dùng các tổng nợ/biên lợi nhuận hiện tại làm căn cứ thu tiền hay báo cáo.

Nguồn: Production read-only aggregate trên `interior_contracts` + `interior_payment_milestones`; UI localhost `/dashboard/interior/contracts`, `/finance`, `/reports`.

### F-04 — P1: Tạo dự án có thể hiển thị “đã lưu” khi API thất bại

Handler không kiểm tra `response.ok`/`success` trước khi append dự án local và đặt `createdSuccessProject`; nhánh catch cũng dựng local project success. Repro tất định trong bộ nhớ: response 403 cho kết quả hiển thị success, thêm 1 dự án local bằng ID tự sinh và không báo lỗi. Đây là source/handler proof, không gửi POST lên Production trong audit này.

Nguồn: `src/app/dashboard/interior/projects/page.tsx:403-547`; thông báo “đã được lưu vào hệ thống” tại `:1687-1697`.

### F-05 — P1: Các trang dự án cho cùng project báo tiến độ khác nhau

Golden River được quan sát ở overview 25%, Projects 75%, Schedule 60%, project detail “chưa có dữ liệu”. Không có một công thức/trường canonical dùng xuyên suốt. Tiến độ đang dùng cho điều phối/báo cáo có thể dẫn đến đánh giá sai stage hoặc hẹn ngày.

Nguồn: browser localhost `/dashboard/interior`, `/projects`, `/projects/dc8de5be-7061-4722-b546-d277029da870`, `/schedule`.

### F-06 — P1: Lịch dùng danh sách text thay cho quan hệ project/assignee thật

Form tạo schedule chỉ lấy project và người phụ trách từ `CANONICAL_PROJECTS`/`ASSIGNEES`; POST lưu `project_name` và `assignee_name`, không có `project_id`/`user_id`. Ngoài ra DELETE handler có thể báo thành công/đóng modal dù API trả 403; repro trong bộ nhớ cho kết quả success notice với HTTP 403. Không tạo/sửa/xóa lịch thật khi audit.

Nguồn: `src/app/dashboard/interior/schedule/page.tsx:131-151,1842-1864`; `src/app/api/interior/schedule/route.ts:835-887`; handler DELETE `src/app/dashboard/interior/schedule/page.tsx:449-475`.

### F-07 — P1: Số tồn kho là opening seed, chưa có nhật ký vận hành

UI hiển thị 8 SKU/498 đơn vị/260,14 triệu. DB Production có 8 item của tenant và đúng 8 log, tất cả lý do `initial`; không có log mua vào/xuất dùng trong lịch sử hiện tại. Mã nguồn chứa starter catalog với đúng số lượng/giá đó, nhưng chỉ nạp khi người dùng bấm “nạp danh mục”; không tự chạy trong lần mở trang. Đây là tồn đầu kỳ từ dữ liệu khởi tạo, chưa phải bằng chứng tồn kho đã đối soát với phiếu nhập/xuất thực tế.

Nguồn: `src/app/dashboard/inventory/InteriorInventoryView.tsx:80-170,547-571`; Production read-only aggregate `inventory_items`, `inventory_logs`.

### F-08 — P1: Điều hướng không giữ project scope giữa sản xuất và thi công

Trang Production chọn Golden River, nhưng trang Installation/QC mặc định Aqua Bay (`INT-2024-004`). Liên kết Production → Installation không chuyển `projectId`; các trang Installation và QC ưu tiên hạt giống project mặc định/không lấy URL scope nhất quán. Người dùng có thể thao tác/đọc sai công trình nếu không tự đổi selector.

Nguồn: `src/app/dashboard/interior/production/page.tsx:424`; `src/app/dashboard/interior/installation/page.tsx:227,277-279`; `src/app/dashboard/interior/qc-handover/page.tsx:184,231-232`.

### F-09 — P1: QC đưa ra trạng thái sẵn sàng bàn giao chỉ từ danh sách lỗi rỗng

Trên project mặc định, UI hiển thị “ĐỦ ĐIỀU KIỆN” và nút tiến hành ký số dù list có 0 lỗi/0 dữ liệu xác nhận. Trạng thái rỗng không đủ bằng chứng để chứng minh đã kiểm định hoặc đủ pháp lý/kỹ thuật. Không nhấn ký. Modal “Đợt nghiệm thu nội bộ (O4)” có thể tự POST tạo campaign trong quá trình mở khi không có campaign; đã cố ý không mở.

Nguồn: browser `/dashboard/interior/qc-handover`; `src/app/dashboard/interior/qc-handover/acceptance-session-modal.tsx:151-175`.

### F-10 — P1: Sổ cái tự báo khỏe khi dữ liệu đối soát chưa đầy đủ

Browser lần tải đầu báo nguồn cũ 0đ, ledger N/Ađ nhưng health 100/100 và preflight đạt; sau tải lại, ledger hiển thị 3,825 tỷ nhưng nguồn cũ vẫn 0đ và có cảnh báo “một phần dữ liệu ... chưa tải được”. Trạng thái “khỏe/đạt” không khớp với thiếu dữ liệu đối chiếu. Chưa đọc hết từng bút toán vì mục tiêu là audit quy trình Interior, không ghi sổ.

Nguồn: browser `/dashboard/accounting`; không xem đây là bằng chứng số ledger là đúng/sai.

### F-11 — P1: 17 chứng thư thật bị UI loại bỏ do sai camelCase/snake_case

Production DB có 17 certificates, 13 warranty tickets. RPC `interior_list_warranty_certificates` trả `certificateNumber`, `effectiveDate`, `expirationDate` (camelCase); `InteriorWarrantyAnalyticsService` chỉ chấp nhận `certificate_number`, `effective_date`, `expiration_date` (snake_case). Runtime vì thế báo 0 chứng thư, trong khi ticket count 13 đúng với DB. Có thể che mất thời hạn bảo hành và danh sách cần chăm sóc.

Nguồn: `supabase/migrations/20261109130000_bella_interior_rbac_scopes.sql:1150-1174`; `src/products/bella-interior/services/interior-warranty-analytics.service.ts:50-115`; browser `/dashboard/interior/warranty`.

### F-12 — P1: Báo cáo gán kết luận đúng hạn/ISO không có dữ liệu chứng minh

Browser báo 25/25 đúng tiến độ, 0 lỗi nghiêm trọng và “Đạt chuẩn ISO”; nhiều rows có COGS 0 và margin 0, trong khi finance sinh tổng doanh thu, margin và giao dịch giả lập khác. Source Reports có nhãn ISO khi số lỗi critical bằng 0, kể cả không có bằng chứng QC; nhánh DB bỏ qua lỗi truy vấn và mặc định projects không `delayed` là đúng tiến độ. Đây là nhãn kết luận vượt quá dữ liệu đầu vào.

Nguồn: `src/products/bella-interior/services/interior-reports-analytics.service.ts:433-498,611`; browser `/dashboard/interior/reports`.

### F-13 — P2: Finance chart, cashflow và giao dịch là số dựng sẵn trong đường DB

UI Finance trộn số tổng hợp từ DB với chart theo tháng, cơ cấu giá vốn, dòng tiền, khoản nợ và giao dịch cố định. Cùng lúc UI cho Golden River 600 triệu/COGS 0/lãi 100%, trong khi hợp đồng/milestone có cấu trúc khác. Không dùng dashboard hiện tại làm nguồn chốt P&L/thu nợ.

Nguồn: `src/products/bella-interior/services/interior-finance-analytics.service.ts:201-294,467-573,845-847`; browser `/dashboard/interior/finance`.

### F-14 — P2: Cache customer không gắn tenant và trạng thái lỗi ghi có thể bị che

Customer cache dùng key cố định `bella_interior_crm_local_customers`, lưu dữ liệu liên hệ trên browser cùng origin và overlay dữ liệu local lên API. PATCH status không kiểm tra HTTP/body trước khi giữ trạng thái optimistic. Điều này có thể làm lộ/hiển thị dữ liệu của phiên tenant trước trong cùng browser và làm người dùng tin thay đổi đã lưu; chưa chạy hai tenant để chứng minh lộ thực tế.

Nguồn: `src/app/dashboard/interior/customers/page.tsx:309-345,489-565,580`.

## Gaps / chưa chứng minh

- Chỉ quan sát một browser user là ADMIN; không có kết quả từ SALES, DESIGNER, PM, ACCOUNTANT, QC, SITE_MANAGER, WARRANTY hay tenant thứ hai. Không kết luận “RBAC pass” từ role simulator.
- Không chạy UI→DB positive write vì đó là ghi dữ liệu Production. Các create/approve/pay/release/handover endpoints chưa chứng minh hoạt động khi user thật sử dụng.
- Không thử upload file Design Studio/Materials mới; không xác nhận luồng scan/khôi phục R2 hay nội dung từng file trong lần audit này. Những kết quả R2 của PR #641 là bằng chứng task cũ, không thay thế UI-to-DB workflow.
- Không mở modal O4 có POST tự động; không ký bàn giao; không tạo thanh toán/nhật ký/lệnh sản xuất.
- Không xác minh dự án nào là data pilot/demo có chủ đích và dự án nào là Production data cần chuyển đổi; vì vậy không đề nghị xóa/chỉnh record nào từ audit này.
- Routes trong manifest có `/dashboard/interior/handover` nhưng không tìm thấy `page.tsx`; chưa kết luận URL 404 hoặc redirect runtime.
- Chi tiết `collected_amount` từng phần bị mapper bỏ qua trong Contracts (`src/products/bella-interior/services/interior-contract-analytics.service.ts:1389-1444`), nhưng DB hiện có 0 milestone trả một phần; đây là nguy cơ chưa có ảnh hưởng runtime được xác nhận.

## Ưu tiên khắc phục theo thứ tự

1. Khóa cách ly RLS và privileges `interior_scheduled_events` trước khi mở lịch cho mọi tenant.
2. Sửa project scoping/navigation xuyên production → installation → QC; khóa khả năng đưa ra “đủ điều kiện” chỉ dựa trên danh sách rỗng.
3. Đồng bộ API/RPC BOQ, hiện projectId trong selector phải quyết định dữ liệu trả về; bỏ fallback mẫu ở luồng vận hành.
4. Chốt nguồn chuẩn contract value/milestone, sau đó sửa Finance, Reports và Accounting để không hiển thị số/nhãn giả.
5. Sửa adapter Warranty theo response RPC camelCase; xác minh các certificates và hạn bảo hành hiển thị theo project.
6. Sửa false-success ở tạo project/lịch/customer; gắn schedule vào project ID/user ID thực và namespace customer cache theo tenant.
7. Đánh dấu rõ tồn kho opening seed so với chứng từ nhập/xuất; không coi số khởi tạo là kiểm kê thật.
8. Sau khi các phần trên sửa xong, xác minh theo từng vai trò/tenant và chạy luồng ghi ở môi trường được phép riêng; bằng chứng audit này không thay thế kiểm thử đó.

## Checkout và trạng thái audit

- Branch/HEAD: detached HEAD `07c62360759539bfa138560c5613588e6a8de068` (release PR #641).
- Thay đổi runtime/database: không có.
- File audit này là untracked artifact trong checkout; chưa commit/push/PR.
- CI/release PR #641 đã PASS ở task trước, không phải xác nhận toàn trình cho các finding trong audit này.
