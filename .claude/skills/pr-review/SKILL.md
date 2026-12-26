---
name: pr-review
description: Review PR của một story theo S.reviewer từ scripts/agents/story.mjs; review ở local (không đăng lên PR), liệt kê issue và case chưa cover AC/yêu cầu, giao người viết S.author sửa rồi reviewer review lại cho tới khi PR merge được (CI xanh, không conflict), sau đó tự merge và báo người dùng. Dùng khi /run-story tới bước review, hoặc người dùng gõ /pr-review <số PR|STORY-ID>.
argument-hint: "<số PR | STORY-ID> [--reviewer claude|codex] [--claude-only]"
---

# /pr-review — review PR của story

Tham số: `$ARGUMENTS`.

## 1. Xác định PR và vai trò

1. Có STORY-ID → tìm PR mở có head `*/<ID>-*` (GitHub MCP `list_pull_requests` hoặc `gh pr list --search "<ID>"`).
   Có số PR → đọc PR, lấy STORY-ID từ tiêu đề `[E\d+-S\d+]`.
2. `node scripts/agents/story.mjs info <ID>` → `S`. Reviewer = `S.reviewer` (tính theo `reviewPolicy` trong
   `scripts/agents/routing.json`); `--reviewer` ghi đè. Người viết = `S.author` (hoặc "Người viết" trong mô tả PR nếu khác).
   `--claude-only` (từ `/run-story --agent claude`, hoặc người dùng yêu cầu chỉ dùng Claude): reviewer = Claude, người sửa =
   Claude, chế độ "Tự review"; không gọi `codex exec` ở bất kỳ bước nào, kể cả khi đổi vòng.
3. Vòng review `n` = số file `<S.runDir>/review-r*.md` hiện có + 1. Vòng lặp review → sửa chạy cho tới khi PR merge được
   (mục 4); chặn an toàn: `n > 6` (đã 5 vòng sửa) → dừng, báo người dùng.
4. Lấy code: `git fetch origin <branch>`; review trên `origin/<S.base>...origin/<branch>`.
5. Ghi SHA được review mỗi vòng vào `<S.runDir>/review-shas.json` (`{"r1":"<sha>",…}`) ngay khi gọi review. Vòng `n > 1`
   dùng `<SHA vòng trước>` = `review-shas.json["r<n-1>"]`.

## 2. Thực hiện review

Định dạng kết quả **bắt buộc** theo skill `solar-pr-review` (dòng đầu `VERDICT: APPROVE` hoặc `VERDICT: CHANGES_REQUESTED`).

### Reviewer = codex
Chạy nền, chờ thông báo:
```bash
codex exec -C "$(pwd)" -s read-only -c model_reasoning_effort=<vòng 1: S.codexEffort.review | vòng > 1: S.codexEffort.reReview> \
  -o "<S.runDir>/review-r<n>.md" \
  "Dùng skill solar-pr-review. Review PR #<số> — story <ID> (<S.epicFile>), plan <S.planFile>. \
Diff: <vòng 1: git diff origin/<S.base>...origin/<branch> | vòng > 1: git diff <SHA vòng trước>..origin/<branch>, chỉ \
soát phần sửa theo mục 'Vòng 1 và các vòng sau' của skill>. Vòng <n>.<nếu S.selfReviewConflict: Tự review.> \
Liệt kê mọi issue (Finding) và mọi case chưa cover hết AC + yêu cầu của story (mục 'Chưa cover'). \
Rà thêm over-engineering trên diff theo skill ponytail-review nếu có (tối đa P2 trừ khi gây lỗi). \
Skill review: <S.skills.review> — mở .agents/skills/<tên>/SKILL.md trước khi dùng (codegraph là CLI).\
<nếu CI đỏ: CI đang lỗi: <tên job + đuôi log>.>\
<nếu n>1: Kiểm tra các finding và mục chưa cover của vòng trước trong <S.runDir>/review-r<n-1>.md đã được xử lý chưa.>" \
  < /dev/null > "<S.runDir>/review-r<n>.log" 2>&1
```
Không sửa, không rút gọn kết luận của Codex.

