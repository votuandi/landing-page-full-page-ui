# E9 — Tên miền riêng & SSL

**Mục tiêu**: khách dùng tên miền của chính mình (khách đứng tên sở hữu), SSL tự động, miễn phí trên VPS
(Caddy on-demand TLS) hoặc qua Cloudflare for SaaS.
**Target epic**: từ lúc khách trỏ DNS đúng đến lúc site chạy HTTPS ≤ 10 phút; 0 chứng chỉ cấp cho tên miền không có
trong DB; cảnh báo trước khi tên miền/SSL gặp sự cố.
**Phụ thuộc**: E5-S03, E10-S01. Quy trình gắn tên miền: D21 §4.

---

### E9-S01 · Gắn tên miền thật & hướng dẫn trỏ DNS (console) ✅ · PR [#96](https://github.com/votuandi/landing-page-full-page-ui/pull/96)
**Là** super admin, **tôi muốn** gắn tên miền khách đã mua (vd. `nang-luong-solar.net`) vào site đang chạy ở
`nang-luong-solar.<platform>`, **để** tên miền thật thành địa chỉ chính và subdomain nền tảng chuyển hướng về đó.
- **Chi tiết**:
  - Console, tab "Tên miền" của site: danh sách `Domain` (host, chính/phụ, trạng thái `pending|verified|active|error|removed`,
    SSL, lần kiểm gần nhất). Subdomain nền tảng luôn có, không gỡ được.
  - Thêm tên miền: nhập `nang-luong-solar.net` → chuẩn hóa (punycode, bỏ `http://`, bỏ `/`, bỏ `www.` để lấy apex) → kiểm trùng
    toàn hệ thống → tạo **hai** bản ghi apex + `www` (cùng `verificationToken`). Hiện bản ghi cần thêm: `www` CNAME →
    `sites.<platform>`; apex A → IP VPS (hoặc ALIAS/CNAME flattening); TXT `_solar-verify.<apex>` = token. Hướng dẫn có ảnh
    cho nhà đăng ký phổ biến ở VN (Mắt Bão, PA Việt Nam, Nhân Hòa, iNET, Tenten, Cloudflare), nút "Sao chép", nút "Kiểm tra ngay".
  - Trạng thái cập nhật trực tiếp theo job xác minh (S02). Khi apex hoặc `www` thành `active`: nút "Đặt làm tên miền chính"
    (mặc định gợi ý apex trên VPS, `www` khi dùng Cloudflare theo D7), hoặc tùy chọn "Tự đặt làm chính khi sẵn sàng".
  - CMS site: owner thấy cùng danh sách ở chế độ chỉ đọc. Owner tự thêm tên miền khi có permission `domains.manage` (super
    admin tắt được, E15-S05), dùng chung thành phần `packages/cms-ui`.
  - Nhắc: tên miền đứng tên công ty khách, nền tảng không giữ tên miền.
- **AC**:
  - [x] Không thêm được tên miền đã thuộc tenant khác. Postgres `siteDomains.int.test.ts` từ chối www của tenant khác, rollback cả cặp.
  - [x] Giới hạn số tên miền theo gói (E6): apex + `www` tính là 1; subdomain nền tảng không tính. `siteDomains.int.test.ts` kiểm hạn mức 0, 1, 3 và hai lệnh tranh suất cuối.
  - [x] Nút "Đặt làm tên miền chính" bị khóa khi tên miền chưa `active`. `console.spec.ts` kiểm nút trước và sau khi fixture chuyển active. DB int từ chối cả pending và verified.
