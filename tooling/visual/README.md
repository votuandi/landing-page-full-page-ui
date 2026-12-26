# Kiểm thử trình duyệt

## Smoke chuyển đổi chính (E14-S02)

`bash scripts/local-ci.sh e2e journey` chạy cả `journey.spec.ts` với `playwright.journey.config.ts`:
trang chủ → chọn phân khúc → hóa đơn → kết quả → báo giá → hộp thư CMS trên t08/t12/t15;
giỏ báo giá trên t13/t15 và popup tư vấn tự mở trên t13. Test t08 kiểm thêm lead không xuất hiện ở tenant t12.
Bộ là ngoại lệ smoke: mọi PR chạm sections/core/leads/apps/web (trừ lab/tài liệu/unit test) chạy cả file,
không thu hẹp bằng grep. Mục tiêu bước Playwright CI ≤ 6 phút; job `journey` riêng chạy song song với admin.

Nạp `.env.ci.local` sau khi đã dựng DB/Redis theo `local-ci.sh up`. Global setup gọi
`node --import tsx scripts/journey-fixture.ts setup` từ `apps/admin`, cần `SEED_PASSWORD`.
Fixture upsert bốn tenant `journey-t08`, `journey-t12`, `journey-t13`, `journey-t15`, giữ nguyên ID tenant/site
khi chạy lại để cache host của server đang chạy còn đúng; không có cleanup xóa tenant.
Host công khai là `journey-<id>.<ADMIN_E2E_PLATFORM_DOMAIN ?? "solar.localhost">:3212`, admin thêm `.admin`
sau slug và dùng cổng 3300; đăng nhập `owner@demo.vn` / `${SEED_PASSWORD}-<id>`.
Lead cũ không ảnh hưởng vì test kiểm ID trả về từ API. Dữ liệu mang nhãn `[DỮ LIỆU MẪU]`.

Local mặc định `E2E_SERVER=start` để tránh hai server dev gây OOM; build cả admin và web khi cần.
Có thể đặt `E2E_SERVER=dev` để kiểm như CI. Chạy cả bộ hai lần liên tiếp để kiểm fixture chạy lại an toàn.
CI upload artifact `journey-browser-evidence` từ `tooling/visual/test-results/journey` kể cả khi lỗi.

## Preset E4

`/lab/presets` liệt kê preset; `/lab/presets/<id>?theme=<themeId>` render toàn bộ preset bằng theme chọn.
Production cần `LAB_ENABLED=true`. `/lab/legacy-home` giữ app cũ độc lập làm mốc E4, xóa ở E5-S04.

```sh
pnpm --filter web build
LAB_ENABLED=true pnpm --filter web start --port 3210
pnpm --filter @solar/visual exec playwright test -c playwright.sections.config.ts
node tooling/visual/ttfb.mjs http://localhost:3210/lab/legacy-home http://localhost:3210/ --n 50
```

PowerShell: đặt `$env:LAB_ENABLED = 'true'` trước lệnh start. Giữ cùng build/máy/cấu hình khi đo TTFB.
Script warm-up mỗi URL 5 lần, đo tuần tự xen kẽ 50 request mỗi URL tới lúc nhận response headers, in median/p90 (ms)
và % chênh. HTTP khác 200 hoặc timeout làm phép đo fail. `/` hiện được prerender, lab render động; báo cáo phải
ghi rõ khác biệt cache này khi diễn giải số liệu, không coi nó là phép đo riêng chi phí `PageRenderer`.

`template-compare.mjs <id> --app <url>` là công cụ xem tay khi port template (chụp template gốc và preset vào thư mục bị ignore),
không thuộc CI hay bằng chứng story.

## Trang công khai và ma trận section

