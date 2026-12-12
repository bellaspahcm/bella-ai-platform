---
title: 'Giữ link báo giá hiển thị sau khi tạo'
type: 'bugfix'
created: '2026-12-10'
status: 'done'
route: 'one-shot'
---

# Giữ link báo giá hiển thị sau khi tạo

## Intent

**Problem:** Link duyệt báo giá được tạo thành công nhưng biến mất trước khi người dùng sao chép, vì tải lại dữ liệu dự án bật trạng thái loading toàn trang và unmount modal đang giữ token một lần.

**Approach:** Sau khi máy chủ trả token, giữ token trong modal, khóa đóng đến lúc nhận được token, tải mới dữ liệu modal/trang ở chế độ nền và giữ dữ liệu cũ nếu tải nền lỗi. Gắn link với đúng mã báo giá/hợp đồng, rồi tự cuộn đến nó. Giữ nguyên endpoint, quyền, token một lần và quy tắc khách hàng chấp thuận.

## Suggested Review Order

- [page.tsx](../src/app/dashboard/interior/contracts/page.tsx) — kiểm tra refresh nền không unmount trang và không xóa dữ liệu cũ khi lỗi.
- [commercial-workflow-modal.tsx](../src/app/dashboard/interior/contracts/commercial-workflow-modal.tsx) — kiểm tra link được đưa vào tầm nhìn và các nút sao chép/mở vẫn dùng token trả về.
