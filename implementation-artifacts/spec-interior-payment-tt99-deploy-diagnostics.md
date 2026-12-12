---
title: 'Phân loại lỗi deploy Migration Interior an toàn'
type: 'bugfix'
created: '2026-12-11'
status: 'done'
route: 'one-shot'
---

# Phân loại lỗi deploy migration Interior payment và TT99

## Intent

**Problem:** Một số lỗi runner tự tạo trong transaction thiếu mã phân loại nên chỉ hiện `UNCLASSIFIED`; bộ lọc thông báo an toàn cũng chỉ khớp tiền tố, có thể ghi thêm phần đuôi không được duyệt.

**Approach:** Giữ read-back detail ở mức mã lỗi tổng quát để không công bố trạng thái kiểm soát Production qua log CI; phân loại các lỗi runner nội bộ bằng mã tĩnh. Lỗi DB, SQL, credentials và dữ liệu Production vẫn không được ghi ra log.

## Suggested Review Order

- Giữ nguyên danh sách predicate fail-closed và chỉ trả mã tổng quát ra log.
  [`apply-interior-payment-tt99-migrations.cjs:160`](../scripts/apply-interior-payment-tt99-migrations.cjs#L160)

- Phân loại lỗi runner theo suffix cố định gắn với tên migration đã pin.
  [`apply-interior-payment-tt99-migrations.cjs:40`](../scripts/apply-interior-payment-tt99-migrations.cjs#L40)

- Giữ thông báo chung cho mọi lỗi ngoài các trường hợp đã phân loại.
  [`apply-interior-payment-tt99-migrations.cjs:275`](../scripts/apply-interior-payment-tt99-migrations.cjs#L275)
