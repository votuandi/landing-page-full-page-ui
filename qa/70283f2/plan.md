# Kế hoạch sửa và kiểm thử lại

## 1. QA-01 · P1 · Dự toán khi hóa đơn bằng 0

**Tác động** Người dùng có thể tin rằng chi phí đề xuất dựa trên mức tiêu thụ của họ dù nhu cầu bằng 0. Chưa chứng minh máy chủ lưu thông số sai.

**Tái hiện** Mở t15.localhost:3000, đóng popup nếu hiện, chọn Nhà xưởng, đến Dự toán, nhập 0 rồi nhấn Tab. [Ảnh](evidence/zero.png) và [số đo](evidence/zero.log) cho thấy 0 kWh, slider 10.000.000, giá 9,5 triệu và nút submit còn bật. Dán -100 cũng bị đổi thành số dương.

**Phân tích** `packages/sections/src/calculator/t15.island.tsx` dòng 185–193 chỉ chặn trần ô nhập, còn slider ép vào khoảng min–max. Dòng 248 chỉ chặn bước mái. `packages/core/src/solarCalculator.ts` dùng minKwp cho công suất tối thiểu, giải thích giá dương. Đây là vấn đề kiểm tra đầu vào trước khi hiển thị kết quả. Không tự thay đổi công thức hay coi min của slider là mức hóa đơn tối thiểu hợp lệ.

**Hướng xử lý đề xuất** FE và core viết test tái hiện trước. Phân biệt rỗng, âm, 0 với mức tiêu thụ dương. Khi không hợp lệ, báo lỗi VI/EN liên kết qua aria-describedby và aria-invalid, ẩn kết quả cũ, chặn bước tiếp và không gửi kèm dự toán. Khi dương nhưng ngoài khoảng kéo, giải thích giới hạn và giữ giá trị thật của ô nhập. Kiểm tra cả endpoint nhận dự toán, giữ form tư vấn không cần dự toán hoạt động.

**Điều kiện đóng** Unit cho rỗng, âm, 0, 1, min±1, max±1, dán có dấu phân cách, đổi phân khúc. Playwright t08/t12/t15 kiểm tra bàn phím, mobile, sửa từ sai sang đúng, không POST dự toán sai, 50 triệu vẫn về CMS đúng một lần. Kiểm tra tenant khác không thấy lead.

## 2. DEP-01 · P1 · Audit prod

Chủ trì phụ trách dependency. [Audit](evidence/audit.txt) nêu mysql2 qua @prisma/client → prisma, bản vá từ 3.25.0. DB local là PostgreSQL. Xác minh đường phụ thuộc và phiên bản thực tế bằng pnpm why, đối chiếu lockfile và kiểm tra gói vào runtime. Ưu tiên nâng phụ thuộc cha tương thích, chỉ cân nhắc override có kiểm thử khi cần. Chạy lại audit trước bộ dài, generate Prisma, kiểm tra migrate trên DB tạm, test repository và tenant. Đóng khi không còn high và CI liên quan xanh. Phân loại riêng các cảnh báo còn lại.

## 3. LAB-01 · P2 · Render preset

Chủ trì web. Mở /lab/presets/t01 ở single-site dev, kiểm tra [log](evidence/lab.txt). Next chỉ vào await params ở `apps/web/src/app/(site)/lab/presets/[id]/page.tsx:12`. Tách phần đọc params và searchParams xuống component con trong Suspense với fallback có kích thước ổn định. Giữ gate LAB_ENABLED và 404. Chạy lại t01–t15, theme override, subpage hợp lệ và ID sai, kiểm tra không còn lỗi runtime, nội dung và H1 không đổi, lab vẫn đóng trên production mặc định.

## 4. ENV-01 · P2 · Đo lại trước khi thay đổi hiệu năng

Chủ trì hạ tầng và QA. [Dấu vết dev](evidence/runtime.txt). Chạy từng app với đủ RAM, ghi Redis latency từ cùng môi trường app, thời gian biên dịch và phản hồi riêng. So sánh dev lạnh, dev đã biên dịch và production build trên DB tạm. Đo ít nhất 20 lượt mở /ten-mien và gửi lead mẫu theo giới hạn, ghi p50/p95 và lỗi. Đối chiếu log Redis, DB và bộ nhớ trước khi quyết định sửa. Khi Redis khỏe không được fallback liên tục. Kiểm tra mất Redis vẫn tiếp nhận lead và khôi phục được. Không tăng timeout để che lỗi.

## Cổng kiểm chứng

Chạy doctor, audit, typecheck, lint, unit các package đổi, lint token và bộ e2e theo checks-map, gồm journey nếu đổi calculator. Lưu log, ảnh trước/sau, trạng thái HTTP và đối chiếu CMS. Tách PR theo nguyên nhân. Trước phát hành cần bổ sung kiểm tra quyền, cách ly tenant và publish trên dữ liệu tách biệt theo [checklist](checklist.md).
