# @solar/platform

Cấu hình toàn nền tảng (`PlatformSetting`, D19): schema zod và giá trị mặc định trong code, không phụ thuộc DB.

- `SETTINGS`: mọi key hợp lệ, gồm `features.disabled`, `cms.maintenance`, `site.defaults`, `email.offers`, `ops.alerts`.
- `parseSetting(key, raw)`: kiểm trước khi ghi, lỗi tiếng Việt theo đường dẫn trường.
- `readSettings(rows)`: đọc khoan dung. Key lạ bị bỏ qua và ghi log, giá trị hỏng dùng mặc định.

Đọc và ghi DB nằm ở `@solar/db` (`forPlatform(db).settings`, `loadRuntimeSettings`). Thêm key: khai vào `SETTINGS`, thêm tiêu đề và nhãn ở
`apps/console/src/app/cau-hinh/copy.ts`. App dùng role runtime cần đọc thì thêm vào hàm SQL `platform_runtime_settings()`.
Không lưu mật khẩu hoặc token ở đây vì giá trị được ghi vào nhật ký.
