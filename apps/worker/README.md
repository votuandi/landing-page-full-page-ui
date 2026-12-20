# worker

Cron media mồ côi (E8-S06) chạy ngay khi khởi động rồi mỗi 7 ngày, không chồng lượt; shutdown chờ cron hoàn tất.
Đặt `MEDIA_BACKUP_DIR` tới thư mục JSON `tenant:export` còn giữ. Mọi backup được đọc/validate trước mutation;
file hỏng dừng lượt. Quét ReadCommitted theo tenant: `SELECT … FOR UPDATE` khóa ứng viên trước khi đọc ref,
bảo vệ live/draft/descriptor/version/nội dung backup. Sweep chờ writer gắn ref commit rồi kiểm lại tham chiếu.
Lần đầu đánh dấu, chỉ xóa ready mồ côi hơn 30 ngày, ghi audit hệ thống + invalidate public trong transaction.
Log danh sách trước xóa; resolve driver của row đang khóa trước xóa DB, thiếu env thì log và giữ row.
Tệp gốc/biến thể xóa sau commit bằng driver của row. Driver hỗn hợp cần đủ env cả hai kho.
Tenant lỗi rollback riêng, log danh sách lỗi và tiếp tục tenant sau; CLI exit 1 khi có tenant lỗi.
CLI dry-run và migration: xem [storage](../../packages/storage/README.md) và [CRON.md](../../CRON.md).

Cron section cleanup (E7-S13) gọi `forPlatform(db).sectionContents.purgeRemoved({ now })` ngay khi khởi động và mỗi 6 giờ.
Chỉ xóa content có `removedAt` quá 30 ngày, không còn trong descriptor nháp/xuất bản và snapshot PageVersion mới nhất.
Cron khóa Page như luồng lưu/xuất bản và recheck trong câu DELETE; nhiều worker không xóa trùng hoặc xóa hàng vừa khôi phục.
Mỗi Page có content bị dọn ghi audit `section-content.purge` trong cùng transaction; shutdown chờ cron hoàn tất.

Tiến trình Node (không Next) xử lý bảng `Outbox` theo D14: request chỉ ghi DB + job trong cùng transaction, worker làm
tác dụng phụ (gửi lead, revalidate cache, cron gói/gia hạn). Chạy: `pnpm --filter worker start` với
`PLATFORM_DATABASE_URL` (vai trò `app_platform`, pool `POOL_BUDGET.worker`).

## Vòng lặp (`src/loop.ts`)

- `runOnce` lấy job đến hạn bằng `UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED)` (`forPlatform(db).outbox.claim`):
  nhiều worker không bao giờ nhận cùng một job. Job được giữ bằng **lease** 60 s (`runAt` = hết lease); worker chết giữa chừng
  → hết lease, worker khác lấy lại. Thời điểm hết lease (`runAt`) là mã lease: mỗi lần claim đẩy nó lên, nên worker cũ tỉnh
  lại không ghi đè được job đã bị lấy lại (kể cả sau "Gửi lại"). Một job lỗi khi ghi trạng thái không làm batch dừng giữa chừng.
- Lỗi → retry lũy thừa 30 s, 1 phút, 2 phút … tối đa 6 h (±10%); quá 24 h kể từ lúc tạo → trạng thái `failed` (= **dead**),
  ghi `AuditLog` `outbox.dead` và log `[outbox] dead`. `PermanentError` (kênh chưa hỗ trợ, lead đã xóa) → dead ngay.
  Topic có `maxAgeMs: Infinity` thì không bao giờ dead.
- "Gửi lại": `forPlatform(db).outbox.resend({ tenantId, id, actor })` đưa job dead về `pending` với cửa sổ retry 24 h mới
  (`createdAt` = lúc gửi lại; giá trị cũ + số lần thử nằm trong AuditLog `outbox.resend`). Dead/resend và AuditLog ghi cùng transaction.
- `startWorker` poll mỗi giây (batch đầy thì poll tiếp ngay), dừng sạch khi SIGTERM/SIGINT.

## Topic

