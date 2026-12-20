# Triển khai trên một VPS

Máy mới Ubuntu 24.04, 4 vCPU, 8 GB RAM, đĩa SSD, SSH cổng 22. Chuẩn bị SHA 40 ký tự đã publish đủ năm image trong workflow Images trên base. Nếu GHCR riêng tư, dùng `docker login ghcr.io` với quyền đọc package dưới cùng tài khoản chạy Docker. Không dùng mật khẩu trong tham số dòng lệnh.

## Đo lần dựng demo HTTPS

Bắt đầu tính giờ từ lúc truy cập máy trắng. Dùng root trên VPS mới, giữ phiên SSH khi thử kết nối thứ hai. Chép bản phát hành tin cậy ứng với SHA vào /opt/solar, giữ cấu trúc `infra/vps/` và `packages/db/scripts/provision-roles.sql`. Có thể chuyển từ máy đã checkout đúng SHA bằng lệnh sau.

```bash
tar --exclude='.env' -cf - infra/vps packages/db/scripts/provision-roles.sql |
  ssh root@"$VPS" 'mkdir -p /opt/solar && tar xf - -C /opt/solar'
```

Chỉ chép từ checkout sạch chưa có .env. Trên VPS chạy trong cùng một shell, thay SHA bằng giá trị đã publish.

```bash
cd /opt/solar/infra/vps
export IMAGE_TAG='thay-bang-sha-40-ky-tu'
bash bootstrap.sh
docker compose config -q
bash deploy.sh "$IMAGE_TAG"
docker compose run --rm --no-deps demo
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt /tmp/solar-ca.crt
curl --fail --silent --show-error --cacert /tmp/solar-ca.crt \
  --resolve demo.platform.test:443:127.0.0.1 https://demo.platform.test/ -o /tmp/solar.html
grep -q 'Demo t15' /tmp/solar.html && date -Is
```

Đích ≤30 phút đến HTTP 200 có nội dung demo. Mặc định `LOCAL_TLS=1` dùng CA nội bộ cho nền tảng, không cần DNS thật. Chỉ dùng máy demo riêng, giới hạn truy cập ngoài tại firewall nhà cung cấp. Đây là HTTPS kiểm chữ ký bằng root riêng, trình duyệt chưa tin CA này. Nếu image đã nạp bằng `docker load`, đặt `LOCAL_IMAGES=1` và sửa `IMAGE_PREFIX` trong .env trước deploy. Vẫn cần postgres:16-alpine và redis:7-alpine. Ghi rõ nguồn image khi đo.

Bootstrap cài Docker Compose, UFW (TCP 22/80/443), fail2ban, cập nhật bảo mật tự động và swap 2 GiB khi chưa có. Chỉ Caddy publish 80/443 vì Docker có thể bỏ qua UFW. Kiểm tra `ufw status`, `fail2ban-client status sshd`, `swapon --show`, `docker compose ps` và kiểm từ ngoài rằng 4000, 5432, 6379 đóng. Bootstrap tạo .env quyền 0600 khi chưa có. Sao lưu riêng, tránh shell tracing và tránh in `docker compose config` có secret. Không đổi mật khẩu DB chỉ bằng sửa .env vì role được khởi tạo khi volume trống. Demo chỉ seed trên DB chưa có tenant, không tạo tài khoản mặc định.

## Dùng DNS thật

Dùng VPS riêng chưa seed. Sau bootstrap, trước deploy, đặt trong .env `LOCAL_TLS=0`, `PLATFORM_DOMAIN`, `VPS_IP` IPv4 thật, `CLOUDFLARE_API_TOKEN` chỉ đọc zone và sửa DNS của zone nền tảng. Trỏ A cho `*.`, `*.admin.`, `*.preview.`, `console.` và `media.` dưới tên miền đó về VPS (DNS only). Image Caddy có module Cloudflare cho DNS-01. Trang khách dùng on-demand TLS, hỏi worker qua mạng Compose tại `/domains/allow`. Không mở listener 4000 ra ngoài. Có thể đặt `RESEND_API_KEY` và `MAIL_FROM` cho worker gửi thư. Cấu hình thêm nhà cung cấp theo README worker khi cần.

Chạy các bước deploy trên, bỏ seed và phần curl demo. Kiểm tra bằng `curl -f https://console.<platform>/dang-nhap`, kiểm TLS tên miền khách đã xác minh và xác nhận đường dẫn nội bộ trả 404. Khi thử ACME staging dùng máy và volume chứng chỉ riêng, thêm `acme_ca https://acme-staging-v02.api.letsencrypt.org/directory` vào khối global. Worker có thể chưa công nhận chứng chỉ staging.

