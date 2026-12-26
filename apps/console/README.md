# Console vận hành nền tảng

Ứng dụng chỉ dùng tài khoản PlatformAdmin. Đặt `PLATFORM_DATABASE_URL` trỏ tới PostgreSQL với role `app_platform`, `PLATFORM_DOMAIN` là tên miền gốc, chẳng hạn `solar.example.com`. Sinh `CONSOLE_SESSION_SECRET` riêng bằng `openssl rand -hex 32` và lưu trong kho bí mật. Không dùng lại khóa admin. Cấu hình `REDIS_URL` để các replica chia sẻ bộ đếm giới hạn đăng nhập.

## Khởi tạo

Sau khi migrate bằng role owner, tạo tài khoản đầu tiên trên cơ sở dữ liệu chưa có super admin. Mật khẩu lấy từ stdin. Trong Bash, thay email và tên trước khi chạy.

```bash
read -rs -p 'Mật khẩu mới: ' password
printf '%s\n' "$password" | pnpm console:create-admin admin@example.com 'Quản trị nền tảng'
unset password
pnpm --filter console dev
```

Với `PLATFORM_DOMAIN=solar.localhost`, mở `http://console.solar.localhost:3002/dang-nhap`. Đăng nhập bằng mật khẩu, nhập khóa thiết lập vào ứng dụng TOTP và xác nhận mã sáu chữ số. Những lần sau phải nhập mã ngay tại màn hình đăng nhập. Dùng mục Super admin để thêm tài khoản, khóa hoặc buộc người khác thiết lập lại 2FA. Hai thao tác sau thu hồi các phiên của tài khoản đó.

## Triển khai

```bash
docker build --build-arg APP=console -t solar-console:dev .
bash infra/docker/smoke.sh console solar-console:dev
```

Smoke cần các biến trên, gồm cả Redis. Runner chỉ có Node và ứng dụng standalone. Khi khởi tạo trên container đang chạy, thay lệnh `pnpm console:create-admin` ở trên bằng `docker exec -i solar-console node create-admin.mjs`, với `solar-console` là tên container thực tế. Không truyền mật khẩu qua đối số hoặc ghi vào lịch sử shell.

Chỉ cho phép reverse proxy tin cậy truy cập cổng 3000 của container. Phục vụ HTTPS tại `console.<PLATFORM_DOMAIN>`, giữ Host và buộc proxy ghi đè `X-Forwarded-For` bằng IP thực đã xác minh của máy khách. Console dùng địa chỉ cuối cùng trong header này. Nếu backend mở trực tiếp, máy khách có thể giả mạo IP.

`CONSOLE_ALLOWED_IPS` tùy chọn nhận danh sách CIDR phân tách bằng dấu phẩy, ví dụ `192.0.2.0/24,2001:db8::/48`. Khi bật, IP thiếu hoặc nằm ngoài dải bị từ chối. Chỉ dùng nội bộ `GET /api/health` để kiểm tra DB và Redis. Chặn đường dẫn này ở reverse proxy công khai.

## Tên miền riêng (E9-S01)

Vào **Tên miền**, chọn site rồi bấm **Xem tên miền**. Nhập tên miền do khách đứng tên. Tên miền gốc và `www` dùng chung mã xác minh, tính một suất. Tên miền nền tảng được giữ lại và không tính vào hạn mức. Chỉ tên miền `active` mới đặt làm chính được.

Đặt `DOMAIN_PROVIDER=caddy` và `VPS_IP` là IPv4 công khai của máy chủ trong cả console và admin. Nếu thiếu IP, giao diện hướng dẫn dùng ALIAS hoặc CNAME flattening. Chọn `DOMAIN_PROVIDER=cloudflare` để đề xuất `www` làm chính. Mặc định chuyển hướng tên miền gốc sang `www` tại nhà cung cấp. Xem [cấu hình origin](../../infra/cloudflare/README.md) và [cấu hình worker](../worker/README.md).

Trang Tên miền ước tính phí Cloudflare theo số ID hostname riêng biệt trên toàn nền tảng. 100 tên miền đầu miễn phí, mỗi tên miền tiếp theo khoảng 0,10 USD/tháng. Cặp đang chờ xóa vẫn được tính khi còn ID. Để gỡ, chọn **Gỡ cặp tên miền** tại tên miền gốc rồi xác nhận. Nếu một trong hai tên miền là chính, hãy đổi tên miền chính trước. Site ngừng phục vụ cả cặp ngay sau xác nhận. Chờ worker xóa trên Cloudflare trước khi thêm lại.

**Kiểm tra ngay** ghi yêu cầu vào `checkRequestedAt`. Job E9-S02 sẽ đọc yêu cầu, xác minh DNS và cập nhật trạng thái. Trong lúc chờ, giao diện tự tải lại trạng thái. Thêm tên miền và gửi yêu cầu kiểm tra đều không tự kích hoạt TLS.

## Customer, site và nhật ký (E15-S03)

**Customer** lưu thông tin liên hệ và ghi chú của công ty khách. Gắn customer tại trang chi tiết của từng site. Chỉ xóa được customer khi không còn site.