Repo **không chụp hay so ảnh màn hình** (quyết định người dùng 26/12/2026): không `toHaveScreenshot`, `toMatchSnapshot`,
ảnh chuẩn hay ảnh bằng chứng trong spec. Giao diện được kiểm bằng khẳng định của Playwright: phần tử hiện đúng, không
tràn ở 390/1440, axe, màu theo token, không lỗi trình duyệt. Playwright chỉ tự lưu ảnh khi test lỗi để gỡ lỗi.

`@solar/visual` là package kiểm tra dành cho dev/CI, không thêm dependency runtime. Chạy từ gốc repo, Node 22:

```sh
pnpm --filter @solar/visual exec playwright install chromium
pnpm test:pages
pnpm test:matrix
```

`pages.spec.ts` mở các route trong `routes.ts` × 390/1440 × sáng/tối: trả 200, đúng theme, cuộn hết trang không có lỗi
trình duyệt. Hai lệnh gốc build `web` qua cache Turbo; server production dùng cổng **3210**, dừng server cũ trước khi chạy.
Máy ít bộ nhớ đặt `VISUAL_WORKERS=2`. Khi tự mở server cho matrix phải bật `LAB_ENABLED=true`.

## Chạy lại một test trên base

Từ gốc repo trong Bash, để trống cổng 3210. Spec chạy từ nhánh hiện tại, còn `VISUAL_WEB_ROOT` chọn bản web được mở.

```bash
bash scripts/local-ci.sh up
source <(bash scripts/local-ci.sh env)
base_root=$(mktemp -d)
git worktree add --detach "$base_root" "$(git merge-base HEAD origin/mono-repo-multi-tenent)"
(
  cd "$base_root" &&
  pnpm install --frozen-lockfile &&
  pnpm --filter @solar/db generate &&
  pnpm --filter web exec next build --webpack
)
VISUAL_WEB_ROOT="$base_root" pnpm --filter @solar/visual test:pages pages.spec.ts -g ' /$' --project=desktop-1440-dark --retries=0
git worktree remove "$base_root"
```

