# Quyết định nguồn tồn cho luồng sản xuất Interior

## Sự kiện đã kiểm tra

- Màn Kho vật tư Interior trỏ tới `/dashboard/inventory` và dùng `src/services/inventory-actions.ts`, ghi `public.inventory_items.stock_level` và `public.inventory_logs`.
- Tenant hiện có tám vật tư cùng số tồn trong bảng này. Logistics chưa có mặt hàng hoặc số dư cho tenant; các ID trong hai hệ thống chưa có quan hệ được lưu.
- Manufacturing hiện dùng `logistics.items` cho danh mục/BOM và `logistics.inventory` cho tồn theo kho/lô/serial.
- Sao chép số tồn hiện tại sang Logistics rồi giữ nguyên hai luồng nhập/xuất sẽ tạo hai nguồn tồn có thể lệch nhau. Không được thực hiện cách này.

## Quyết định đã xác nhận: giữ nguồn tồn hiện tại

Ngày 2026-12-03, người dùng chọn phương án này. Thực hiện theo quyết định đã duyệt; không cần xác nhận lại.

Giữ `public.inventory_items` làm nguồn tồn của các vật tư đang được sử dụng. Bổ sung adapter tại chủ sở hữu Logistics cho nguồn hiện hữu và lưu mapping ID rõ ràng; Manufacturing tiêu thụ qua hợp đồng công khai, không đọc trực tiếp bảng legacy từ Product. Giữ tồn và xuất kho cho các vật tư này phải khóa cùng dòng `inventory_items`, dùng cùng đơn vị, và ghi cùng sổ `inventory_logs`. Luồng nhập/xuất hiện tại cũng phải kiểm tra số đã giữ trong cùng giao dịch để không lấy vật tư của lệnh khác. Không tự tạo lô/serial từ danh mục không có các trường đó. Các mặt hàng đã có lô/serial trong Logistics vẫn dùng nguồn Logistics; một mặt hàng không có hai nguồn tồn chủ.

Phương án này giữ danh mục và số tồn hiện tại. Người dùng đã xác nhận nguồn này; migration Production và kiểm tra giao dịch rollback đã xác minh adapter, retry, đơn vị nguồn và số dư không đổi. Liên kết từng mặt hàng vào kho vẫn phải được lưu bởi actor quản trị trong ứng dụng; chưa có mapping vĩnh viễn hoặc phát lệnh thực.

## Phương án khác: chuyển nguồn tồn sang Logistics

Tạo mapping ID và chốt snapshot tồn hiện hữu vào một kho thực đã xác nhận; chuyển đồng thời mọi luồng nhập/xuất/điều chỉnh, báo cáo và đối soát sang Logistics. Kho cũ chỉ còn projection đọc để tương thích. Cần chốt thời điểm chuyển, đơn vị, phạm vi kiểm kê và đối soát giá trị; không chạy song song hai luồng ghi độc lập. Đây là thay đổi nguồn tồn và cutover, không phải bản sao dữ liệu hay một migration đơn lẻ.

## Phần có thể tiếp tục độc lập

Quản lý xưởng, chọn xưởng/BOM/hợp đồng từ DB, đọc lại lệnh Manufacturing, và kiểm chứng quyền/transaction của command mới có thể tiếp tục. Phát lệnh sử dụng tám vật tư hiện tại phụ thuộc quyết định nguồn tồn trên.
