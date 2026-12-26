# Kế hoạch kiểm thử 70283f2

Ưu tiên P0 cho luồng tạo doanh thu, xác thực và dữ liệu. P1 cho trải nghiệm chính và quản trị. P2 cho tương thích mở rộng. Chỉ các phép thử có kết quả trong báo cáo mới được tính đã chạy.

| ID | Ưu tiên | Công việc và điều kiện đạt |
|---|---|---|
| WEB | P0 | Mở từng tenant t01–t15, kiểm tra HTTP, tiêu đề, H1, section, lỗi JS và tài nguyên. Host lạ hoặc đường dẫn sai phải báo lỗi phù hợp. |
| CAL | P0 | Chọn nhà xưởng, nhập 50 triệu, kiểm tra cập nhật giá và kết quả. Thử rỗng, 0, âm, giới hạn trên, đổi phân khúc. |
| LEAD | P0 | Chặn tên và số sai, gửi báo giá hợp lệ, kiểm tra phản hồi và đúng nguồn, dự toán, phân khúc trong CMS. Thử gửi lặp và mất mạng. |
| AUTH | P0 | Truy cập CMS chưa đăng nhập, đăng nhập owner, đăng xuất, truy cập lại. Kiểm tra tenant khác và tài khoản viewer. |
| CART | P1 | Thêm sản phẩm, tăng giảm, tải lại, xoá, gửi giỏ và so khớp CMS. |
| UI | P1 | Desktop 1440 và mobile 390, kiểm tra tràn ngang, menu, CTA, popup, đóng bằng Esc, nhãn, focus bàn phím, ảnh, tương phản. |
| CMS | P1 | Tổng quan, hộp thư và tìm kiếm, nội dung, media, giao diện, tên miền. Kiểm tra trạng thái rỗng và quyền theo gói. |
| PUB | P1 | Trên tenant dùng riêng, sửa nháp, xem trước, xuất bản, kiểm tra cache, khôi phục và kiểm tra worker với adapter giả. |
| EXT | P2 | Tablet, zoom 200%, VI/EN, giảm chuyển động, tắt JS, tải chậm, trình duyệt khác, kiểm tra hiệu năng bản production. |
