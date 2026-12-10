---
title: 'Khôi phục xác nhận nội bộ khi khách đã đồng ý ký hợp đồng'
type: bugfix
created: '2026-12-10'
status: done
baseline_commit: '94cf32805b0cc7587ace083eb815d5a629b2f4c5'
context: []
---

<frozen-after-approval reason="authorized by prior user decisions on Owner/Admin self-approval and internal confirmation of customer consent">

## Intent

**Problem:** Người có quyền chọn xác nhận ký nội bộ nhưng thao tác thất bại với thông báo chung. Nút cũng đang lấy nhầm quyền gửi yêu cầu cho khách thay vì quyền ký hợp đồng.

**Approach:** Nối thao tác vào RPC có kiểm tra tenant, dự án, quyền, trạng thái, căn cứ khách đồng ý và phân tách người tạo/người duyệt. Ghi audit riêng cho xác nhận nội bộ, giữ nguyên bằng chứng chữ ký số thật; sửa UI và trả lỗi nghiệp vụ cụ thể.

## Boundaries & Constraints

**Always:** Owner/Admin được tự xác nhận trong phạm vi dự án; người được cấp quyền khác phải khác người tạo. PM trở xuống cần người duyệt khác. Khách hàng phải xác nhận trước; xác nhận nội bộ không giả lập file/chữ ký số. Giữ RLS, audit, tenant/project isolation và guard chuyển trạng thái hiện hữu.

**Ask First:** Thay đổi quy tắc duyệt khác với quyết định đã chốt hoặc áp migration trực tiếp lên Production.

**Never:** Ghi trực tiếp bảng từ client, cấp grant bảng rộng, dùng service role, bỏ guard chữ ký/báo giá, tự tạo dữ liệu xác nhận hoặc gửi email tự động.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| HAPPY_PATH | Hợp đồng chờ ký, báo giá được khách chấp thuận, người có quyền, có căn cứ | Atomic signoff audit và trạng thái Đã ký | Hiển thị thành công, tải lại hồ sơ |
| SELF_APPROVAL | Người tạo thuộc PM trở xuống | Không chuyển trạng thái | Nêu rõ cần người duyệt khác |
| OLD_CONTRACT | Không biết người tạo | Owner/Admin xử lý; vai trò khác bị chặn an toàn | Nêu rõ thiếu lịch sử người tạo |
| INVALID_LINEAGE | Hợp đồng/báo giá sai dự án hoặc không còn chờ ký | Không ghi audit, không đổi trạng thái | Nêu cụ thể bước cần kiểm tra |
| FEATURE_NOT_DEPLOYED | RPC chưa có ở môi trường | Không giả báo thành công | Báo tính năng/migration chưa triển khai |
| PENDING_LINK | Có link ký hợp đồng đang chờ | Thu hồi link cũ cùng giao dịch ký nội bộ | Thông báo link đã hết hiệu lực |

</frozen-after-approval>

## Code Map

- `src/app/dashboard/interior/contracts/page.tsx` -- quyền mở workflow và mapping quyền signoff.
- `src/app/dashboard/interior/contracts/commercial-workflow-modal.tsx` -- nhập căn cứ và gửi signoff.
- `src/app/api/interior/contracts/route.ts` -- xác thực request, gọi RPC, ánh xạ lỗi.
- `src/products/bella-interior/repositories/supabase.repository.ts` -- client RPC có kiểu.
- `src/products/bella-interior/domain/contract-overview.types.ts` -- hợp đồng quyền UI/API.
- `supabase/migrations/20261210130000_interior_internal_contract_signoff.sql` -- audit, guard và RPC DB.

## Tasks & Acceptance

