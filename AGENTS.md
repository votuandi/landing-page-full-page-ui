# AGENTS.md — hướng dẫn chung cho Codex và Claude Code

File này là **nguồn duy nhất** cho quy ước dự án. `CLAUDE.md` import file này; Codex đọc trực tiếp.
Kế hoạch refactor đầy đủ (epic, user story, AC): [`roadmap/README.md`](roadmap/README.md).

## 1. Dự án là gì

Nền tảng website cho công ty điện mặt trời Việt Nam (lắp đặt, EPC, phân phối thiết bị). Hiện có 15 template,
mỗi template nằm trên một branch riêng (`minwy`, `template-2` … `template-15`). Branch `mono-repo-multi-tenent`
gom tất cả về **một codebase, nhiều theme, nhiều khách (tenant)**:

- **Theme** = design tokens (CSS variables): màu, font, bo góc, kính (glass), bóng đổ, tốc độ animation.
- **Section** = khối nội dung (hero, calculator, lead-form, projects, shorts…), mỗi loại có nhiều **variant** (`t08`, `t12`…)
  và **một schema dữ liệu dùng chung** cho mọi variant.
- **Preset** = theme + danh sách section sắp sẵn (thứ trước đây gọi là "template").
- **Site (tenant)** = preset đã được khách tùy biến + nội dung + tên miền + gói dịch vụ (feature flags).

Điểm bắt đầu của branch này là `template-15` (Next.js 15 App Router, React 19, TS strict, Tailwind 3 dùng token,
`node:test`). `template-15` là bản tham chiếu: token hóa hoàn toàn, có test, gộp tính năng 13 + 14.

## 2. Cấu trúc đích (sau Epic E1)

```
apps/web        Next.js: render site công khai theo tên miền (proxy/middleware → tenant), ISR
apps/admin      Next.js: CMS của site khách ở <slug>.admin.<platform> — tài khoản SiteUser theo tenant, section, media, lead, builder
apps/console    (E15-S02) Next.js: CMS nền tảng của super admin ở console.<platform> — tài khoản PlatformAdmin, customer, site, gói, ghost login
apps/worker     Node: Outbox, gửi lead/email, invalidation và cron
packages/cache   cache dùng chung và invalidation
packages/cms-ui  form nội dung và trình sửa section CMS
packages/config  cấu hình TypeScript/ESLint dùng chung
packages/env     schema và kiểm biến môi trường
packages/tokens   schema token + sinh CSS variables + Tailwind preset (không có màu mặc định của Tailwind)
packages/themes   t01-minwy, t02 … t15: token set + font + motion của từng template
packages/ui       primitive dùng chung (Button, Card, Dialog, Media, carousel, reveal) — chỉ đọc token
packages/sections <type>/schema.ts + <type>/<variant>.tsx + registry
packages/presets  preset JSON của từng template
packages/core     logic nghiệp vụ thuần: solarCalculator, price, phone, quoteCart, segment
packages/db       Prisma schema + client có ràng buộc tenant
packages/storage  driver lưu media: local (SSD VPS) | s3 | r2
packages/leads    adapter gửi lead (webhook, Google Sheets, Telegram) cấu hình theo tenant
packages/plans    gói dịch vụ → entitlements (cờ tính năng + giới hạn), override theo tenant
packages/auth     hai realm đăng nhập (site / platform): mật khẩu, phiên, TOTP, permission
packages/platform (E15-S06) cấu hình nền tảng (PlatformSetting) có zod schema + mặc định
infra/            docker, mail; caddy (on-demand TLS) E10-S02, aws E10-S04
docs-public/      hướng dẫn khách dùng CMS và runbook vận hành
roadmap/          kế hoạch, epic, story — cập nhật trạng thái khi làm xong story
```

## 3. Lệnh