| Topic | Tạo bởi | Xử lý |
|---|---|---|
| `lead.deliver` | `createLead` (`@solar/db`), một job / lead × kênh, khóa `lead.deliver:<leadId>:<integrationId>` | `createLeadDeliver({ senders })`; sender nhận `idempotencyKey = <leadId>:<integrationId>` |

**Số lần gửi**: kênh có `supportsIdempotency: true` (bỏ qua key đã nhận) → **đúng 1 lần**; kênh không hỗ trợ → **ít nhất
1 lần** (worker chết sau khi gửi mà trước khi đánh dấu xong → gửi lại sau khi hết lease).
E11-S02 dùng `createLeadSenders(env)` của [@solar/leads](../../packages/leads/README.md), giải mã AAD theo tenant/integration.

| Kênh | Idempotency / giao nhận | Lỗi |
|---|---|---|
| Email Resend | Idempotency-Key (trong cửa sổ lưu key của Resend) | 4xx trừ 408/429 → dead |
| Telegram | Ít nhất một lần | 400/403 → dead; 429/5xx → retry |
| Webhook ký HMAC | Ít nhất một lần, receiver dùng X-Solar-Idempotency-Key để dedupe | SSRF/redirect/config hỏng → dead |
| Google Sheets Apps Script | Ít nhất một lần | Guard HTTPS/redirect; 4xx → dead (trừ 408/429) |

Thiếu env nền tảng hoặc lỗi mạng/timeout → retry theo outbox tối đa 24 h. Không log config, URL, secret hay response body.
Worker cần cùng `APP_ENCRYPTION_KEY` với admin. Kênh chưa có sender (deploy cũ) dead ngay với lỗi "chưa hỗ trợ kênh".

Kiểm thử: `pnpm --filter worker test` (đặt `DATABASE_URL` + `PLATFORM_DATABASE_URL` để test Postgres không skip).

## Video và poster (E8-S04)

Worker cần `ffmpeg` + `ffprobe` trên PATH, hoặc đặt `FFMPEG_PATH`/`FFPROBE_PATH` tới executable
(Windows: `C:\ffmpeg\bin\ffmpeg.exe`, `C:\ffmpeg\bin\ffprobe.exe`). Không dùng shell.
Mỗi subprocess có timeout 60 giây, stdout tối đa 50 MB; quá hạn/đầu ra quá lớn bị SIGKILL rồi chờ đóng trước khi dọn thư mục tạm.
Chỉ bật protocol file/pipe, không cho container upload kéo tài nguyên mạng. Thiếu executable (ENOENT) giữ job retry;
video lỗi/không có stream hình/quá 10 phút bị reject và xóa quarantine. Giới hạn decode là 50 megapixel.
Poster lấy ở `min(1, duration / 2)` giây, encode bằng cùng pipeline ảnh 30 giây; video gốc không bị transcode.
Publish thành công ghi invalidate qua tenant outbox; retry khi đã-public cũng enqueue để phục hồi crash sau CAS.

Test thật: `MEDIA_REQUIRE_FFMPEG=1 STORAGE_REQUIRE_S3=1 STORAGE_S3_TEST_ENDPOINT=http://127.0.0.1:59000 pnpm --filter worker test`
(thêm env DB để chạy các test Postgres). Thiếu ffmpeg/MinIO có lý do skip khi không bật cờ bắt buộc; CI job DB bật cả hai.
Video tự host giới hạn 200 MB/10 phút; băng thông tính vào CDN/VPS nền tảng, xem [gói dịch vụ](../../packages/plans/README.md).

## Cache invalidation (E5-S05)

Topic `invalidate` gọi `POST /api/revalidate` tới mọi URL trong `WEB_REVALIDATE_URLS` (phân tách dấu phẩy).
Đặt `REVALIDATE_SECRET` giống web; không đưa secret vào URL. Mỗi request/attempt tạo nonce mới, ký HMAC-SHA256 raw JSON,
đính `x-idempotency-key` của job. Timeout 10 giây, không đi theo redirect. Mọi URL phải trả 2xx mới hoàn tất.

