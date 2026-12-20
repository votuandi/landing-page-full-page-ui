# Origin Cloudflare for SaaS

## Kiểm tra local

Chạy `bash infra/cloudflare/smoke.sh` từ gốc repo với Docker, OpenSSL và curl ≥ 7.71.
Script dựng Nginx trên cổng loopback tạm, tạo chứng chỉ riêng và mô phỏng web bằng máy chủ phản hồi Host.
Cả `www.client.test` và `client.test` phải qua TLS có xác minh chứng chỉ, trả 403 khi gọi thẳng
dù giả header Cloudflare, trả 421 khi SNI khác Host và chặn đường nội bộ.
Script dọn container và khóa sau khi chạy. DNS, DCV và chứng chỉ edge thật vẫn cần kiểm trên staging.

## Cấu hình trước khi trỏ DNS

1. Tạo bản ghi A/AAAA có proxy `sites.<PLATFORM_DOMAIN>` trỏ đến origin. Chọn nó làm
   [fallback origin](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/start/getting-started/).
   Bật chuyển hướng HTTP sang HTTPS tại edge. Giữ Host và SNI mặc định, tắt quy tắc ghi đè chúng.
2. Dùng chế độ Full (strict). Với [kết nối fallback](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/reference/connection-details/),
   Cloudflare gửi SNI theo tên khách. Cấp trước chứng chỉ máy chủ từ CA được Cloudflare tin cậy,
   ví dụ qua DNS-01 với quyền của chủ miền. SAN phải bao gồm các hostname phục vụ, kể cả apex khi bật.
   Chứng chỉ chỉ cho `sites.<PLATFORM_DOMAIN>` sẽ thiếu tên khách. Mẫu này dùng chung một chứng chỉ SAN.
   Khi thêm tên, cấp lại và reload trước khi chuyển DNS. Theo dõi hạn chứng chỉ riêng với chứng chỉ edge.
3. Cấu hình [Authenticated Origin Pulls](https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/)
   với chứng chỉ client riêng cấp cho zone. Chỉ tin CA riêng đã cấp chứng chỉ client này.
   Giữ khóa CA ngoại tuyến. Mount chỉ đọc tại `/etc/nginx/tls/` ba file `ca.pem` (CA client),
   `origin.pem` (chuỗi chứng chỉ máy chủ) và `origin.key` (khóa máy chủ). Không đưa khóa vào repo.
4. Dùng Nginx với [xác minh client](https://nginx.org/en/docs/http/ngx_http_ssl_module.html#ssl_verify_client).
   Thay toàn bộ `/etc/nginx/conf.d/` bằng thư mục chỉ có [origin.conf](origin.conf).
   Cho Nginx kết nối `web:3000` trên mạng riêng, bật `MULTI_TENANT=1`. Chỉ publish 443 của Nginx.
   Không publish web, cổng 80 hoặc listener khác tới web. Probe nội bộ gọi trực tiếp web.
   Chạy `nginx -t` rồi `nginx -s reload` trong container sau khi đổi cấu hình hoặc chứng chỉ.
5. Đặt `DOMAIN_PROVIDER=cloudflare` cho console, admin và worker, cùng `PLATFORM_DOMAIN`.
   Cấp riêng cho worker `CLOUDFLARE_ZONE_ID` và `CLOUDFLARE_API_TOKEN` giới hạn chỉnh sửa Custom Hostnames của zone.
   Thêm miền trong console, đặt TXT xác minh theo hướng dẫn. Trỏ CNAME `www` đến `sites.<PLATFORM_DOMAIN>`.
   Mặc định dùng chuyển hướng apex → www ở nhà cung cấp DNS có hỗ trợ HTTPS. Chỉ thêm tên apex chính xác
   vào `CLOUDFLARE_APEX_HOSTS` của worker (phân cách bằng dấu phẩy) sau khi xác nhận CNAME flattening
   tới cùng đích hoặc Apex Proxying theo cấu hình Cloudflare. Khởi động lại worker khi đổi env.

## Apex Proxying

Trước khi triển khai bản worker có giám sát, rà soát cả các miền đã active dùng
[Apex Proxying](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/start/advanced-settings/apex-proxying/).
Khai báo IPv4 tĩnh được cấp hoặc BYOIP theo từng tên trong cấu hình worker. Lấy IP từ cấu hình
Cloudflare đã xác nhận. Không sao chép từ kết quả DNS của khách. Ví dụ với hai IP cho cùng một apex

```dotenv
CLOUDFLARE_APEX_HOSTS=example.com,example.net
CLOUDFLARE_APEX_IPS=example.com=192.0.2.10,example.com=192.0.2.11
```

Worker kiểm tra ngay khi khởi động. Mỗi tên có IP riêng phải có mặt trong cả hai biến, chỉ dùng
bản ghi A và mọi IPv4 trả về phải thuộc danh sách của tên đó. Khi đổi IP, thêm IP mới và khởi động lại
worker trước khi đổi DNS. Gỡ IP cũ sau khi hết TTL. Worker dùng cùng quy tắc để khôi phục miền lỗi và
chỉ thử TLS tới IP đã kiểm tra. Chưa hỗ trợ đích chỉ có IPv6.

Tên không khai báo IP riêng (example.net trong ví dụ) vẫn dùng CNAME hoặc flattening về
`sites.<PLATFORM_DOMAIN>`. Thiếu cấu hình IP riêng có thể khiến worker đánh dấu nhầm miền là
`error`. Bổ sung cấu hình và khởi động lại worker để đồng bộ sau khi DNS, hostname và SSL hợp lệ.

## Kiểm staging và hoàn tác

Ghi SHA và thời điểm thay DNS. Đợi hostname và SSL đều active. Với từng tên www và apex được proxy,
đặt HOST và ORIGIN_IP rồi chạy các lệnh sau từ ngoài mạng riêng.

```sh
curl -sS -D - "https://$HOST/"
curl -sS --resolve "$HOST:443:$ORIGIN_IP" -o /dev/null -w '%{http_code}\n' "https://$HOST/"
```

Kiểm đúng site hoặc chuyển hướng đúng miền chính qua edge. Lệnh thứ hai phải trả 403 khi IP tới được.
Nếu dùng CA origin riêng, truyền `--cacert` với CA máy chủ. Ghi thời gian TLS hợp lệ so với mục tiêu 10 phút.
Khi cần hoàn tác, phục hồi DNS và đích HTTPS cũ đã kiểm trước, đợi hết TTL rồi gỡ cặp trong console
sau khi chuyển miền chính. Chờ worker xóa trên Cloudflare trước khi đổi provider về caddy và khởi động lại.
Giữ xác thực client trong suốt quá trình.