**Site** tìm theo tên, subdomain, tên miền hoặc customer, lọc theo gói, trạng thái và giao diện. Trang chi tiết đổi gói, tính năng thêm, ngày hết hạn, tạm ngưng hoặc kích hoạt lại và đổi subdomain. Site quá hạn hơn 7 ngày phải gia hạn trước khi kích hoạt lại, vì job thanh toán sẽ tự tạm ngưng lại.

Đổi subdomain có tác dụng với trang công khai và CMS trong tối đa 60 giây. Địa chỉ cũ chuyển hướng 308 về tên miền chính thêm 90 ngày, sau đó worker gỡ và subdomain cũ dùng lại được. Địa chỉ CMS cũ ngừng ngay, nên link mời hoặc đặt lại mật khẩu đã gửi phải gửi lại.

**Nhật ký** lọc theo site, người thực hiện, tiền tố hành động và ngày theo giờ Việt Nam. Lượt xem dữ liệu cũng được ghi nhưng mặc định ẩn. Nhật ký customer chỉ ghi tên trường đã đổi, không ghi thông tin liên hệ. Trong môi trường dev, đặt `TENANT_PUBLIC_PORT` để nút **Mở site** trỏ đúng cổng web.

## Tài khoản của site (E15-S04)

Mở site rồi chọn tab **Tài khoản**. Trang liệt kê nhân viên của site; khách hàng cuối chỉ hiện số lượng. Tạo chủ sở hữu hoặc quản trị viên bằng email hoặc số điện thoại. Email nhận thư mời, số điện thoại cho một link mời dùng một lần, hiệu lực 72 giờ. Tên đăng nhập chỉ cần khác nhau trong cùng site. Số tài khoản vẫn tính theo gói.

- **Buộc đặt lại mật khẩu** làm mật khẩu và mọi phiên hết hiệu lực ngay. Email đã xác minh nhận link 1 giờ; tài khoản khác hiện link 24 giờ để gửi riêng.
- **Tạo mật khẩu tạm** dùng khi bàn giao hoặc tài khoản không có email. Mật khẩu hiện một lần, hết hạn sau 7 ngày và phải đổi khi đăng nhập. Tải lại trang là mất, khi đó hãy tạo mật khẩu khác.
- **Gỡ 2FA** dùng khi khách mất điện thoại. Hãy xác nhận danh tính trước khi gỡ.
- **Chuyển quyền chủ sở hữu** nằm ở dòng của chủ sở hữu, người nhận phải đang hoạt động. Console không cho khóa chủ sở hữu đang hoạt động cuối cùng.

Console không xem được mật khẩu của khách. Link và mật khẩu tạm không ghi vào nhật ký. Khi dev, đặt `ADMIN_PUBLIC_PORT` để link trỏ đúng cổng CMS.

## Tính năng & quyền (E15-S05)

Mở **Site**, chọn site rồi vào **Tính năng & quyền**. “Theo gói” gồm cả tính năng thêm và dùng thử. “Hiệu lực” tính cả trạng thái site, lệnh tắt toàn nền tảng, thời hạn và tính năng phụ thuộc. Chọn **Chỉnh** để bật hoặc tắt riêng, ghi lý do tối đa 500 ký tự. Hạn mới tính hết ngày theo giờ Việt Nam. Để trống nếu không giới hạn. Chọn **Mặc định theo gói** để xóa ngoại lệ. Giới hạn cho phép cộng từ 1 đến 9999, nhập 0 hoặc để trống để xóa mức cộng. Mục đã hết hạn được chọn sẵn mức của gói: lưu lại là xóa ngoại lệ, muốn gia hạn thì chọn lại và nhập ngày mới.

Trong **Quyền trong CMS**, chọn quyền cần tắt cho mọi vai trò, kể cả ghost. Bỏ chọn chỉ khôi phục quyền vốn có của vai trò. Khi tắt **Đổi mật khẩu**, người dùng có mật khẩu tạm sẽ không thể hoàn tất đăng nhập. Lý do thay đổi quyền là tùy chọn và chỉ lưu trong nhật ký. Mỗi lần thay đổi đều ghi nhật ký và yêu cầu làm mới cache của site. Nếu tab đã cũ, kiểm tra lại dữ liệu hiện tại trước khi lưu.

## Cấu hình nền tảng (E15-S06)

Mở **Cấu hình nền tảng** (`/cau-hinh`). Mỗi nhóm lưu riêng, được ghi vào nhật ký kèm giá trị trước và sau.

- **Tắt khẩn cấp tính năng**: tắt trên mọi site, kể cả site được bật riêng. Có hiệu lực trong khoảng một phút, dữ liệu được giữ nguyên.
- **Bảo trì CMS**: người dùng CMS vẫn xem được nhưng không lưu được. Website của khách và console không bị ảnh hưởng.
- **Mặc định khi tạo site**: số ngày dùng thử áp dụng cho mọi site đang dùng thử. Gói mặc định dành cho màn hình tạo site.
- **Email theo tên miền**: giá tham khảo, link đối tác và phí cài đặt hộ.
- **Kênh cảnh báo vận hành**: email nhận cảnh báo lỗi tên miền, thay cho việc gửi tới mọi super admin. Telegram chat ID mới chỉ được lưu, chưa gửi tin.