Topic có `maxAgeMs: Infinity`: web tắt rồi bật lại vẫn nhận invalidation. Job trễ >5 phút log cảnh báo mỗi lần thất bại.
Retry theo backoff E11-S01. Khi dùng cache bộ nhớ, URL phải trỏ từng tiến trình web; URL load balancer không bảo đảm
xóa hết replica. Redis/shared cache triển khai ở E10-S03. Xem [hợp đồng cache](../../packages/cache/README.md).

## Đổi gói và override hết hạn (E6-S03)

- `notify.plan-changed`: được tạo cùng transaction đổi gói/audit; `createNotify({ notifier })` chuyển tenant, kind,
  payload và `idempotencyKey` ổn định cho adapter. Payload khác tenant bị từ chối vĩnh viễn; lỗi adapter đi qua retry outbox.
  Các topic `notify.*` mới phải đăng ký trong `main.ts` trước khi worker nhận chúng.
- Có `RESEND_API_KEY` + `MAIL_FROM`: `createEmailNotifier` gửi email tiếng Việt cho từng owner đúng tenant có email,
  status khác disabled (kể cả tenant suspended), key `<jobKey>:<ownerId>`. Thiếu cấu hình: cảnh báo lúc khởi động rồi
  `createLogNotifier` chỉ log metadata (owner ID, có kênh liên hệ hay không), không log địa chỉ/số điện thoại.
  Job notify đã log sẽ hoàn tất; thêm cấu hình sau đó không phát lại các job này.
- Cron `override-expiry` gọi `forPlatform(db).tenants.scanExpiredOverrides({ now })` ngay khi khởi động và mỗi 5 phút sau
  khi hoàn tất; không chồng lượt, lỗi được log rồi thử ở chu kỳ tiếp theo. Khóa outbox theo tenant/thời điểm hết hạn bảo đảm
  nhiều worker/lần quét không tạo trùng. Quét bù 24 giờ, không xóa override; ghi audit hệ thống cùng transaction enqueue.
- SIGTERM/SIGINT chờ cả batch outbox và cron đang chạy trước khi đóng pool. `every(ms, task)` dùng lại cho cron tiếp theo.

Test Postgres đổi gói/audit/rollback/expiry ở `packages/db/src/__tests__/tenantPlan.int.test.ts`; chuỗi cache → đổi gói →
worker → signed revalidation → quyền mới ở `apps/web/src/lib/tenant/__tests__/revalidate.int.test.ts`.
Đặt `DATABASE_URL` + `PLATFORM_DATABASE_URL`, migrate/sync plans và seed theme `t15.localhost`; thiếu env thì test int skip.

## Gia hạn thủ công (E6-S05)

`startBillingCron` gọi `forPlatform(db).billing.run({ now })` ngay lúc khởi động và mỗi giờ sau lượt trước;
không chồng lượt, lỗi được log rồi thử lại ở chu kỳ tiếp theo. SIGTERM/SIGINT chờ cả billing đang chạy.
`notify.renewal` và `notify.suspended` dùng chung `createNotify`/adapter owner với `notify.plan-changed`.