Config tenant không đọc `VISUAL_WEB_ROOT`. Chạy hai lệnh dưới đây từ cây mã cần kiểm sau
`local-ci.sh up`. `TENANT_EN_REPEAT=1` chọn riêng test EN và dùng chung một lần tạo và dọn
tenant để các worker không xóa dữ liệu của nhau. Mỗi lượt có cookie và giỏ riêng.
Trong [trace CI trên base](https://github.com/votuandi/landing-page-full-page-ui/actions/runs/39044030788),
sau reload, các request `/_next/image` cho `solar-battery-hero.jpg`, `solar-inverter-hero.jpg`,
`solar-panels-hero.jpg` và `shorts/nha-xuong-2.webp` chưa có phản hồi khi hết hạn.
Test chờ `load`, nội dung EN và hộp thoại Quick view thay cho `networkidle`.

```bash
TENANT_EN_REPEAT=1 bash scripts/local-ci.sh e2e tenant -g 'home section, quick view' --repeat-each=10 --workers=2 --retries=0
bash scripts/local-ci.sh e2e sections -g 'home and subpages share widgets' --repeat-each=10 --workers=2 --retries=0
```

## Test flaky đã biết

PR thường bỏ qua test gắn tag `@quarantine` (`--grep-invert @quarantine`). Full regression vẫn chạy các test này.

Chỉ ghi test đã có bằng chứng (log chạy trên base). Test lỗi ngoài danh sách → coi là hồi quy cho tới khi chạy lại trên
base theo hướng dẫn trên chứng minh ngược lại.

| Test | Hiện tượng | Bằng chứng | Ghi chú |
|---|---|---|---|
| `tenant.spec.ts:509` (locale switch…) và `:552` (1440: 49th SKU…) — CI job `db` | `page.goto("/lien-he", { waitUntil: "networkidle" })` quá 30 s cả lần retry: tài liệu về trong 365 ms nhưng request `_next/image?url=/images/solar-installation-hero.jpg&w=750` không bao giờ trả (trace CI) | PR #69 (`8c032a3`): lỗi ở run 40206496068 job 121210353218, chạy lại cùng SHA qua 2/2 (job 121561999053, 121574375185); image optimizer không đi qua `cacheHandlers` | **Đã sửa gốc ở PR #72 (E11-S03): nâng Next 16.3.8 → 16.4.3.** Client ngắt kết nối giữa lúc tải ảnh làm `fetchInternalImage` không bao giờ xong, `ResponseCache` gộp mọi request cùng key vào đó nên ảnh treo tới khi restart server (cả production). Tái hiện: 6/108 lần trên 16.3.8, 0/108 trên 16.4.3 |
| Job `admin` (CI, cả bộ, `timeout-minutes: 25`) | Lần 1 lỗi `admin.spec.ts:544` (collections: create project…, `apiRequestContext.get: aborted`); lần 2–3 bị hủy ở 25 phút: khởi động web server admin ~19 phút, Next dev báo `Manifest file is empty` | PR #69 (`8c032a3`): job 121210353193 / 121561998541 / 121574372880; local chạy riêng 5 test lỗi của cả bộ đều qua; PR #62 (regression trước) job này đã 20m48s. Admin không dùng code của PR | **Đã sửa ở PR #72 (E11-S03)**: timeout job `admin` 35 phút; gốc của lỗi `collections` khi chạy cả file là phụ thuộc giữa test — `media library` để lại dự án fixture "Dự án media", `collections` đòi danh sách rỗng (3/3 lượt CI PR #72 đỏ đúng chỗ đó); assert giờ chỉ kiểm hàng của chính test. Retry chạy lại `setup` (xóa/tạo tenant khi server đang chạy) làm các test sau đổ theo |
| `admin.spec.ts:13` (lead inbox…), `:628` (content editor: typing…), `:947` (owner shell…), `:916` (invite and reset forms…) — CI job `admin` trên `next dev` | Lần đầu đỏ vì server đang biên dịch: lead hiện quá 5 s (`:13`), bấm "Tiếng Anh" trước hydrate (`:628`), kẹt "Compiling" sau đăng nhập (`:947`), không thấy "Đã đặt lại mật khẩu" trong 20 s (`:916`, lần thử lại đỏ vì fixture `invite` báo trùng) | PR #75: run 41181583246 (`43baff1`) `:13`, `:628` xanh ở retry; run 41178219128 (`d6fdf88`) `:628`, `:947` xanh ở retry, `:916` đỏ cả hai lần nhưng xanh ở `43baff1` và local `next dev` | PR không đụng các màn hình này. Phần lớn trùng lúc `next dev` báo `approaching the used memory threshold` rồi tự restart (ngưỡng 80% heap, mặc định heap bằng 50% RAM; PR #75 đặt heap 12 GB cho job `admin`, 6 GB làm restart tăng vì thấp hơn mặc định). `:916` chưa rõ nguyên nhân gốc; fixture `invite` chưa chạy lại được khi retry |
| `apps/worker/src/__tests__/mediaScan.test.ts:112` (hero w1280 under 200 KB) — CI job `verify (ubuntu-latest)` | `'failed' !== 'ready'` sau 30,1 s: hết deadline 30 s của `mediaScan` khi encode ảnh hero | Base: run 41307497251 (`9348939`), 41064277869 (`9c44483`). PR #76: run 41312662666 đỏ lần đầu, chạy lại cùng SHA xanh | Chưa rõ vì sao encode vượt 30 s; không phải hồi quy của PR #76 (không đổi worker), chưa có story xử lý |

## Ma trận section

Mở `/lab/sections/matrix` (production cần `LAB_ENABLED=true`) hoặc
`/lab/sections/hero?themes=t15&variant=t15&lang=vi`. Route dùng defaults của schema và adapter collection mẫu;
theme/variant được đọc từ registry. Query bỏ id lạ, bỏ trùng; không còn lựa chọn hợp lệ thì hiển thị tất cả.
Trang demo `/lab/sections` vẫn dùng registry demo riêng.

`pnpm test:matrix` build rồi chạy mọi type × theme ở 390/1440 × sáng/tối; type/variant lấy từ registry. Mỗi test chỉ
render một type/theme, axe duyệt trang một lần cho các variant. Thứ tự theme → type rải section chậm vào các shard.
Matrix ẩn widget của shell nằm ngoài ô (`body > [data-widget]`), giữ widget bên trong ô.

Computed-style kiểm RGB với sai số ±1 và mọi alpha; transparent hợp lệ. Duyệt phần tử hiển thị và pseudo-element,
kiểm màu chữ, nền/gradient, viền có width, outline, decoration, shadow, SVG fill/stroke. Dạng màu chưa hỗ trợ bị báo lỗi.
Chỉ SVG trong `packages/ui/brand-icons` có `data-brand-icon` được loại trừ theo AGENTS.md §4; pixel ảnh/video không phải CSS.
`@axe-core/playwright` 4.13.0 chỉ là devDependency để kiểm `color-contrast` (AC), phát hành 2026-08-11.

`matrix-report/index.html` hiển thị type/variant × theme/viewport/mode, số màu ngoài token, thời gian wall-clock từ
Playwright JSON reporter và node tương phản < AA. Đỏ = lỗi tương phản, cam = ngoài token, “Cần kiểm tra” = axe không
đánh giá được; không có violation không đồng nghĩa đã chứng nhận AA. Lỗi tương phản chỉ ghi report, màu ngoài token
làm test fail. JSON từng ô ở `test-results/matrix/**/cells.json`, tổng lượt chạy ở `test-results/matrix-run.json`;
output được Playwright làm mới mỗi lượt để không lấy kết quả cũ. Report/output không commit.
CI (`visual.yml`) build web một lần, chạy `pages` và bốn project × hai shard của matrix, lưu report 14 ngày.

## Turnstile 3 form (E11-S02)

`bash scripts/local-ci.sh e2e turnstile` chạy `turnstile.spec.ts` tuần tự sau tenant (cùng `.next`, cổng riêng 3213).
Fixture `tenant-browser-fixture.ts setup` + `turnstile` tạo tenant review t15, bật section lead-form/dealer và đặt tiếng Việt;
trang `/giai-phap/solar-gia-dinh` dùng collection đã seed. `cleanup` xóa tenant và dữ liệu test sau bộ.
Widget giả ở browser; request đầu chèn 503, reset đổi token và giữ name/phone, request thứ hai chạy API + DB + Siteverify thật.
Test secret Cloudflare chỉ nhận `XXXX.DUMMY.TOKEN.XXXX`, vì vậy token đầu có hậu tố `.spent` (không tới Siteverify),
token sau reset là dummy chuẩn. Không dùng khóa thật. [Cloudflare test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/).

## Thumbnail section (E7-S13)

Chạy web server với `LAB_ENABLED=true`, rồi `pnpm --filter @solar/visual thumbnails`.
Mặc định dùng `http://localhost:3000`; đặt `THUMBNAILS_BASE_URL` để đổi.
Script chụp 900px đầu từng cell ở viewport 1440px, xuất WebP 320×200 vào
`apps/admin/public/section-thumbs/<theme>/<type>--<variant>.webp` và cập nhật manifest của cms-ui.
Chạy lại sau khi thêm variant/theme. Có thể chụp một phần bằng `THUMBNAILS_TYPES=hero,projects`
và `THUMBNAILS_THEMES=t12,t15`; manifest chỉ khai báo file đã sinh. Test cms-ui kiểm đủ toàn bộ registry × theme.

Đây là ảnh sản phẩm hiện trong CMS, không phải ảnh kiểm thử. CI không sinh lại; test `thumbnails.test.ts` của cms-ui báo đỏ
khi thiếu ảnh cho variant hoặc theme mới.