## Cập nhật và phục hồi

Sao lưu DB, .env, volume media và chứng chỉ trước khi cập nhật. Giữ đường dẫn dự án, tên project Compose, volume pg, redis, media và certs. Chỉ chạy một bản deploy từ thư mục cố định. Trong bước rolling, schema phải tương thích cả hai phiên bản. Tách thao tác xóa cột hoặc dữ liệu sang lần phát hành sau.

```bash
export IMAGE_TAG='thay-bang-sha-moi-40-ky-tu'
bash deploy.sh "$IMAGE_TAG"
docker compose ps
```

Script kéo image, chờ Postgres và Redis, migrate bằng app_owner, đồng bộ plan bằng app_platform. Worker và console dùng app_platform, web và admin dùng app_runtime. Worker khởi tạo media, Caddy chỉ thấy phần tenants ở chế độ đọc. Worker gửi revalidation đến cả hai web.

Caddy rút từng web bằng reload khi replica kia healthy. Script chờ replica mới healthy trước khi rút replica tiếp theo. Chỉ web được rolling. Caddy, Postgres và Redis đang chạy giữ nguyên container. Update image, env hoặc file mount của ba dịch vụ này trong cửa sổ bảo trì riêng, ví dụ `docker compose up -d --no-deps --force-recreate caddy` sau khi kiểm cấu hình. Volume dữ liệu phải giữ nguyên.

Nếu migration lỗi, kiểm log trước khi thử lại. Nếu một web lỗi, giữ Caddy và web còn khỏe, kiểm `docker compose logs --tail=50 web1 web2`. Sửa lỗi rồi chạy lại deploy với SHA đã sửa hoặc SHA tốt gần nhất còn tương thích DB. Nếu cả hai lỗi, phục hồi một web bằng `docker compose up -d --no-deps --wait web1` với IMAGE_TAG tốt rồi chạy deploy lại. Không rollback DB tự động và không chạy down -v trên VPS.

## Kiểm thử cô lập

Từ gốc repo trên Linux có Docker, chạy `bash infra/vps/smoke.sh`. Hai mạng Docker nội bộ mô phỏng mạng ngoài và mạng dịch vụ. Không dùng token DNS hay CA công cộng.

- Caddy dùng listener thật với tra cứu fixture, CA nội bộ cho nền tảng và Pebble 2.10.3 cho miền khách. Ba upstream giả chạy trên các cổng riêng để kiểm định tuyến. Test kiểm chữ ký và tên máy chủ bằng hai root tương ứng.
- Host chờ xác minh và host lạ phải bị từ chối TLS. Pebble chỉ tạo một đơn cho host hợp lệ. Lần gọi HTTPS đầu phải thành công trong 30 giây. Sau khi giả lập gỡ ở upstream, cùng chứng chỉ vẫn hợp lệ và HTTP trả 404.
- Bộ này đo ACME local. DNS-01 thật và thời gian cấp chứng chỉ công cộng cần kiểm riêng trên VPS. Test worker, DB và resolver kiểm việc chuyển trạng thái, đổi token và tuổi cache.

Để đo deploy trong môi trường cô lập, chuẩn bị hai bộ image local từ hai bản phát hành với tag SHA tương ứng, tên `solar-e10s02-{web,admin,console,worker,caddy}`. Build web, admin, console theo infra/docker, worker và Caddy bằng `docker build -f infra/vps/Dockerfile.worker` hoặc `Dockerfile.caddy` với context gốc repo. Trên Linux chạy từ gốc repo.

```bash
node --test infra/vps/*.test.mjs
bash infra/vps/smoke-compose.sh "$FIRST_SHA" "$SECOND_SHA"
```

Smoke dùng loopback 18080/18443, CA nội bộ, k6 qua Docker, kiểm 200 và nội dung demo trước, trong và sau deploy. Kỳ vọng không có lỗi kết nối hoặc 5xx. Đặt `DURATION=5m` nếu thời lượng mặc định ngắn hơn deploy. Đo mục tiêu 200 tenant trên máy 4 vCPU/8 GB bằng `DEMO_COUNT=200 VUS=10 DURATION=10m` trước lệnh smoke và ghi `docker stats`, p95, số request, 5xx, dung lượng đĩa. Ghi rõ tải thực nghiệm, chưa thể suy ra khả năng phục vụ mọi mẫu truy cập SME.
