# Báo cáo QA ngày 25/12/2026

[Xem kết quả sau sửa ngày 26/12/2026](implementation.md). Phần dưới ghi nhận hiện trạng trước sửa.

**Đề xuất tạm giữ phát hành luồng dự toán** cho tới khi xử lý QA-01. Đường đi từ dự toán hợp lệ đến CMS hoạt động trên t15. Đợt này là kiểm thử chọn lọc trên dev, chưa đủ căn cứ duyệt production.

[Checklist](checklist.md) · [Kế hoạch sửa](plan.md) · [Bằng chứng](evidence/)

## Môi trường và phạm vi

- Git `mono-repo-multi-tenent`, HEAD và origin cùng SHA `70283f28f5d164151a80eb9d193705ff47be4ab3` sau pull fast-forward.
- WSL2, Node 24, Next dev webpack, PostgreSQL và Redis local có sẵn. Không reset DB. Web 3000 và CMS 3300. Worker tắt để không xử lý hàng đợi cũ. Một lead [DỮ LIỆU MẪU] QA 70283f2 được lưu tại demo-t15. Kiểm tra outbox trước khi chạy worker có kết nối thật.
- Edge 159.0.4402.78 theo liên kết HTTPS mặc định Windows, profile QA riêng. Playwright MCP 0.0.88 chạy qua stdio trên Windows, CDP tới Edge, gọi browser_run_code_unsafe. Kiểm tra mobile bằng viewport, chưa dùng thiết bị cảm ứng thật. Một số tiện ích được cài tự động, log dev có thuộc tính data-gr-ext-installed.
- Host thật trong seed là t12.localhost và t15.localhost. Lab dùng chế độ single-site. Không dùng kết quả lab để kết luận về quyền, nội dung hoặc gói tenant.

## Kết quả theo phép thử

| ID | Kết quả | Quan sát và bằng chứng |
|---|---|---|
| WEB-01 | Đạt | [t15](evidence/t15-desktop.png) và [t12](evidence/t12-desktop.png) HTTP 200, mỗi trang 1 H1, lần lượt 26 và 16 section. [Log](evidence/public.log) ghi width, scrollWidth, số H1, section, ảnh tải xong bị lỗi. |
| WEB-02 | Đạt | Host qa-unknown70283 và URL /qa-missing70283 trên t15 trả 404. [Trang sai đường dẫn](evidence/t15-404-mobile.png) có lối quay lại. |
| UI-01 | Đạt | 1440×900 và 390×844 không tràn ngang trang chủ. [t15](evidence/t15-200-mobile.png), [t12](evidence/t12-200-mobile.png). Biểu tượng Next ở góc trái thuộc dev. |
| UI-02 | Đạt | [Menu](evidence/menu.png) cuộn đến [cuối](evidence/menu-end.png), tâm ba CTA cuối nhận được tương tác. Esc đóng và trả focus về Mở menu. [Log](evidence/mobile.log). Popup tư vấn xuất hiện khi cuộn và đóng bằng Esc trước khi chọn phân khúc. |
| CAL-01 | Đạt | Chọn Nhà xưởng từ thẻ phân khúc, radio factory được chọn. Nhập 50000000 → 50.000.000, kết quả 1,55 tỷ. [Log](evidence/calc2.log). Kiểm tra đồng bộ, chưa đối chiếu công thức độc lập. |
| CAL-02 | **Lỗi QA-01** | Xóa giá trị hoặc nhập 0 vẫn có chi phí. [Ảnh](evidence/zero.png) và [log sau Tab](evidence/zero.log). Dán -100 thành 100. |
| LEAD-01 | Đạt | [Số 123 bị báo sai](evidence/calc.png), sau sửa và tick đồng ý chỉ thấy một POST trong log web. |
| LEAD-02 | Đạt | [POST /api/lead trả 200 có ID](evidence/lead.log). [CMS tìm theo tên QA duy nhất](evidence/inbox.log) có 1 dòng, nguồn Dự toán chi phí, Nhà xưởng, hóa đơn 50 triệu, chi phí 1.553.250.000 đ. Chưa xác nhận thông báo thành công phía khách. |
| CART-01 | Đạt | Thêm [tấm pin Nova](evidence/cart.png), mở giỏ, tăng 1 → 2, giảm về 1, xóa, [giỏ về 0](evidence/mobile.log). [Thao tác](evidence/actions.log). |
| AUTH-01 | Đạt | [Log](evidence/login.log) truy cập /lead khi chưa đăng nhập chuyển sang /dang-nhap, đăng nhập owner đúng tenant hiện Tổng quan. |
| CMS-01 | Đạt khi kiểm lại | [Năm trang](evidence/admin2.log) HTTP 200 đúng H1, không tràn ngang tại chiều rộng 921px. Chỉ kiểm tra mở trang. [Lần đầu](evidence/cms.log) /ten-mien vượt 80 giây chờ load. Lần sau chờ DOMContentLoaded và H1 nên chưa chứng minh hết chậm. |
| ENV-01 | Cần đo lại | Redis có PONG nhưng dev log báo fallback cache và bộ đếm bộ nhớ. POST đầu mất 19,1 giây gồm 13,8 giây biên dịch. WSL có lúc dùng gần hết 4 GiB swap. |
| DEP-01 | **Không đạt** | [Audit prod](evidence/audit.txt) có 1 high, 10 moderate, 2 low. Không kết luận khả năng khai thác từ audit. |