Nhắc mốc nhỏ nhất trong 14/7/1 ngày còn lại, không nhắc sau khi hết hạn. Hết hạn + 7 ngày ân hạn thì khóa
và enqueue invalidation gồm tag tenant và mọi hostname. Transaction/row lock bảo vệ đổi gói đồng thời;
khóa outbox theo tenant, expiry ISO và milestone chống sinh trùng qua nhiều worker/lượt quét.
Ngày hết hạn null không bị billing xử lý. Xem [thanh toán thủ công](../../packages/plans/README.md#thanh-toán-thủ-công-e6-s05).

## Email hệ thống (E11-S05)

`mail.send` xử lý payload từ admin `{to, template, url}`; template `invite`, `reset_password`, `magic_link`.
Giữ key `auth:<tokenId>`; link quá TTL 72 giờ / 1 giờ / 15 phút từ createdAt được bỏ qua rồi hoàn tất.
Topic này bật `redact`: khi done/dead, payload thành `{redacted:true}` với cùng điều kiện lease; khi retry vẫn giữ
payload. Lead và topic khác không đổi. Không gửi lại job auth đã redact, hãy yêu cầu link mới.
`notify.domain-warning` dùng `{tenantId, hostname, reason}` để gửi owner. `notify.domain-warning-admin` gửi riêng đến các quản trị viên nền tảng đang hoạt động.
`notify.plan-changed` có from/to; renewal có days (1/7/14) + expiresAt ISO; suspended có expiresAt ISO.
Payload sai hoặc kind lạ là permanent; lỗi Resend 4xx trừ 408/429 đi dead, còn network/timeout/5xx/thiếu env retry.
Đường gửi Resend chỉ bảo đảm dedupe trong cửa sổ giữ key 24 giờ; xem giới hạn và cách cấu hình trong
[runbook tiếng Việt](../../infra/mail/README.md). Kiểm mail-tester/Gmail do người vận hành chạy, chưa là bằng chứng AC.

Test đồng hồ giả cron giờ/notification chạy offline trong worker. `packages/db/src/__tests__/billing.int.test.ts`
kiểm mốc nhắc, ân hạn, audit, host invalidation, gia hạn, no-op và chạy đồng thời trên Postgres;
`DATABASE_URL` + `PLATFORM_DATABASE_URL` phải trỏ DB đã migrate/sync plans. Test rollback bằng trigger cần thêm
`TEST_OWNER_DATABASE_URL` (app_owner); không mock Prisma đã extend. Thiếu env tương ứng thì skip và chưa tính là bằng chứng AC.

### Xác minh tên miền Caddy

Đặt `PLATFORM_DOMAIN`, `VPS_IP` và `DOMAIN_PROVIDER=caddy` đồng bộ với console. Giữ
`worker:4000` trong mạng Docker riêng, không publish cổng. Caddy gọi
`GET /domains/allow?domain=...`. Worker nhớ các lần từ chối 60 giây, xóa khi xác minh
và kiểm DB trước mỗi lần cho phép để không cấp theo quyền cũ sau khi gỡ miền.

Worker kiểm TXT và A của apex hoặc CNAME của www mỗi phút trong giờ đầu, sau đó mỗi
30 phút trong 72 giờ. Nút kiểm tra ngay được xử lý ở lượt quét tiếp theo. Khi DNS đúng,
worker gọi HTTPS `/api/health` tại IPv4 VPS với SNI của miền khách. Tối đa 5 lần thử TLS
chạy song song, độc lập với lượt quét DNS. Lượt quét kế tiếp tính từ lúc bắt đầu lượt trước
và luôn chờ lượt trước kết thúc. Sau bắt tay thành công, worker kiểm lại TXT và đích DNS.
Nếu vẫn đúng, miền chuyển sang active kể cả khi HTTP trả 404. Nếu kiểm DNS thất bại,
miền trở về pending. Lỗi TLS giữ verified để thử lại.

## Cloudflare for SaaS

Đặt `DOMAIN_PROVIDER=cloudflare` và cùng `PLATFORM_DOMAIN` trên worker, console và admin.
Riêng worker cần `CLOUDFLARE_ZONE_ID` (32 ký tự hex) và `CLOUDFLARE_API_TOKEN` có quyền đọc, sửa
Custom Hostnames giới hạn cho zone này. Dùng secret manager. Không đưa token vào web hay log.
Cấu hình origin và DNS theo [hướng dẫn triển khai](../../infra/cloudflare/README.md).

Worker chạy ngay, sau đó nghỉ một phút giữa các trang tối đa 100 bản ghi. Mỗi lần chỉ có một lượt.
Chỉ đăng ký www khi TXT _solar-verify của apex khớp. Mặc định chuyển hướng apex tại nhà cung cấp DNS.
Chỉ thêm apex chính xác vào `CLOUDFLARE_APEX_HOSTS` (phân tách bằng dấu phẩy) sau khi kiểm tra
flattening hoặc Apex Proxying trỏ đúng đích. Với Apex Proxying, trước khi triển khai worker hãy khai báo
`CLOUDFLARE_APEX_IPS` theo [hướng dẫn triển khai](../../infra/cloudflare/README.md#apex-proxying).
Giữ tên trong danh sách khi còn dùng IP riêng. Với flattening, xóa tên khỏi danh sách chỉ chặn cấp mới.
[API Custom Hostnames](https://developers.cloudflare.com/api/resources/custom_hostnames/methods/create/)
dùng HTTP DCV. Tên miền ở trạng thái chờ tới khi cả hostname và SSL đều active.
Nếu hostname bị xóa trên Cloudflare, worker chuyển sang lỗi. Đổi primary nếu cần, gỡ cặp rồi thêm lại
để đăng ký lại. Gỡ ở console ngừng phục vụ ngay, worker dọn theo ID ở lượt sau.

Chỉ bật `CLOUDFLARE_METADATA=true` khi zone có [Custom metadata](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/plans/).
Khi mất phản hồi POST, worker nhận lại hostname có metadata solar_domain khớp ID Domain.
Không có metadata và không có ID khớp thì worker dừng đồng bộ bản ghi đó, ghi ID nội bộ và thử lại
ở vòng sau. Kiểm tra audit của zone và ID trong log trước khi dọn hostname mồ côi thủ công.
Gỡ và chờ dọn xong trước khi đổi provider. Mặc định Caddy không gọi API Cloudflare.

Trước POST, worker ghi riêng sự kiện `domain.cf.post` vào AuditLog, cần ít nhất hai kết nối
trong pool worker. Nếu kết quả không rõ, một lần GET rỗng không giải phóng tên miền và worker
không POST lại. Khi Cloudflare trả về metadata đúng, worker lưu ID hoặc xóa hostname đã gỡ.
Nếu không thể đối soát tự động, giữ bản ghi cách ly. Chỉ sau khi xác nhận với Cloudflare rằng
yêu cầu cũ đã kết thúc và không còn hostname tương ứng, người vận hành mới được ghi sự kiện
`domain.cf.resolved` với actorType system, đúng tenantId, entity Domain và entityId của lần tạo.
Không sửa hoặc xóa sự kiện cũ. Nếu tên miền chính ngừng hoạt động, worker giữ lựa chọn hiện tại
và làm mới cache mọi host của site. Super admin có thể chuyển thủ công về `<slug>.<PLATFORM_DOMAIN>`.

## Giám sát tên miền riêng

Worker quét khi khởi động và mỗi 12 giờ cho miền active có quyền customDomain của provider đang dùng.
Cấu hình PLATFORM_DOMAIN và VPS_IP với Caddy, hoặc cấu hình Cloudflare theo infra/cloudflare/README.md.
Để nhận cảnh báo trong 24 giờ, giữ worker và Outbox hoạt động, cấu hình RESEND_API_KEY, MAIL_FROM
và email cho owner cùng quản trị viên. Khi thiếu cấu hình mail, worker chỉ ghi metadata và hoàn tất job.
Cùng một cảnh báo cho cùng miền và nhóm nhận được gộp trong một ngày UTC.

- Caddy kiểm A của apex và CNAME www tới `sites.<platform>`. Cloudflare kiểm CNAME tới cùng đích hoặc
  các địa chỉ A sau flattening đều thuộc tập IPv4 hiện tại của đích. Nếu edge trả tập IP khác nhau theo
  vị trí, cần kiểm lại DNS từ worker. Với Apex Proxying, mọi địa chỉ A phải nằm trong danh sách
  IPv4 riêng của chính apex đó. Không kiểm AAAA. Lỗi DNS tạm thời được thử lại vào lượt quét sau.
- DNS sai chuyển miền sang error, giữ nguyên miền chính. Sửa bản ghi rồi yêu cầu kiểm tra lại với Caddy.
  Nếu Cloudflare ngừng xác nhận một miền đang active, lượt đồng bộ chuyển sang error và cảnh báo ngay.
  Cloudflare cần DNS đúng và trạng thái hostname lẫn SSL active để khôi phục.
- Kết nối TLS với SNI của miền qua IP nền tảng để cảnh báo khi không xác minh được hoặc còn tối đa 14 ngày.
  Tra ngày hết hạn đăng ký với RDAP của Verisign (.com, .net) và Public Interest Registry (.org),
  cảnh báo khi còn tối đa 30 ngày. Bỏ qua khi dịch vụ không trả dữ liệu hoặc đuôi khác, kể cả .vn.
