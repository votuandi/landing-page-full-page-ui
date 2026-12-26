# E14 — Chất lượng: test, bảo mật, hiệu năng, truy cập, SEO

**Mục tiêu**: nền tảng nhiều khách đủ an toàn và nhanh để bán cho doanh nghiệp; lỗi bị chặn ở CI thay vì ở site khách.
**Target epic**: 0 lỗi nghiêm trọng mở trước mỗi release; Lighthouse mobile trang chủ mọi preset ≥ 90 Performance,
≥ 95 Accessibility, ≥ 95 SEO; bộ test cô lập tenant chạy mỗi PR.
**Phụ thuộc**: chạy xuyên suốt; mỗi story gắn với epic tương ứng.

---

### E14-S01 · Chiến lược test ✅ [PR #87](https://github.com/votuandi/landing-page-full-page-ui/pull/87)
- **Chi tiết**: unit (`packages/core`, `tokens`, `plans`, schema section — chọn vitest hoặc giữ `node:test` ở E1-S05);
  contract test (storage driver, lead adapter); integration (repository + Postgres thật qua Testcontainers/compose);
  e2e Playwright (luồng: xem trang → dự toán → gửi lead; CMS sửa → revalidate; thêm tên miền); visual (E1-S04, E3-S10).
- **AC**: [x] Tài liệu `TESTING.md` · [x] Ngưỡng phủ: core ≥ 85%, packages khác ≥ 70%.
  - E14-S01: `TESTING.md` + `scripts/ci/coverage.test.mjs` kiểm danh sách package; helper/checks-map 26/26 PASS.
    `test:coverage` ở 13 package + core (job `verify`; db ở job `db` có Postgres). Đo local (Node 24): core 98,8%;
    tokens 99,1 · plans 98,6 · sections 85,1 · ui 100 · themes 99,0 · presets 93,0 · storage 99,0 · leads 98,4 · env 100 ·
    cms-ui 98,3 · cache 99,7 · auth 99,5 · db 95,5 (Postgres/Redis, 327 pass). Fixture dưới ngưỡng → exit ≠ 0.
    CI run 42142399272 (Linux, Node 22): bước "Package coverage" 14/14 task xanh; job `db` 95,26%.
- Agent: Claude · Cỡ: S

### E14-S02 · E2E luồng chuyển đổi chính ✅ [PR #88](https://github.com/votuandi/landing-page-full-page-ui/pull/88)
- **Chi tiết**: kịch bản Playwright trên 3 preset (t08, t12, t15): mở trang chủ → chọn phân khúc → nhập hóa đơn → xem kết quả →
  gửi "Nhận báo giá" → lead xuất hiện trong CMS; giỏ báo giá (t13/t15); popup tư vấn.
- **AC**: [x] Chạy mỗi PR chạm `sections`, `core`, `leads`, `apps/web` · [x] ≤ 6 phút.
  - E14-S02: `checks-map.test.mjs` (20/20 PASS) kiểm journey smoke luôn `full`, bỏ qua lab/tài liệu/unit test,
    regression gồm journey; CLI xuất `journey_e2e=true`, grep/files rỗng. Job riêng `journey` trong `workspace.yml`
    dùng output đó, chạy cả file và upload `test-results/journey`. `journey.spec.ts` 6 test (dự toán → lead CMS t08/t12/t15 +
    cô lập tenant, giỏ t13/t15, popup t13): local 6/6 × 2 lượt (~55 s); CI run 42147825557 bước "Journey smoke" 6 passed 4,0 phút.
- Phụ thuộc: E11-S01 · Agent: Codex · Cỡ: M