**Execution:**
- [x] Nối quyền signoff riêng từ API đến tất cả điểm mở modal.
- [x] Đổi đường ghi trực tiếp thành RPC nguyên tử; xác thực tenant, project, quyền, trạng thái, consent, separation of duties.
- [x] Ghi audit nội bộ riêng, thay link ký hợp đồng đang chờ cùng giao dịch, bảo toàn luồng chữ ký số thật và trigger tài chính hiện hữu.
- [x] Trả thông báo theo điều kiện thất bại, gồm trường hợp migration chưa triển khai.
- [x] Hoàn tất rà soát source/SQL và kiểm tra vệ sinh diff; không chạy test theo chỉ dẫn phiên.

**Acceptance Criteria:**
- Given người có quyền và hợp đồng đủ điều kiện, when xác nhận với căn cứ khách đã đồng ý, then audit và chuyển trạng thái diễn ra nguyên tử.
- Given người tạo thuộc PM trở xuống hoặc không rõ người tạo, when tự duyệt, then hệ thống chặn và nêu đúng lý do.
- Given không có quyền, sai dự án, báo giá chưa được chấp thuận, hoặc RPC chưa được triển khai, when gửi yêu cầu, then không đổi trạng thái và trả lỗi hành động được.
- Given khách ký bằng link và tải chữ ký thật, when luồng hiện hữu xử lý, then yêu cầu hash/tệp chữ ký vẫn nguyên vẹn.
- Given link ký khách đang chờ, when người có quyền ghi nhận đồng ý nội bộ, then link đó được đánh dấu superseded nguyên tử và không còn dùng để ký.

## Spec Change Log

- 2026-12-10: Created from the current approval failure and prior approved role/customer-consent policy. Keep customer signature evidence validation intact. Supersede any still-pending contract link atomically when internal signoff wins.

## Verification

**Commands:**
- `git diff --check` -- expected: no whitespace errors.

**Manual checks:**
- Inspect permission mapping, API-to-RPC arguments, SQL grants/RLS, immutable creator, status guard, and error mapping. Automated tests/typecheck/lint are not run in this task.

## Suggested Review Order

**Luồng request và lỗi**

- Đây là điểm vào: quyền ký riêng và ghi nhận signoff qua RPC, không upsert trực tiếp.
  [route.ts:705](../src/app/api/interior/contracts/route.ts#L705)

- RPC repository khóa request vào đúng project, contract và căn cứ khách đồng ý.
  [supabase.repository.ts:1940](../src/products/bella-interior/repositories/supabase.repository.ts#L1940)

**Guard và audit dữ liệu**

- Guard giữ nguyên xác minh hash chữ ký số; nhánh nội bộ dùng audit riêng.
  [20261210130000_interior_internal_contract_signoff.sql:60](../supabase/migrations/20261210130000_interior_internal_contract_signoff.sql#L60)

- Trigger thu hồi link đang chờ và chuyển trạng thái hợp đồng trong cùng giao dịch.
  [20261210130000_interior_internal_contract_signoff.sql:127](../supabase/migrations/20261210130000_interior_internal_contract_signoff.sql#L127)

- RPC kiểm tenant, project, quyền và tách người tạo khỏi người duyệt.
  [20261210130000_interior_internal_contract_signoff.sql:231](../supabase/migrations/20261210130000_interior_internal_contract_signoff.sql#L231)

**Quyền và giao diện**

- Action API dùng contractSign; quyền signoff không còn phụ thuộc quyền gửi link.
  [server-context.ts:296](../src/products/bella-interior/lib/server-context.ts#L296)

- Trang cho phép người chỉ có quyền ký mở đúng workflow hợp đồng.
  [page.tsx:282](../src/app/dashboard/interior/contracts/page.tsx#L282)

- Modal dịch mã lỗi cụ thể và nói rõ đây không phải chữ ký số của khách.
  [commercial-workflow-modal.tsx:194](../src/app/dashboard/interior/contracts/commercial-workflow-modal.tsx#L194)

- Response type khai báo quyền riêng; API trả field này cho trang.
  [contract-overview.types.ts:208](../src/products/bella-interior/domain/contract-overview.types.ts#L208)