[Đo lại console](evidence/repeat.log) không lặp cảnh báo hydration trên hai lượt vào trang chủ không chụp ảnh. Diff ban đầu có caret-color do lúc chụp. Cảnh báo script trên 404 cũng không lặp trong lần đo này. Chưa đủ bằng chứng coi là lỗi ứng dụng.

## Lab preset

[Log Playwright](evidence/matrix.log) ghi ID, HTTP, hai nhóm số đo desktop/mobile và danh sách pageerror. Mỗi nhóm gồm số H1, số section, độ tràn ngang (px) và số ảnh đã tải xong nhưng bị lỗi. Cả 15 trang có một H1, không tràn ngang, không ghi nhận ảnh hỏng đã tải hay pageerror tại lúc đo. Chưa cuộn hết nội dung lazy-load hoặc chấm từng chi tiết thẩm mỹ.

**LAB-01 · Lỗi dùng chung** [Next dev](evidence/lab.txt) báo đọc dữ liệu runtime ngoài Suspense trên tuyến /lab/presets/[id] dù trang trả 200. Không suy rộng sang trang tenant.

| Preset và ảnh 390px | HTTP | Section 1440px | Section 390px |
|---|---|---|---|
| [t01](evidence/lab-t01.png) | 200 | 7 | 7 |
| [t02](evidence/lab-t02.png) | 200 | 6 | 6 |
| [t03](evidence/lab-t03.png) | 200 | 9 | 9 |
| [t04](evidence/lab-t04.png) | 200 | 8 | 8 |
| [t05](evidence/lab-t05.png) | 200 | 14 | 14 |
| [t06](evidence/lab-t06.png) | 200 | 12 | 12 |
| [t07](evidence/lab-t07.png) | 200 | 15 | 15 |
| [t08](evidence/lab-t08.png) | 200 | 15 | 15 |
| [t09](evidence/lab-t09.png) | 200 | 12 | 12 |
| [t10](evidence/lab-t10.png) | 200 | 17 | 17 |
| [t11](evidence/lab-t11.png) | 200 | 10 | 10 |
| [t12](evidence/lab-t12.png) | 200 | 16 | 16 |
| [t13](evidence/lab-t13.png) | 200 | 16 | 16 |
| [t14](evidence/lab-t14.png) | 200 | 19 | 19 |
| [t15](evidence/lab-t15.png) | 200 | 26 | 26 |

## Chưa kiểm tra

Chưa gửi hóa đơn 0 lên máy chủ, chưa thử gửi trùng, mất mạng, giới hạn trên, gửi giỏ và tải lại giỏ. Chưa kiểm tra đăng xuất, viewer, cách ly hộp thư hai tenant, sửa dữ liệu CMS, publish, worker, tích hợp gửi thật và EXT. Chưa chạy toàn bộ CI, lint, typecheck hay unit test. Không thay đổi mã sản phẩm.