### Reviewer = claude
Vòng 1 soát cả PR; vòng `n > 1` chỉ soát `git diff <SHA vòng trước>..HEAD` theo mục "Vòng 1 và các vòng sau" của
`solar-pr-review`. Luôn review bằng subagent (ngữ cảnh riêng, không làm phình phiên chính, và độc lập với người viết): gọi Agent tool
`subagent_type: general-purpose`, `model: <S.claudeReviewModel>` (mặc định `sonnet` — rẻ hơn, đủ cho review theo AC;
đổi trong `routing.json`), `run_in_background: false`. Prompt chỉ gồm: dùng skill `solar-pr-review`, số PR, branch,
base, đường dẫn story và plan, vòng `n`, file review vòng trước (nếu có), rà over-engineering bằng `ponytail-review`
(nếu đã cài), file UI thì áp thêm `web-design-guidelines`, **chạy** test unit/int của mọi package trong diff
(`set -a; . ./.env.ci.local; set +a; pnpm --filter <pkg> test`) thay vì dựa vào log của người viết — E11-S03: review chỉ đọc
log đã APPROVE một hồi quy bảo mật ở worker mà `outbox.int.test` bắt được ngay,
và yêu cầu ghi kết quả vào `<S.runDir>/review-r<n>.md` rồi chỉ trả về dòng `VERDICT` + số finding P0/P1/P2.
Không đưa tóm tắt "đã làm gì" của người viết. Phiên chính chỉ đọc kết quả trả về, không đọc lại diff.

## 3. Review ở local — không đăng lên PR

Kết quả review chỉ nằm ở `<S.runDir>/review-r<n>.md`. **Không** đăng review hay comment lên PR (kể cả comment "đã sửa"
hay "sẵn sàng merge"). Báo người dùng trong phiên: dòng `VERDICT`, danh sách tiêu đề issue (P0/P1/P2) và các case chưa
cover.

## 4. Xử lý kết luận

**PR merge được** khi đủ cả 4 điều kiện:
1. `VERDICT: APPROVE` — không còn finding P0/P1, không AC ❌, mục "Chưa cover" trống (hoặc chỉ còn mục `[ngoài agent]`
   đã có bằng chứng, vd. CI).