- **Kiểm chứng** trên `1a6d537` trước khi merge thành `c9b675d`. [Workspace 50324425210](https://github.com/votuandi/landing-page-full-page-ui/actions/runs/50324425210) qua các job verify, audit, storage, db, admin và journey. [Images 50324425300](https://github.com/votuandi/landing-page-full-page-ui/actions/runs/50324425300) build thành công web, admin và console.
- Phụ thuộc: E15-S02 · Agent: Claude · Cỡ: M

### E9-S02 · Xác minh DNS & endpoint `ask` cho Caddy ✅ · PR [#97](https://github.com/votuandi/landing-page-full-page-ui/pull/97)
**Là** chủ dự án, **tôi muốn** chỉ cấp SSL cho tên miền đã xác minh, **để** không bị lạm dụng và không vượt rate-limit Let's Encrypt.
- **Chi tiết**: job kiểm DNS (TXT + CNAME/A) mỗi 1 phút trong 1 giờ đầu, sau đó mỗi 30 phút trong 72 giờ → `verified`.
  Endpoint `ask` chạy trên **listener nội bộ riêng** (worker, cổng 4000 chỉ trong mạng Docker) — không phải route của `web`, nên
  không thể lọt ra Internet qua `reverse_proxy`. Trả 200 khi tên miền `verified|active`, 404 nếu không — cache 60 s. Caddyfile:
  ```caddyfile
  { on_demand_tls { ask http://worker:4000/domains/allow } }
  https:// {
    tls { on_demand }
    @internal path /api/internal/* /sites/*
    respond @internal 404
    reverse_proxy web:3000
  }
  ```
  `verified → active`: job gọi thử `https://<host>/api/health` sau khi xác minh; handshake thành công → `active`.
  Gỡ tên miền: proxy (E5-S03) trả 404 ngay ở tầng HTTP; chứng chỉ còn hạn không làm site tiếp tục phục vụ.
  Host nền tảng không đi qua `ask`: `console.<platform>` dùng cert thường; `*.<platform>`, `*.admin.<platform>`,
  `*.preview.<platform>` dùng cert wildcard (ACME DNS-01) — Caddy định tuyến `*.admin` → `admin:3000`,
  `console` → `console:3000`, còn lại → `web` (D17).
- **Target**: 0 lần cấp chứng chỉ cho host lạ (kiểm bằng log Caddy).
- **AC**:
  - [x] Truy cập host chưa xác minh → không có handshake TLS hợp lệ, không gọi ACME.
  - [x] Sau khi `verified`, request HTTPS đầu tiên cấp cert ≤ 30 s; trạng thái chuyển `active`.
  - [x] Endpoint `allow` không truy cập được từ Internet (test qua tên miền public và IP trực tiếp).
  - [x] Tên miền đã gỡ (cert vẫn còn hạn) → 404 trong ≤ 60 s; gán lại cho tenant khác bắt buộc xác minh token mới.
- **Bằng chứng local** qua `bash infra/vps/smoke.sh` trên hai mạng Docker cô lập với Caddy và Pebble. TLS của pending và unknown bị từ chối, chỉ có một đơn ACME cho verified. Lần đo 5.301 ms, đường dẫn allow qua HTTPS trả 404 và IP trực tiếp không mở cổng 4000. GET / sau khi upstream giả lập gỡ miền trả 404 với cert còn hạn.
- **Kiểm tra riêng** trong `domains.test.ts` và `domainVerification.int.test.ts` xác nhận chuyển active, bỏ kết quả cũ và đổi token giữa tenant. `proxy.test.ts` và `resolver.test.ts` kiểm 404 và giới hạn 60 giây khi mất pub/sub. Chưa đo trên VPS với CA công cộng.
- **Sau review** kiểm tranh chấp DELETE với ask, hai worker cùng ghi, audit scan và DNS thay đổi trong handshake. Lượt kiểm sau vẫn đúng giây 60. Thử riêng với PostgreSQL, proxy thật và Caddy qua socket nội bộ, GET / từ 200 trước release sang 404 tại 59,284 giây sau release khi không gửi invalidation.
- **Đã merge** `f311eb3`. [Workspace 50559307698](https://github.com/votuandi/landing-page-full-page-ui/actions/runs/50559307698) và [Images 50559307722](https://github.com/votuandi/landing-page-full-page-ui/actions/runs/50559307722) qua trên `009273e`. Vòng cuối kiểm 897/897 test tích hợp, TLS với Pebble mất 5,35 giây. Khi cả năm lượt kiểm TLS bận, `ask` của miền thứ sáu trả 200 ngay khi DNS được xác minh.
- Phụ thuộc: S01 · Agent: Codex (review Claude adversarial) · Cỡ: M

### E9-S03 · Cloudflare for SaaS (Custom Hostnames) ✅ · PR [#98](https://github.com/votuandi/landing-page-full-page-ui/pull/98) · hoãn AC2
**Là** chủ dự án, **tôi muốn** lựa chọn dùng Cloudflare làm lớp SSL/CDN/WAF cho tên miền khách, **để** chạy trên AWS hoặc khi cần chống DDoS.
- **Chi tiết**: `DOMAIN_PROVIDER=caddy|cloudflare`. Với Cloudflare: thêm tên miền → gọi API tạo Custom Hostname
  (DCV qua HTTP hoặc TXT), lưu `cfHostnameId`, đồng bộ trạng thái SSL bằng webhook/poll; khách CNAME tới
  `fallback-origin` của zone nền tảng. Ghi chi phí ước tính (100 hostname đầu miễn phí, sau đó khoảng $0,1/hostname/tháng)
  vào báo cáo super admin.
  Tên miền gốc (apex): theo D7 — mặc định `www` là chính, apex redirect; chỉ proxy apex khi DNS khách có CNAME flattening hoặc
  đã bật Apex Proxying. Origin chỉ nhận traffic từ Cloudflare (Authenticated Origin Pulls hoặc danh sách IP), SNI/TLS tới origin
  cấu hình đúng.
- **AC**:
  - [x] Thêm/xóa tên miền đồng bộ hai chiều với Cloudflare. Mock API trong worker/cloudflare.test.ts, cloudflare.int.test.ts và console.spec.ts (gỡ cặp).
  - [ ] Thử thật với 1 tên miền `www` và 1 apex (DNS Cloudflare) trên staging: HTTPS hợp lệ.
  - [x] Gọi thẳng IP origin với Host của khách → bị từ chối. infra/cloudflare/smoke.sh trả 403 khi thiếu chứng chỉ client cho www và apex local.
  - [x] Cùng codebase chạy được cả hai provider (test với mock API). cloudflare.test.ts và env.test.ts kiểm Caddy mặc định, HTTP DCV và cấu hình worker.
- **Đã merge** `9566bd7` theo yêu cầu chủ dự án. [Workspace 50478548106](https://github.com/votuandi/landing-page-full-page-ui/actions/runs/50478548106) và [Images 50478548148](https://github.com/votuandi/landing-page-full-page-ui/actions/runs/50478548148) qua trên `a2b1e88`.
- **AC2 hoãn** vì chưa có tên miền staging. Trước khi triển khai Cloudflare, kiểm HTTPS thật cho cả www và apex, thời gian cấp và kiểm tra gọi thẳng origin theo `infra/cloudflare/README.md`. Chỉ tick sau khi có bằng chứng.
- Phụ thuộc: S01 · Agent: Codex · Cỡ: M

### E9-S04 · Tên miền chính, www và chuyển hướng ✅ · PR [#99](https://github.com/votuandi/landing-page-full-page-ui/pull/99)
- **Chi tiết**: chọn tên miền chính (console S01, chỉ khi `active`); tên miền khác + `www`/không `www` + subdomain nền tảng
  → 308 về chính, giữ nguyên path và query; HSTS bật sau khi `active` 7 ngày; HTTP → HTTPS. Canonical, sitemap, OG chuyển
  sang tên miền chính mới (E5-S08) và `noindex` của subdomain nền tảng theo D21 §3. Tên miền chính bị lỗi (`error`) quá
  24 h → cảnh báo, **không** tự đổi lại (tránh nhảy qua lại); super admin đổi tay về subdomain nếu cần.
- **AC**:
  - [x] Đổi tên miền chính có hiệu lực ≤ 60 s. `resolver.test.ts` kiểm hạn 60 s khi mất pub/sub. `production.spec.ts` kiểm chuyển hướng, canonical, OG và sitemap sau invalidation trong 1,5 s ở local.
  - [x] Không có vòng lặp redirect. `proxy.test.ts` kiểm HTTP/HTTPS × apex/www, miền phụ, subdomain nền tảng và cache lệch. `infra/vps/smoke.sh` kiểm HTTP → HTTPS tại Caddy.
  - [x] `nang-luong-solar.<platform>/san-pham?x=1` → 308 `https://nang-luong-solar.net/san-pham?x=1`. `proxy.test.ts` kiểm Location và query lặp.
- **Đã merge** `2e70413`. [Workspace 50569531929](https://github.com/votuandi/landing-page-full-page-ui/actions/runs/50569531929) và [Images 50569531891](https://github.com/votuandi/landing-page-full-page-ui/actions/runs/50569531891) qua trên `f2f10a8`. Local qua 901/901 test tích hợp, production 9/9 và journey 6/6. Khi miền chính lỗi, preview đã xác thực vẫn hiển thị bản nháp và miền phụ công khai trả 503.
- Phụ thuộc: S02, E5-S03 · Agent: Codex · Cỡ: S

### E9-S05 · Giám sát tên miền & SSL ✅ · PR [#100](https://github.com/votuandi/landing-page-full-page-ui/pull/100)
- **Chi tiết**: job ngày kiểm DNS vẫn trỏ đúng, cert còn > 14 ngày, tên miền sắp hết hạn đăng ký (WHOIS/RDAP nếu có) →
  cảnh báo cho owner (email/Telegram) và super admin.
- **AC**:
  - [x] Tên miền bị trỏ đi nơi khác → trạng thái `error` + thông báo trong ≤ 24 h.
- **Bằng chứng local** trong `domainMonitor.test.ts`, `domainMonitor.int.test.ts`, `cloudflare.int.test.ts` và `notify.test.ts`.
  Thử thêm với hai tenant trên PostgreSQL và DNS giả lập trỏ sai ở lượt quét sau 12 giờ. Miền chuyển `error`,
  Outbox gửi đến bộ gửi thư giả lập cho đúng owner và quản trị viên đang hoạt động. Chưa đo thời gian giao thư thực tế.
- **Đã merge** `d19c599`. [Workspace 50586703924](https://github.com/votuandi/landing-page-full-page-ui/actions/runs/50586703924) qua audit, verify, db và admin trên `2af7563`. Local qua 911/911 test tích hợp. Trước khi triển khai Apex Proxying, [khai báo IP riêng theo từng miền](../../infra/cloudflare/README.md#apex-proxying).
- Phụ thuộc: S02 · Agent: Codex · Cỡ: S
