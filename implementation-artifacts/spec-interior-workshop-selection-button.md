---
title: 'Mở bước chọn xưởng trước khi đủ điều kiện phát lệnh'
type: 'bugfix'
created: '2026-12-11'
status: 'done'
route: 'one-shot'
baseline_commit: '2ddf691a16670070303197687dad20977b6ed4df'
---

# Mở bước chọn xưởng trước khi đủ điều kiện phát lệnh

## Intent

**Problem:** Nút chuyển xưởng bị vô hiệu hóa cùng điều kiện phát lệnh, khiến Admin/Owner không mở được hộp thoại để chọn xưởng và xem các điều kiện còn thiếu.

**Approach:** Cho phép người có quyền mở hộp thoại chọn xưởng. Giữ nguyên điều kiện bật nút phát lệnh, quyền và kiểm tra server hiện hành; hiển thị rõ trạng thái các điều kiện trong hộp thoại.

## Suggested Review Order

**Mở hộp chọn xưởng theo quyền**

- Điểm vào cho phép chuẩn bị xưởng trước khi đạt điều kiện phát lệnh.
  [`page.tsx:806`](../src/app/dashboard/interior/contracts/page.tsx#L806)

**Giữ chốt trước khi phát lệnh**

- Kiểm tra điều kiện hiện hành vẫn khóa yêu cầu phát lệnh.
  [`ProductionReleaseDialog.tsx:54`](../src/components/interior/ProductionReleaseDialog.tsx#L54)

- Hiển thị điều kiện và trạng thái để người dùng thấy phần còn thiếu.
  [`ProductionReleaseDialog.tsx:77`](../src/components/interior/ProductionReleaseDialog.tsx#L77)
