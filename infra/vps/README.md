# Caddy cho tên miền khách

Chạy Caddy cùng mạng riêng với `worker:4000`, `web:3000`, `admin:3000` và `console:3000`. Chỉ publish cổng 80 và 443 của Caddy. Giữ volume `/data` qua các lần deploy. Compose và firewall VPS thuộc E10-S02.

- Caddy cần module `github.com/caddy-dns/cloudflare` cho DNS-01 của ba wildcard nền tảng. Cấu hình `PLATFORM_DOMAIN` và cấp `CLOUDFLARE_API_TOKEN` qua secret môi trường, chỉ cho đọc zone và sửa DNS của zone nền tảng. Nếu dùng DNS khác, thay module cùng dòng `dns`. Console dùng chứng chỉ thường. Nhà cung cấp DNS nền tảng độc lập với cấu hình cấp SSL cho khách.
- Worker dùng cùng `PLATFORM_DOMAIN`, `DOMAIN_PROVIDER=caddy` và `VPS_IP`. Chỉ Caddy gọi `GET http://worker:4000/domains/allow?domain=<host>`. Không cấu hình đường dẫn công khai đến listener này.
- Trước deploy chạy `caddy validate --config /etc/caddy/Caddyfile` trong image có module trên. Dùng volume thử riêng và `acme_ca https://acme-staging-v02.api.letsencrypt.org/directory` trong khối global để thử staging. Kiểm log Caddy khi truy cập tên miền thử đã xác minh và tên miền lạ. Kiểm từ mạng ngoài rằng cổng 4000 đóng và đường dẫn allow trả 404 qua HTTPS. Chứng chỉ staging không được hệ thống tin mặc định, nên worker có thể giữ trạng thái verified cho tới khi dùng CA được tin cậy.

## Kiểm thử cô lập

Từ gốc repo trên Linux có Docker, chạy `bash infra/vps/smoke.sh`. Hai mạng Docker nội bộ mô phỏng mạng ngoài và mạng dịch vụ. Không dùng token DNS hay CA công cộng.

- Caddy dùng listener thật với tra cứu fixture, CA nội bộ cho nền tảng và Pebble 2.10.3 cho miền khách. Ba upstream giả chạy trên các cổng riêng để kiểm định tuyến. Test kiểm chữ ký và tên máy chủ bằng hai root tương ứng.
- Host chờ xác minh và host lạ phải bị từ chối TLS. Pebble chỉ tạo một đơn cho host hợp lệ. Lần gọi HTTPS đầu phải thành công trong 30 giây. Sau khi giả lập gỡ ở upstream, cùng chứng chỉ vẫn hợp lệ và HTTP trả 404.
- Bộ này đo ACME local. DNS-01 thật và thời gian cấp chứng chỉ công cộng cần kiểm riêng trên VPS. Test worker, DB và resolver kiểm việc chuyển trạng thái, đổi token và tuổi cache.
