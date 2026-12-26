# Kế hoạch triển khai ngày 26/12/2026

1. DEP-01 cập nhật override có sẵn, giữ Prisma và kiểm tra lockfile, audit.
2. QA-01 thêm test biên cho parseLead và giao diện t15, wizard t12. Giữ giá trị dương ngoài khoảng kéo nếu trong trần cũ. Không cho phép dự toán sai qua API, không đổi công thức.
3. ENV-01 kiểm tra lần đọc Redis đầu tiên khi kết nối chưa sẵn sàng. Chờ có giới hạn và giữ fallback khi mất kết nối. Đo lại tốc độ, không tăng timeout toàn cục.
4. LAB-01 đối chiếu các route lab dùng params, chạy lại 15 preset. Xác minh typecheck, lint, test và Edge trước khi kết luận.

## Kết quả sau sửa

- **QA-01** Cùng một component phục vụ t12 và t15. Khi giá trị rỗng, âm hoặc bằng 0, hiển thị lỗi VI/EN, ẩn thanh trượt, kết quả và form, không lưu dự toán mới. Chặn chuyển bước khi hóa đơn chưa hợp lệ. Nếu số dương nằm ngoài khoảng kéo, thay thanh trượt bằng chú thích và giữ trần nhập cũ. API kiểm tra số tiền nguyên dương cho trường hóa đơn chuẩn của calculator. Không bắt buộc trường này với form khác.
- **DEP-01** Cập nhật override mysql2 3.22.0 → 3.25.0. Audit prod mức high trả mã 0. Còn 9 moderate và 2 low.
- **LAB-01** Tái hiện lỗi Next trên hai route lab preset và chuyển đổi t15. Chọn `instant = false` ở từng page theo quy ước lab có sẵn để chờ params và searchParams trước khi render fixture. Lựa chọn này giữ bố cục lab ổn định khi chụp ảnh. Gate LAB_ENABLED vẫn ở layout. [Edge trên 15 preset](retest/edge-presets.txt) trả HTTP 200, một H1, không tràn ngang ở 1440 và 390, không có pageerror. Log dev không phát sinh thêm lỗi runtime params sau sửa.
- **ENV-01** Test Redis thật trước sửa báo subscriber chưa sẵn sàng ở lần đọc đầu. Sau sửa dùng chung thời gian chờ khởi động tối đa một giây, giữ fallback khi mất kết nối. Test khởi động, pub/sub và reconnect đều đạt. Redis local 20 PING có P95 0,56 ms. Sau khi build xong, Chromium vào /ten-mien 20 lần bằng owner t15, chờ load và H1, trung vị 198 ms, P95 267 ms, tối đa 368 ms. Lần thử khi build chưa hoàn tất bị timeout ở bước đăng nhập, không tính vào mẫu. Chưa chứng minh hết timeout của bộ đếm rate limit hoặc độ trễ khi dev thiếu bộ nhớ. Không đổi timeout toàn hệ thống.

[Log kiểm tra](retest/checks.txt) ghi 399 test qua, không bỏ qua test nào trên web, sections và visual. Typecheck, lint, lint token đạt. Lint còn 87 cảnh báo.

## Xác minh production local

Build admin và web thành công. Playwright Chromium qua 10/10 ca conversion và 6/6 ca journey, gồm báo giá t08/t12/t15, giỏ t13/t15, popup t13 và đối chiếu hộp thư tenant khác. Bộ journey tạo lead mẫu trên tenant thử nghiệm riêng, không chạy worker.

Playwright MCP trên Edge Windows xác nhận [t12 mobile](retest/fixed-t12.png) và [t15 desktop](retest/fixed-t15.png). [Log](retest/edge-bill.txt) lần lượt ghi variant, dữ liệu nhập, giá trị hiển thị, aria-invalid, trạng thái hiện kết quả, hiện form và khả năng đi tiếp. Popup được tắt trong phiên kiểm thử riêng của calculator.

## Skill đã dùng

Định vị bằng codegraph. Dùng ponytail, test-driven-development, debugging-and-error-recovery, webapp-testing và verification-before-completion.

## Kiểm tra bổ sung sau review PR #103

Hai test trong core đã tái hiện việc nhận số lẻ qua URL và đính kèm dự toán 0 đồng từ bộ nhớ cũ. Test API cũng tái hiện việc bỏ qua giá trị null. Đã dùng chung điều kiện kiểm tra hóa đơn khi đọc bộ nhớ và xử lý yêu cầu lead, loại số lẻ hoặc vượt ngưỡng số nguyên an toàn khi điền sẵn. Lượt đọc Redis đầu tiên chờ cả đăng ký kênh lẫn kết nối lệnh dù bên nào sẵn sàng trước.

[Log kiểm tra lại](retest/review.txt) gồm 441 test qua trên core, sections, web và visual. Core đạt 99,66% dòng. Với bản build production local, 20 yêu cầu báo giá tuần tự chia đều trên hai tenant thử nghiệm t12 và t15 trả 20 ID khác nhau. Trung vị 14 ms, P95 30 ms. Hóa đơn 0 trả 400. Khi dừng Redis dùng riêng cho phép thử, API vẫn lưu lead và trả 200 sau 1.251 ms. Bật lại Redis, API trả 200 sau 35 ms và Redis ghi nhận bộ đếm mới. Đây là phép thử trên máy local, chưa đo tải đồng thời.

Lab khi tắt trả 404. Khi bật, t03 đổi theme sang t15 và hai trang con hợp lệ đều trả 200. ID hoặc trang con không có trong preset trả 404.

Dùng thêm receiving-code-review để kiểm chứng từng phát hiện.