### E14-S03 · Bộ test cô lập tenant
**Là** chủ dự án, **tôi muốn** bằng chứng tự động rằng khách A không bao giờ thấy dữ liệu khách B, **để** yên tâm bán.
- **Chi tiết**: seed 2 tenant có dữ liệu trùng slug; kiểm: trang công khai, sitemap, API lead, API admin (user A gọi id của B →
  404), media (đoán khóa của B), cache (revalidate A không ảnh hưởng B), preview token A trên host B, RLS truy vấn thô.
  Tài khoản (D17, D18): cùng tên đăng nhập ở A và B là hai tài khoản; cookie/phiên của A trên host B; phiên console ở admin
  và ngược lại; tài khoản `PlatformAdmin` ở form admin và ngược lại; ghost token của A trên host B, dùng lại, hết hạn.
  Client (D20): phiên storefront gọi API admin → 401; client A đọc lịch hẹn/giỏ của client B (cùng site hoặc khác site) → 404;
  HTML trang công khai trong cache không chứa tên/email của người đã đăng nhập lúc render.
- **Target**: 100% endpoint admin có trong ma trận kiểm.
- **AC**: [ ] Test sinh danh sách endpoint tự động (cả `apps/admin` và `apps/console`) và fail khi có endpoint mới chưa vào ma trận.
- Phụ thuộc: E5-S09, E7, E15, E16 · Agent: Codex (review Claude adversarial) · Cỡ: M

### E14-S04 · Bảo mật ứng dụng ✅ [PR #89](https://github.com/votuandi/landing-page-full-page-ui/pull/89)
- **Chi tiết**: CSP theo D13 — `apps/web` CSP tĩnh + `'unsafe-inline'` cho Flight script (không nonce để giữ ISR), `apps/admin` và `apps/console` nonce;
  console: 2FA bắt buộc, IP allowlist tùy chọn, nhập lại TOTP trước ghost (D18); `frame-src`
  cho YouTube/TikTok/Bunny theo cấu hình; chống SSRF cho mọi URL do tenant nhập (webhook, ảnh từ URL); cookie `Secure; HttpOnly;
  SameSite=Lax`; CSRF cho Server Actions (origin check mặc định của Next) và API; rate-limit đăng nhập/lead/upload; kiểm phụ thuộc
  (`pnpm audit`, Dependabot/Renovate); `/security-review` của Claude và `/codex:adversarial-review` trước mỗi release;
  pentest nội bộ theo OWASP ASVS L1.
- **AC**: [ ] securityheaders.com hạng A cho site demo · [x] 0 lỗ hổng High/Critical đã biết trong dependency khi release (job `audit`, run 45645406149) ·
  [x] Trang công khai vẫn là static/ISR sau khi bật CSP (kiểm output `next build`) — bảng route `next build` của web giống hệt base (`/` ○, `/sites/…` ◐), 25/11/2026.
- Agent: Claude · Cỡ: M

### E14-S05 · Ngân sách hiệu năng *(Giai đoạn 2 — VPS)*
- **Chi tiết**: ngân sách JS trang chủ ≤ 120 KB gzip (section dưới màn hình đầu lazy, variant code-split); ảnh qua E8-S03;
  font ≤ 2 họ; kiểm bằng Lighthouse CI trên 15 preset (chạy được trên local/CI); k6 tải 200 RPS trang đã cache trên VPS chuẩn (Giai đoạn VPS).
- **AC**: [ ] CI fail khi vượt ngân sách · [ ] p95 TTFB ≤ 300 ms ở 200 RPS (trang cache trên VPS).
- Phụ thuộc: E4, E5, E10-S02, E10-S09 · Agent: Codex · Cỡ: M

### E14-S06 · Truy cập (a11y) ✅ [PR #90](https://github.com/votuandi/landing-page-full-page-ui/pull/90)
- **Chi tiết**: axe-core trong e2e và ma trận section; bàn phím cho carousel, dialog, mega menu, builder; `prefers-reduced-motion`;
  nội dung hiện khi tắt JS (yêu cầu sẵn có từ t07); kiểm tương phản sau override màu (E2-S05).
- **AC**: [x] 0 vi phạm axe mức serious/critical trên 15 preset. (`tooling/visual/a11y.spec.ts` 62/62 PASS local: 15 preset × 390/1440 × light/dark + bàn phím carousel + tên nút hotline)
- Agent: Codex · Cỡ: M

