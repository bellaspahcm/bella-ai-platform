# Đề xuất sửa đường dữ liệu vật tư/ảnh R2

Trạng thái: chủ sở hữu đã duyệt mở rộng và Production; migration RPC đã áp, API/UI và kiểm chứng đang hoàn thiện.

## Bằng chứng

- Localhost dùng Production `lvnvkpyxtuilhrabtlwv`.
- API chi tiết trả `INTERIOR_MATERIAL_IMAGE_READ_FAILED` khi đọc bảng vật tư trực tiếp.
- Production: role authenticated không có SELECT trên cả `id` và `image_object_key` của `interior_design_material_specs`.
- RPC `interior_list_design_revisions` hiện có kiểm quyền và trả vật tư, nhưng chưa trả metadata ảnh.
- API vật tư và proxy ảnh R2 cũng đang đọc/ghi bảng trực tiếp; probe R2 thành công trước đây chưa chứng minh lưu vật tư vào DB hoạt động.

## Phương án khuyến nghị

Giữ bảng đóng; không cấp SELECT/UPDATE trực tiếp để vượt cơ chế bảo vệ. Bổ sung hợp đồng RPC trong Bella Interior và chuyển API sang RPC:

1. Đọc danh sách revision/vật tư kèm trạng thái có ảnh và metadata key có scope; proxy ảnh xác minh vật tư thuộc đúng tenant/project/revision.
2. Tạo/sửa vật tư và ghi image key qua lệnh có kiểm quyền hiện có, tenant từ actor, khóa revision, kiểm tra draft và compare-and-swap. Batch phải cùng transaction; có audit sau persistence.
3. Đã duyệt thì giữ bất biến; phê duyệt dùng RPC chuẩn và yêu cầu bản vẽ hiện có. Không biến thao tác mở khóa thành hạ trạng thái approved trực tiếp.
4. Luồng chỉnh bản đã duyệt dùng revision nháp theo khả năng canonical hiện có; nếu cần quyết định nghiệp vụ mới thì giữ riêng phần đó và trình bày rõ.
5. Áp migration Product-local đã review vào Production; không đổi grant bảng, không service-role fallback, không sửa dữ liệu lịch sử hay tạo dữ liệu nghiệp vụ giả.

## Kiểm chứng

- Kiểm tra actor/project/tenant đúng và sai; không có side effect khi bị từ chối.
- Create/update/ảnh: authorization → persistence → đọc lại; lỗi CAS không xóa ảnh đã commit.
- Giữ nguyên approval lock và rollback khi thiếu bản vẽ hoặc transaction lỗi.
- Đọc thực qua localhost; kiểm tra ghi Production chỉ với vật tư/revision/ảnh thực được xác định, không tạo bản ghi giả để lấy PASS.

## Phương án giới hạn

Chỉ hoàn tất danh mục/điều hướng và vật tư đọc qua RPC hiện có; ảnh hiển thị “chưa khả dụng” khi thiếu metadata. Báo rõ luồng nhập vật tư/R2 chưa sẵn sàng và tách phần sửa DB.