2. CI xanh trên **commit code cuối** của PR (commit cuối có file khác `*.md`): GitHub MCP `pull_request_read`
   (`method: get_check_runs` / `get_status`) hoặc `gh pr checks <số> --watch`. CI đang chạy → chờ (`gh … --watch`, hoặc
   ScheduleWakeup/Monitor ~5 phút/lần), không poll dày. Commit sau đó chỉ đổi `*.md` → **không chờ**: CI tự dùng lại kết
   quả xanh (`scripts/ci/reuse-run.mjs`, job nặng skipped); báo theo SHA code cuối (PR #80: chờ ~9′ vô ích cho một dòng roadmap).
   Mục `[ngoài agent]` cần CI làm bằng chứng → ghi run id vào `review-r<n>.md` và báo cáo; **không push commit tick AC lên
   PR** — tick ở commit `docs(roadmap): <ID> done` sau merge (`run-story` Bước 7).
3. Không conflict với base (`pull_request_read` `method: get` → `mergeable`/`mergeable_state`). Conflict → rebase/merge base
   vào branch (Claude làm, Codex sửa nếu có lỗi), chạy lại `verify`.
4. `node scripts/agents/run.mjs verify <ID>` chỉ còn cảnh báo đã được ghi chú trong PR.

- Đủ 4 điều kiện và "Điều kiện agent tự merge" (`AGENTS.md` §6) → tự merge bằng lệnh ghi ở đó, báo người dùng (PushNotification nếu có) kèm finding P2 còn lại, và kết thúc. Finding P2 không chặn: liệt kê, không bắt sửa.
- **Còn bất kỳ check đỏ nào thì không merge và không viết "sẵn sàng merge"**, kể cả khi Claude cho là flaky hay đỏ có chủ đích (E11-S03 đã
  báo sai 2 lần). Báo trạng thái từng check đỏ + bằng chứng + lựa chọn, để người dùng quyết.
- Chưa đủ (`VERDICT: CHANGES_REQUESTED`, CI đỏ hoặc conflict) → người viết sửa các finding P0/P1, mọi mục "Chưa cover"
  không gắn `[ngoài agent]`, và lỗi CI. **Quy tắc sửa (mọi người viết, kể cả Claude)** — skill `receiving-code-review` +
  `test-driven-development`, chi tiết ở `solar-story-exec` mục "Tiếp tục / sửa lỗi": thẩm định finding (sai → rebuttal),
  gọi tên bất biến và sửa theo bất biến, test tái hiện viết trước (phải FAIL trên code cũ) vào file test hồi quy của
  story, `codegraph impact` symbol đã sửa, chạy lại toàn bộ test package, rồi tự review (bước 4.5 của `run-story`) trên
  diff vòng sửa trước khi push. CI đỏ: đối chiếu danh sách flaky đã biết (`tooling/visual/README.md`); job lỗi cả lần
  chạy lại → điều tra trên base (`VISUAL_WEB_ROOT`) trước khi kết luận flaky, ghi đúng tên test và dòng.
  - Người viết Codex (chạy nền, Codex không ghi được `.git` nên Claude commit bằng `node scripts/agents/run.mjs commit <S.runDir>/fix-r<n>-report.md` — xem
    `run-story`):
    ```bash
    git switch <branch>
    # Ghi prompt vào <S.runDir>/fix-r<n>-prompt.md: "Dùng skill solar-story-exec. Sửa các finding P0/P1 và mọi mục
    # 'Chưa cover' (trừ [ngoài agent]) trong <S.runDir>/review-r<n>.md; mỗi case chưa cover có code + test/bằng chứng.
    # <nếu CI đỏ: Sửa lỗi CI: <tên job + đuôi log>.> Không làm thêm việc khác. Skill khi sửa: <S.skills.fix>; tự review:
    # <S.skills.selfReview>. Chạy lại lệnh kiểm tra trong <S.planFile>. Báo cáo: <S.runDir>/fix-r<n>-report.md"
    # resume: nối tiếp phiên dựng code (Codex còn nhớ plan + code đã viết); tự về phiên mới khi cần.
    bash scripts/agents/codex.sh <S.runDir> fix-r<n> <S.codexEffort.exec> <S.runDir>/fix-r<n>-prompt.md resume
    ```
  - Người viết Claude: tự sửa trên branch.
  - Story `split`: finding về trình bày (bố cục, tương phản, responsive, hiệu ứng) → Claude sửa; finding về logic/schema/
    test → Codex sửa như trên.
  - `node scripts/agents/run.mjs verify <ID>` (chỉ đọc tóm tắt), `git push` (ghi SHA commit sửa cho báo cáo cuối).
  - Chờ CI của commit mới, rồi quay lại bước 1 với vòng `n+1` (reviewer theo `S.reviewer` review lại toàn bộ PR).
  - **Ngoại lệ — vòng sửa nhỏ, Claude tự kết luận** khi đủ cả:
    - `S.author = codex` và reviewer là Claude (`S.reviewer = claude`, không bị `--reviewer` ghi đè sang Codex);
    - diff của vòng sửa (`git diff <SHA trước sửa>..HEAD`) chỉ đụng tài liệu (`roadmap/`, `*.md`), cấu hình nhỏ
      (`package.json`, `tsconfig*`, `turbo.json`, eslint/CI config) hoặc lockfile — lockfile không tính vào giới hạn dòng;
    - tổng ≤ ~20 dòng thay đổi (không tính lockfile), không đổi logic/source, không thêm dependency runtime;
    - CI xanh trên commit code cuối (commit chỉ `*.md` sau đó không cần chờ), không conflict.
    Claude tự đọc diff vòng sửa, đối chiếu từng finding / mục "Chưa cover" của `review-r<n>.md`, ghi kết luận vào
    `<S.runDir>/review-r<n+1>.md` theo định dạng `solar-pr-review` (dòng đầu `VERDICT: …`, ghi "Claude kiểm vòng sửa nhỏ").
    Có điểm nghi ngờ (thay đổi lan rộng, finding chưa rõ đã sửa) → quay về review đầy đủ theo `S.reviewer`.
    Khi `S.author = claude`, không dùng ngoại lệ này; Codex phải review lại theo routing review chéo — trừ khi
    `--claude-only`: khi đó subagent Claude review lại mọi vòng.
  - Dừng sớm và báo người dùng (kèm ý kiến của Claude: đồng ý / cho rằng finding sai và vì sao) khi: cùng một finding
    "chưa sửa" ở 2 vòng liền; finding cần quyết định của người dùng (phạm vi, dependency, đổi AC); hoặc chạm chặn an toàn
    ở mục 1.3.
- Reviewer báo finding mà người viết cho là sai → không tự bỏ qua: ghi phản biện vào `<S.runDir>/review-r<n>-rebuttal.md`
  và đưa vào prompt review vòng sau; vẫn bất đồng → để người dùng quyết.

## 5. Báo cáo

Một đoạn ngắn: PR, reviewer, số vòng, issue và case chưa cover đã sửa qua các vòng, trạng thái CI, finding P2 còn lại
(nếu có), link PR, và câu chốt **"PR #<số> đã merge (<SHA>)"** (hoặc lý do dừng).