### E14-S07 · Tài liệu & bàn giao ✅ [PR #92](https://github.com/votuandi/landing-page-full-page-ui/pull/92)
- Ngoại lệ CI do người dùng cho phép khi merge. [Workspace 50073689527](https://github.com/votuandi/landing-page-full-page-ui/actions/runs/50073689527) bị hủy ở admin (1/2) hai lần. Local đủ 68 ca theo nhóm. Mốc regression chỉ ghi nhận lượt chạy, chưa đạt toàn bộ.
- **Chi tiết**: README từng package; `docs-public/` (không bị `.gitignore` như `/docs`) cho hướng dẫn khách dùng CMS; runbook vận hành
  (deploy, rollback, khôi phục, xử lý tên miền lỗi); cập nhật `AGENTS.md` khi quy ước đổi.
- **AC**: [x] Một dev mới (hoặc agent mới) dựng môi trường dev và hoàn thành một story nhỏ chỉ dựa vào tài liệu.
  - Bằng chứng local tại `901fe1b` trên worktree mới, web và CMS trả 200, đăng nhập chuyển hướng 303 về dashboard 200, worker chạy 32 giây. Agent sửa README của core và qua 41 test. Lượt kiểm lại hướng dẫn đã sửa xác nhận cài đặt, nạp secret worker và bài tập tài liệu qua 12/12 test.
- Agent: Claude · Cỡ: S

### E14-S08 · Ổn định e2e: ảnh chụp trang chủ trên base và test flaky đã biết ✅ [PR #94](https://github.com/votuandi/landing-page-full-page-ui/pull/94)
**Là** người duy trì, **tôi muốn** CI e2e không đỏ ngẫu nhiên, **để** job đỏ luôn là lỗi thật và PR không phải điều tra lại.
- **Chi tiết** (bằng chứng trong `tooling/visual/README.md` › "Test flaky đã biết", retro E7-S03 / ADR D22):
  - `visual.spec.ts:5 › /`: job `baseline` của base đỏ (`410d78d`, `6c7b888`, ≈174–232 nghìn pixel khác) nên job
    `compare` của mọi PR đỏ theo. Tìm nguồn không ổn định (animation/marquee/counter chưa mask, ảnh/font chưa tải, giờ
    thực…) và sửa ở nguồn (mask đúng phần, chờ ảnh/font, tắt animation khi `reducedMotion`), không nới ngưỡng pixel.
  - `tenant.spec.ts:175` (job `db`): bỏ `page.reload({ waitUntil: "networkidle" })`, chờ phần tử/điều kiện cụ thể; tìm
    request khiến trang không đạt networkidle sau reload.
  - `preset-home.spec.ts:79`: chờ hydrate xong trước khi bấm nút theme.
  - Cập nhật danh sách flaky: test đã sửa chuyển khỏi bảng; thêm hướng dẫn chạy lại một test trên base (`VISUAL_WEB_ROOT`).
- **AC**:
  - [x] Job `baseline` của base xanh 5 lần chạy liên tiếp (`gh run rerun`), `visual.spec.ts:5` không cần nới ngưỡng.
    [Run 50215670428](https://github.com/votuandi/landing-page-full-page-ui/actions/runs/50215670428) trên `f4a4cb8`, lượt 1–5 đều qua 64/64, gồm cả bốn ảnh trang chủ mỗi lượt.
  - [x] `tenant.spec.ts:175` và `preset-home.spec.ts:79` qua 10/10 lần với `--repeat-each=10` chạy song song (local hoặc CI).
    Local trên `eca6413`, hai worker, không retry. Ca EN qua 10/10 (1,6 phút), đổi theme qua 10/10 (1,2 phút).
  - [x] Bảng "Test flaky đã biết" không còn ba mục trên. Đã kiểm tra bảng và hướng dẫn `VISUAL_WEB_ROOT` trong `tooling/visual/README.md`.
- **Ảnh local** trên `7910f83` giữ ngưỡng 0,005. Trang chủ qua 20/20 (bốn tổ hợp × năm lượt, ba worker, không retry), compare 64/64.
- Phụ thuộc: — · Agent: Codex · Cỡ: S