Dựng môi trường mới: [Quickstart trong README](README.md#quickstart-linuxwsl-bash).

Trước E1 (repo một app, yarn): `yarn dev` · `yarn typecheck` · `yarn lint` · `yarn test` · `yarn build`.
Sau E1 (pnpm + Turborepo): `pnpm dev --filter web` · `pnpm turbo run typecheck lint test build`.
Chiến lược và cổng độ phủ: [TESTING.md](TESTING.md); `pnpm --filter <pkg> test:coverage` (core ≥ 85%, package khác có test ≥ 70%).
**Kiểm local trước CI**: mọi thứ chạy được ở local phải chạy trước khi push; CI chỉ để xác nhận, không dùng để tìm lỗi.
`bash scripts/local-ci.sh up` dựng Postgres 16 + Redis giống job `db` của CI (role, migrate, seed). Sau đó dùng `… db`
(test DB thật) và `… e2e <tenant|preview|admin|production|sections|journey>` — bộ nào phải chạy lấy từ bảng
`scripts/ci/checks-map.mjs` (`run.mjs verify` in ra; CI dùng cùng bảng để chọn job và test). Sandbox Codex không dùng được
Docker, nên Claude chạy các bước này; Codex trong sandbox cũng không chạy `pnpm turbo`, `prisma generate`, dev server, Playwright.
Riêng workflow **Codex `$run-story`** ở §6 dùng quyền thực tế của phiên: worker Codex được viết/chạy e2e,
DB/dev server/Playwright và checks cần thiết khi môi trường cho phép; bị chặn thì xin quyền đúng cơ chế hoặc báo blocker,
không lách sandbox và không tự chuyển sang Claude. Giới hạn mặc định ở đoạn này áp dụng cho playbook Claude giao Codex.
Trong playbook Claude, **spec e2e do Claude viết và chạy ngay** (retro E11-S03); `local-ci.sh e2e … -g` chạy production build (`E2E_SERVER=start`, nhanh và nhẹ), cả bộ chạy `next dev` như CI;
riêng test admin mở iframe preview (khớp `DEV_GREP`) luôn chạy `next dev`.
Ngoại lệ smoke: bộ `journey` chạy cả file trên mọi PR chạm `sections`, `core`, `leads`, `apps/web` (trừ lab/tài liệu/unit test); local mặc định production build, CI dùng `next dev`.
**Phạm vi PR** gồm unit/int package bị ảnh hưởng, e2e mới/sửa và smoke bắt buộc theo checks-map.
Chạy `pnpm audit --prod --audit-level high` trước bộ dài. `verify` kiểm lại audit trước Turbo.
**Regression toàn bộ sau merge** chạy riêng theo `regressionEvery` (8). `S.regression.due` dự báo mốc,
không mở rộng phạm vi PR. Sau merge, `story.mjs done` ghi lịch sử. Khi push lịch sử có mốc mới lên base,
`regression.yml` chạy Workspace và UI tests. Xem [quy trình phát hành](TESTING.md#regression-sau-merge).
Không tự gắn nhãn `regression` hoặc đẩy commit rỗng. Chỉ yêu cầu full trên PR khi người dùng chỉ định.
**Không chụp hay so ảnh màn hình** (quyết định người dùng 26/12/2026), kể cả ảnh bằng chứng trong spec, plan, report, PR:
kiểm giao diện bằng khẳng định Playwright (hiện đúng, không tràn 390/1440, axe, màu token, không lỗi trình duyệt).
Bộ `pages`/`matrix` chạy khi đầu vào giao diện đổi hoặc chạy full; cần mà bảng không bật → sửa bảng (kèm test trong `checks-map.test.mjs`).
Trước test/e2e: `node scripts/agents/doctor.mjs`; lệnh dài qua `doctor.mjs run --idle <phút> -- <lệnh>` (dừng khi treo).
Sau 30 phút kể từ lúc bắt đầu story, báo thời gian đã dùng, bước chặn và dự kiến tiếp theo. Báo ngay khi lỗi hạ tầng lặp lại.
**Ngân sách CI ≤ 20 phút** cho mọi job: gần chạm thì chia shard hoặc bỏ việc lặp, không nâng timeout, không bỏ test ([quy tắc](TESTING.md#ngân-sách-ci-tối-đa-20-phút)).
Chỉ retry job hạ tầng một lần trên cùng SHA khi có bằng chứng. Lần hai cùng lỗi → `CI_BLOCKED`, lưu log và bàn giao.
Tách lỗi đã tái hiện trên base thành việc riêng, giữ check đang đỏ và không tự bỏ qua điều kiện merge.
Chỉ dùng lại CI cho Markdown khi `scripts/ci/reuse-run.mjs` xác nhận và ghi run nguồn.
Với AC cần CI, ghi run id và tick AC ở commit `docs(roadmap): <ID> done` sau merge, không push commit tick lên PR.
Chỉ báo "xong" khi typecheck + lint + test đều qua trên phần bị ảnh hưởng.

## 4. Quy tắc bắt buộc

**Token, không hard-code.**
- Trong `packages/sections`, `packages/ui`, `apps/*`: cấm mã màu (`#0E7C3A`, `rgb(…)`), class tùy ý về màu/font/bo góc/bóng
  (`bg-[#…]`, `text-[#…]`, `rounded-[28px]`, `shadow-[…]`), và màu mặc định của Tailwind (`bg-white`, `text-slate-500`).
  Chỉ dùng class sinh từ token (`bg-bg-elevated`, `text-fg-muted`, `bg-primary`, `rounded-card`, `shadow-lg`…).
- Ngoại lệ duy nhất: file token trong `packages/themes/*`. Màu thương hiệu bên thứ ba (logo Zalo, Facebook) đặt trong
  `packages/ui/brand-icons` với chú thích lý do.
- Một section đặt sang theme khác phải tự đổi màu/font/bo góc theo theme đó mà không sửa code.

**Schema theo loại section, không theo variant.**
- Mỗi `packages/sections/<type>/schema.ts` export một zod schema + giá trị mặc định. Mọi variant của type đó nhận đúng
  props sinh từ schema. Không thêm trường riêng cho một variant; nếu cần, thêm trường tùy chọn vào schema chung.
- Đổi variant hoặc đổi theme không được làm mất nội dung.
- Thay đổi schema phải kèm migration dữ liệu (`packages/sections/<type>/migrations.ts`) và tăng `schemaVersion`.

**Tenant isolation.**
- Mọi truy vấn dữ liệu nội dung đi qua repository có `tenantId` bắt buộc; không gọi Prisma trực tiếp từ route/page.
- Cache tag luôn có tiền tố tenant: `tenant:<id>`, `tenant:<id>:page:<slug>`, `tenant:<id>:collection:<name>`.
  Ngoại lệ duy nhất: dữ liệu toàn nền tảng dùng `platform:settings`, `platform:entitlements` (D19).
- Khóa media public có tiền tố `tenants/<tenantId>/`, private dùng `private/<tenantId>/`, upload cách ly dùng
  `quarantine/<tenantId>/`. Chỉ `tenants/` được phục vụ public. Không bao giờ dùng đường dẫn do người dùng gửi lên làm khóa.
- Hai realm tài khoản không lẫn nhau (D17): `apps/admin` chỉ nhận phiên `SiteUser` có `tenantId` trùng tenant của host và
  kiểm `requirePermission(...)` trên mọi Server Action/route; `apps/console` chỉ nhận phiên `PlatformAdmin`. Không thêm
  trường hoặc bảng nối `SiteUser` với `PlatformAdmin`. Truy vấn chéo tenant chỉ qua `forPlatform()` trong console/worker, có ghi `AuditLog`.
- Vai trò `client` (khách hàng cuối, D20) chỉ có phiên `storefront` trên `apps/web`, không bao giờ được phiên `admin`.
  Trang/component được cache (ISR, `"use cache"`) không đọc cookie hay phiên; dữ liệu cá nhân trả với `private, no-store`.

**Tính năng theo gói.** Section/tính năng có thu phí phải khai báo entitlement trong `packages/plans` và kiểm tra bằng
`can(site, "calculator")` ở cả server render lẫn API — không chỉ ẩn ở UI. Cấu trúc trang/section của site (wizard tạo site,
CMS, builder) luôn kiểm bằng `validateSiteStructure` (D21), kể cả thao tác của super admin.

**Khác.**
- Nội dung hiển thị mặc định tiếng Việt, hỗ trợ VI/EN qua trường localizable (`{ vi, en? }`).
- Không thêm dependency runtime nếu chưa ghi lý do trong PR. Đã chấp thuận cho kế hoạch: `zod`, `@prisma/client`,
  `@aws-sdk/client-s3`, `sharp`, `@dnd-kit/*`, `ioredis`.
- Hiệu ứng tôn trọng `prefers-reduced-motion`; nội dung vẫn hiện khi tắt JavaScript.
- Dữ liệu mẫu (tên công ty hư cấu, số liệu) phải gắn nhãn `[DỮ LIỆU MẪU]` như các template hiện có.
- Không sửa file trong `.agents/skills/*` cài từ bên ngoài (quản lý bằng `npx skills update`); skill riêng của dự án
  nằm trong `.agents/skills/` với tiền tố `solar-`.

## 5. Lấy code từ các branch template

Các template **không merge** vào branch này. Lấy từng file bằng `git show origin/template-NN:<path>` rồi chuyển thành
section variant / theme theo skill `solar-section-variant` và `solar-theme-port`. Bảng tra section ↔ template:
[`roadmap/01-template-analysis.md`](roadmap/01-template-analysis.md).

## 6. Phối hợp Claude Code ↔ Codex

Trong Claude Code, mỗi story chạy bằng playbook **`/run-story <ID|next>`** (skill `.claude/skills/run-story`).

**Workflow riêng cho Codex — `$run-story <ID|next>`**, tại `.agents/skills/run-story/SKILL.md`:
Codex chính điều phối subagent/worker riêng cho **plan → implement (cả design pass/e2e nếu có) → test → tạo PR → reviewer mới độc lập**.
Planner hỏi sâu người dùng ("grill me") khi thiếu quyết định chặn; đủ thông tin thì tiếp tục, không bắt buộc duyệt plan trừ `--confirm`.
Review chặn merge → implementer sửa, tester kiểm lại, reviewer độc lập review SHA cuối, lặp tới khi đủ điều kiện merge;
giữ chặn an toàn 5 vòng/không tiến triển; đủ "Điều kiện agent tự merge" dưới đây thì Codex chính merge.
Đây là ngoại lệ được người dùng yêu cầu cho phân vai Claude/Codex bên dưới và skill `solar-story-plan`/`solar-story-exec`:
không cần Claude duyệt plan, quản lý Git, design pass, viết/chạy e2e hoặc review; Codex chính làm Git/PR theo quyền thực tế,
worker không đổi branch/commit/push. Reviewer không từng tham gia plan/implement/test và dùng context mới.
Giữ mọi quy tắc chất lượng/test/tenant/token/schema/entitlement; chỉ thay phân vai và giới hạn môi trường lịch sử bằng quyền thực tế.
Không sửa `routing.json`; lưu effective roles theo phiên và sửa attribution trong body PR sinh từ helper cho đúng người làm.
Các bước 1–5 dưới đây và routing mặc định tiếp tục áp dụng cho **playbook Claude**.

1. **Plan** → `roadmap/plans/<ID>.md`, theo `"planPolicy"` trong `scripts/agents/routing.json`. Hiện tại `claude`:
   Claude tự khảo sát và viết plan cho mọi story; Codex chỉ implement và không viết plan/brief. Lựa chọn khác `budget`:
   story logic thường Codex viết nháp, Claude duyệt; story kiến trúc (`architecture`) và story UI Codex khảo sát (brief),
   Claude viết plan (skill `solar-story-plan`).
2. **Thực thi** theo mode trong `routing.json`:
   - `claudeFull` (thiết kế UX mới): Claude làm toàn bộ.
   - `split` (port template, section variant, màn hình CMS theo mẫu): Codex dựng, Claude làm design pass.
   - còn lại: Codex làm toàn bộ (skill `solar-story-exec`).
   Sandbox Codex khóa ghi `.git`, nên Claude tạo branch và commit theo "Commit đề xuất" của Codex (`Co-Authored-By: Codex`).
3. Việc cơ học chạy bằng `scripts/agents/run.mjs` (`verify`, `commit`, `pr-body`), Claude chỉ đọc tóm tắt; rồi push, tạo PR.
   Claude không tạo được PR (GitHub MCP / `gh` lỗi) → giao Codex tạo PR. Không bao giờ để người dùng tự tạo PR.
4. **Review** theo `"reviewPolicy"` trong `routing.json`. Hiện tại `claude`: Claude review mọi story bằng subagent
   (model `claudeReviewModel`, mặc định Sonnet) để tiết kiệm quota Codex; với `selfReview: "swap"`, story do Claude viết
   vẫn sang Codex review — trừ `/run-story … --agent claude`: chế độ chỉ Claude, cả phiên (plan, thực thi, tạo PR,
   review bằng subagent ở chế độ "Tự review", sửa) không gọi Codex. Lựa chọn khác: `codex-except-architecture` (Codex review mọi story trừ 15 story
   `architecture` do Claude review), `codex` (Codex review tất cả), `parity` (lẻ → Codex, chẵn → Claude). Khi agent
   review code chính nó viết (`selfReview: "allow"`), skill `solar-pr-review` chạy chế độ "Tự review" và PR ghi cảnh báo. Skill `pr-review`, định dạng `solar-pr-review`.
   **Cân tải**: `"budget"` trong `routing.json` — `balanced` (mặc định), `claude-saver` khi Claude sắp hết quota,
   `codex-saver` khi Codex sắp hết. Xem tỷ lệ: `node scripts/agents/story.mjs load`.
5. Review liệt kê issue + case chưa cover AC/yêu cầu của story. Finding P0/P1 và case chưa cover → người viết sửa,
   review lại, lặp tới khi PR merge được (APPROVE, CI xanh, không conflict; chặn an toàn 5 vòng) rồi agent điều phối tự merge và báo người dùng.
   **Điều kiện agent tự merge** (quyết định người dùng 26/12/2026), phải đủ cả:
   - Reviewer theo routing đã `APPROVE` trên SHA code cuối, không còn P0/P1 và mục "Chưa cover". PR không thuộc story:
     agent đọc hết diff trước khi merge.
   - Mọi check CI xanh hoặc skipped có chủ đích, không conflict, không phải draft. Còn check đỏ, kể cả nghi flaky → không merge, báo người dùng.
   - `gh pr merge <số> --squash --match-head-commit <SHA đã review>`. Cấm `--admin`, bỏ check hoặc sửa bảo vệ nhánh để merge.
   Người dùng yêu cầu dừng trước merge thì theo yêu cầu đó. Chỉ áp dụng cho PR vào base của story, không cho `master` hay deploy.

Skill đã cài trong `.agents/skills` (lý do chọn/bỏ: ADR D16, D22). **Codex dùng skill như Claude**: danh sách theo vai
(exec / tự review / sửa / review / plan) và loại story nằm ở `"skills"` trong `routing.json` (`story.mjs info` → `S.skills`),
prompt giao việc in ra; Codex mở `.agents/skills/<tên>/SKILL.md` trước khi dùng; `run.mjs skills <ID>` đối chiếu log
Codex. **Bắt buộc** = phải dùng và ghi vào report mục `## Skill đã dùng` (`run.mjs verify` cảnh báo khi thiếu):
- Định vị code (bắt buộc): `codegraph` — `codegraph sync`, `codegraph explore|node|callers|impact` (index local
  `.codegraph/`, đặt `CODEGRAPH_TELEMETRY=0`). Câu hỏi kiến trúc dính tài liệu: `graphify` (`python -m graphify query`).
- Plan (bắt buộc): mục "Hạ tầng tái dùng", "Case biên & bất biến", "Cách kiểm chứng" theo `roadmap/plans/README.md`;
  checklist case biên `.agents/skills/solar-pr-review/checklists.md`.
- Thực thi (bắt buộc): `ponytail` mức `full` (`AGENTS.md` §4 ưu tiên hơn); `test-driven-development` (case biên → test
  viết trước); `verification-before-completion` (chỉ báo qua khi đã thấy output).
- Tự review trước khi push (bắt buộc, bước 4.5 `/run-story`): checklist + `codegraph impact` + `ponytail-review`.
- Sửa theo review (bắt buộc): `receiving-code-review` — thẩm định, sửa theo bất biến, test tái hiện FAIL trước.
- Debug: `debugging-and-error-recovery`. Bằng chứng UI: lab `apps/web /lab/*` + spec `tooling/visual`; MCP `playwright`
  lỗi → `playwright-cli`; viết e2e: `webapp-testing`.
- Giao diện: `frontend-design`, `ui-ux-pro-max`, `design-system`, `web-design-guidelines`; trang công khai thêm
  `design-taste-frontend`, `redesign-existing-projects` (màu/font đề xuất → token trong `packages/themes`; không dùng
  cho admin/console).
- Theo việc: `security-and-hardening` (tenant/auth/upload), `performance-optimization`, `source-driven-development`,
  `code-simplification`, `frontend-ui-engineering`, `browser-testing-with-devtools`; sửa skill `solar-*`: `skill-creator`.
- OmniRoute (`cli-setup`, `omni-auth`, `omni-mcp`): chưa dùng tới khi dự án chạy gateway.

Tra cứu nhanh: `node scripts/agents/story.mjs list --todo` (trạng thái, người làm, reviewer), `… info <ID>`, `… next`.
Tiến độ: `/get-progress [ID|Ex]` (`… progress`) báo % story/epic + ước lượng thời gian còn lại.

- Branch: `<type>/<STORY-ID>-<slug>` (vd. `feat/E3-S02-kieu-du-lieu-nen`), tách khỏi `mono-repo-multi-tenent`.
  Playbook chạy tuần tự trong cây làm việc chính; chạy song song thì dùng git worktree riêng.
- Debug Next.js chạy thật: MCP `next-devtools`, `playwright` — agent nào đang làm story thì dùng.
- Commit theo Conventional Commits có scope là package hoặc story: `feat(sections): … [E3-S02]`.
- Khi xong story: tick AC có bằng chứng trong file epic ở `roadmap/epics/` trước khi mở PR; AC chờ CI (run id) và link PR
  ghi ở commit `docs(roadmap): <ID> done` trên base sau merge, không push lên PR.

## 7. Định nghĩa hoàn thành (DoD) cho mọi story

1. Mọi AC của story đạt, có bằng chứng (test, log).
2. `typecheck`, `lint`, `test` qua (CI build package đổi trên PR và build toàn bộ ở regression, xem §3); không còn vi phạm luật token (`pnpm lint:tokens` sau E2).
3. Có test cho logic mới (unit với `node:test`/vitest; e2e Playwright cho luồng người dùng).
4. Đã được review theo `reviewPolicy` (§6), mọi finding P0/P1 đã xử lý.
5. Tài liệu (README package, roadmap) cập nhật nếu hành vi thay đổi.
