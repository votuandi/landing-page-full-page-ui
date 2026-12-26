---
name: run-story
description: Điều phối trọn roadmap story Solar bằng Codex và subagent riêng cho plan, implement, test và review độc lập; hỏi sâu khi thiếu quyết định, tạo PR, lặp sửa đến khi merge được. Dùng khi gọi $run-story hoặc /run-story kèm ID hay next, hoặc yêu cầu chạy story trong Codex.
---

# Run story — Codex điều phối subagent

Đường dẫn tính từ gốc repo. Đây là workflow Codex theo ngoại lệ tại `AGENTS.md` §6;
playbook `.claude/skills/run-story/SKILL.md` vẫn dành cho Claude.
Codex chính điều phối, hỏi người dùng, tích hợp, quản lý Git/PR/CI; subagent làm các vai riêng.
Không gọi Claude hoặc tạo phiên Codex CLI lồng nhau. Chỉ merge khi đủ "Điều kiện agent tự merge" (`AGENTS.md` §6).

## Cách gọi

- `$run-story <ID>` hoặc `/run-story <ID>`: chạy/tiếp tục đúng story.
- `$run-story next`: `node scripts/agents/story.mjs next`, rồi `info <ID>` cho ID được chọn.
- `--confirm`: chờ người dùng duyệt plan trước implement. Mặc định đủ thông tin thì tự tiếp tục.
- `--no-pr`: dừng sau implement, test và commit; không mở PR.
- `--agent codex`: tương đương mặc định. `--agent claude`: chuyển yêu cầu sang playbook Claude.
- `--force`: chỉ bỏ kiểm dependency khi người dùng truyền rõ; không bỏ test/review/quyền sandbox.

Lời gọi workflow cho phép branch/commit/push/PR và subagent trong phạm vi story.
Quyền thực tế do môi trường quyết định: thao tác bị chặn cần escalation đúng cơ chế; không lách sandbox
qua worker/công cụ khác. Thiếu quyền/tool bắt buộc → ghi blocker, tiếp tục phần độc lập được phép.
Không chuyển việc sang Claude chỉ vì tài liệu mô tả sandbox Windows cũ.

## Vai trò và cách giao việc

Dùng tool spawn/followup/send/wait hiện có của phiên; mỗi vai là subagent mới, kế thừa model mặc định.
Không ép model/effort khác khi chưa được yêu cầu. Không có worker/subagent tool → báo blocker;
không giả vờ tự review trong cùng phiên là review độc lập.

| Vai | Đầu vào | Quyền ghi | Đầu ra |
|---|---|---|---|
| Planner | AC/story, ADR, code, câu trả lời người dùng | Plan, câu hỏi/báo cáo khảo sát | Plan đủ quyết định và yêu cầu→test |
| Implementer | Plan đã chốt, AC, file sở hữu, skill | Code/test trong phạm vi giao | RED→GREEN, tự review, file đổi/report |
| Tester | AC/plan, diff, file đổi, bộ kiểm bắt buộc | Test/fixture/evidence được giao, test-report | Kết quả thật, exit code/log, case thiếu |
| Reviewer | AC/plan trước, base/head SHA, diff, test evidence | Không sửa code/test/Git | APPROVE/CHANGES_REQUESTED và finding |

Reviewer phải là agent mới chưa tham gia plan/implement/test, `fork_turns=none` nếu tool hỗ trợ.
Cho đường dẫn thật để nó tự đọc, không gửi lập luận hoặc kết luận mong muốn của người viết.
Cùng model vẫn có điểm mù: áp dụng checklist "Tự review" tăng cường của `solar-pr-review`, ghi rõ
review độc lập về phiên/context, không tuyên bố review chéo model. Codex chính lưu output reviewer vào file.

Chạy tuần tự theo giai đoạn; nhiều implementer chỉ khi phần việc độc lập, file sở hữu không trùng,
giao diện và người tích hợp rõ ràng. Chung working tree: chỉ Codex chính đổi branch/stage/commit/push;
dừng mọi writer trước test/review trên snapshot cố định. Không đổi branch khi worker còn chạy.
Giữ concurrency theo phiên, không tạo worktree chỉ để chạy các vai tuần tự.

Prompt mỗi worker gồm ID, cwd, branch/base, plan/epic, vai, file được/không được sửa, skill phải mở,
điều kiện hoàn thành, output và giới hạn quyền. Worker không có tool hỏi thì trả câu hỏi cho Codex chính.
Lưu agent ID/vai/artifact để resume; không chỉ dựa vào lời báo xong của worker.

## 0. Trạng thái và chuẩn bị

Đọc `AGENTS.md`; chạy `node scripts/agents/story.mjs info <ID>` lấy `S`.
Giữ metadata dependency, base/branch, plan/epic/runDir, kind/architecture, skills/checks/regression.
Vai thực tế là Codex coordinator + planner/implementer/tester/reviewer subagent; không dùng
`S.planMode/mode/author/designPass/reviewer` để chuyển việc sang Claude. Không sửa routing tạm hay lâu dài.

- `S.done` → báo đã xong; `!S.ready` mà không `--force` → báo dependency chặn.
- Kiểm branch, status, plan, `HANDOFF.md`, artifacts và PR cho đúng branch/base.
  Không stash/reset/ghi đè thay đổi ngoài story. Thay đổi chưa rõ nguồn → hỏi trước khi đụng tới;
  thay đổi xác định thuộc story đang tiếp tục → resume từ report.
- Tạo/tiếp tục `S.branch` từ `S.base`, fetch khi cần xác định base mới nhất; không đổi branch chứa thay đổi người dùng.
  Git bị khóa → xin quyền đúng cơ chế, không nhờ worker lách quyền.
- Tạo `S.runDir/run-state.json`: ID, stage, base/branch, effective roles, agent IDs, plan,
  tested/reviewed SHA, PR URL và blockers. PR đã có → đọc review/CI rồi resume, không tạo trùng.
- Ghi `startedAt` và giữ thời điểm gốc khi resume. Sau 30 phút báo thời gian, blocker, ETA và phương án.
Đọc [TESTING.md](../../../TESTING.md#regression-sau-merge) cho lịch sau merge và quy tắc retry.
Chạy doctor và CodeGraph (`CODEGRAPH_TELEMETRY=0`). Doctor lỗi → sửa nguyên nhân được phép,
  không kill tiến trình không rõ chủ. DB/quyền thiếu → làm phần độc lập và ghi checks bị chặn.

## 1. Planner và “grill me”

Spawn planner mới. Mở `solar-story-plan` và `roadmap/plans/README.md` để dùng cách khảo sát/khung plan;
ngoại lệ tại `AGENTS.md` cho phép plan chính thức cho cả UI/architecture, không phải nháp chờ Claude.
Plan sẵn có → planner kiểm theo code/AC, cập nhật phần cần thiết, không viết lại vô cớ.
Khảo sát hạ tầng tái dùng, CodeGraph/Graphify khi liên quan, dữ liệu preset/seed/fixture chịu ảnh hưởng,
tenant/token/entitlement và checks-map. Output `S.planFile`: yêu cầu→test, thiết kế đã chốt, file sở hữu,
case biên/bất biến, dữ liệu bị ảnh hưởng, các bước/cách kiểm chứng; UI có hợp đồng e2e/design pass.

“Grill me” là hỏi sâu để chốt điều còn thiếu: giả định mâu thuẫn, scope, UX, đánh đổi kiến trúc/dữ liệu,
failure case. Chỉ hỏi thứ repo/nguồn kết nối chưa trả lời được; ưu tiên tác động lớn, đưa phương án/khuyến nghị.
Hỏi từng nhóm nhỏ qua tool hỏi người dùng hiện có hoặc tin nhắn nếu thiếu tool; follow-up theo câu trả lời.
Không hỏi máy móc khi yêu cầu rõ. Lưu câu trả lời/giả định trong plan; câu hỏi chặn → chờ trước phần phụ thuộc,
vẫn khảo sát phần độc lập. Hết thời gian chờ không phải đồng ý. `--confirm` → chờ duyệt rõ;
mặc định Codex chính kiểm plan đủ rồi tiếp tục. Commit plan trước implementation khi quyền cho phép.

## 2. Implementer worker

Spawn implementer mới với plan đã chốt. Mở `solar-story-exec`, `S.skills.exec/selfReview`, TDD và skill theo việc.
Giữ quy tắc chất lượng/schema/token/tenant/entitlement/report/checklist của skill con; ngoại lệ Codex thay
các đoạn bắt buộc Claude plan/design/e2e/Git bằng phân vai ở đây. Implementer không làm Git/PR.
UI do worker Codex hoàn tất cả design pass; e2e do worker Codex viết/chạy với quyền thực tế, không để chờ Claude.
Tester có thể bổ sung test/fixture sau, nhưng test hành vi mới/bug phải viết trước code theo TDD.

Implementer làm đủ plan, kiểm tra nhanh, tự review: checklist, `codegraph impact`, `ponytail-review`.
Ghi report từng worker; Codex chính tích hợp `codex-report.md` theo khung `solar-story-exec`.
Thiếu thiết kế/đổi scope lớn → trả planner và Codex chính quyết định, hỏi người dùng khi thực sự cần.

## 3. Tester worker riêng

Sau khi writer đã dừng, spawn tester mới. Tester tự đọc AC/plan/diff, tìm case thiếu và chạy lệnh thật.
Mở `verification-before-completion`, `webapp-testing` khi e2e, skill debug khi lỗi. Chạy doctor trước test.
Chạy `pnpm audit --prod --audit-level high` trước bộ dài. Lấy scope từ checks-map và plan: typecheck/lint/test package bị ảnh hưởng, lint token khi liên quan,
DB/e2e mới/sửa, smoke journey theo bảng; kiểm build theo policy. `S.regression.due` chỉ dự báo lịch sau merge. Pixel đổi → visual/matrix theo bảng;
thiếu trigger thì sửa bảng kèm test. Không tự bỏ required check.

Tester được thêm test/fixture được giao; bug production → trả implementer sửa, không âm thầm sửa rồi tự xác nhận.
Sau sửa, chạy test tái hiện và bộ package bị ảnh hưởng, cập nhật scope. Lệnh dài qua `doctor.mjs run --idle … -- …`.
Dùng DB/dev server/Playwright trong quyền thực tế, quản lý/dọn tiến trình phiên, xin quyền đúng cơ chế nếu bị chặn.

Ghi `test-report.md`: snapshot code (SHA khi sạch; nếu bẩn thì HEAD + diff và file mới),
mỗi lệnh/exit code/log, expected→actual theo AC, case biên, PASS/FAIL/BLOCKED.
Codex chính đọc output/log cần thiết để xác nhận; chỉ tick AC có bằng chứng, không tick CI chưa có.
Stage/commit đúng file story rồi cố định SHA. Nếu snapshot code/test không đổi, gắn evidence với SHA commit;
snapshot đổi → tester chạy lại phần bị ảnh hưởng, không gắn kết quả cũ vào SHA mới bằng suy đoán.
Chạy `node scripts/agents/run.mjs verify <ID>` khi tree sạch; đọc verify.json/exit code/checks.log.
Helper chỉ liệt kê một số `requiredChecks`, không chạy chúng: tester phải chạy và ghi kết quả trước push.
`--skip-checks` hoặc chữ VERIFY PASS riêng lẻ không thay bằng chứng đủ checks.
Phân biệt lỗi local/branch/file với AC chỉ xác nhận được ở CI sau khi mở PR: giữ AC CI chờ và ghi rõ trong PR,
không tick giả để helper xanh; mọi lỗi local bắt buộc vẫn chặn push.
Thiếu kiểm tra local bắt buộc → BLOCKED, không mở PR như đã đủ điều kiện hoặc dùng CI debug thay local.

## 4. Tạo PR

Local bắt buộc xanh → Codex chính kiểm phạm vi/file/secret, commit/push branch, không force push.
Commit theo Conventional Commits có `[ID]`; không commit runDir/HANDOFF/env hoặc thay đổi người dùng.
Dùng `run.mjs pr-body <ID>` làm nháp, sửa file body sinh ra theo effective roles: plan/implement/test/review
do Codex subagent, không để reviewer Claude, “Claude chạy lại” hoặc footer sai. Giữ evidence/checklist và cảnh báo
reviewer cùng loại model nhưng phiên độc lập. Không sửa helper/routing chỉ để đổi attribution của phiên.

Kiểm PR mở theo head/base: có → cập nhật; chưa có → GitHub connector, rồi `gh pr create --body-file`.
Lưu `pr.json`, gắn `agent:codex`. Không tự gắn `regression` hoặc tạo commit rỗng khi đến hạn.
Pixel đổi → ghi `Visual intended: …` đúng quy ước. Không bắt người dùng tự tạo PR.
`--no-pr` → dừng PARTIAL sau test/commit, ghi rõ chưa có PR/review độc lập/CI nếu chưa chạy.

## 5. Reviewer mới và vòng sửa đến mergeable

Sau PR, spawn reviewer mới theo quy tắc context ở trên, quyền chỉ đọc. Mở `solar-pr-review`,
`S.skills.review`, `ponytail-review`, checklist phù hợp. Giao base/head SHA cố định, AC/plan và đường dẫn evidence.
Vòng 1 soát toàn diff + code liên quan: P0/P1/P2, AC/case chưa cover, test thật, quy tắc repo.
Codex chính lưu `review-rN.md`, SHA, reviewer agent ID, cập nhật PR body; không tự đăng comment review.

CHANGES_REQUESTED hoặc CI/conflict chặn merge → lặp:
1. Implementer sửa, dùng `receiving-code-review` thẩm định. Finding sai → rebuttal có bằng chứng, reviewer xác nhận;
   coordinator không tự bác blocker. Finding đúng → bất biến, test FAIL trước, sửa cùng loại.
2. Tester chạy lại test tái hiện + package/checks bị ảnh hưởng và verify; Codex chính kiểm output, commit/push.
3. Reviewer độc lập review SHA cuối (có thể followup reviewer cũ, không dùng worker vừa sửa/test).
   Theo vòng sau của `solar-pr-review`: mục cũ, diff vòng sửa, hồi quy; rebase/đổi scope lớn → review toàn PR lại.
4. Ghi `CODE_COMPLETE` khi local đạt. Theo dõi từng job, ghi URL, SHA, thời lượng và bước lỗi.
   Timeout/shutdown có bằng chứng → báo ngay, retry riêng job hạ tầng tối đa một lần trên cùng SHA.
   Nếu lặp lại, ghi `CI_BLOCKED` và HANDOFF, không tự chạy lại. Không coi cancelled là pass.
   Tái hiện lỗi assertion trên base nếu nghi có sẵn. Tách việc ngoài scope, giữ blocker tới khi xử lý.
   Kiểm CI bắt buộc tại head SHA cuối, conflict và yêu cầu merge của repo. CI đỏ → tìm nguyên nhân,
   sửa và kiểm local trước push; flaky chỉ kết luận khi có bằng chứng theo quy ước repo.
   Commit chỉ Markdown được tái dùng CI theo `reuse-run.mjs` thì lưu bằng chứng run nguồn và việc tái dùng hợp lệ,
   không yêu cầu chạy lại chỉ để đổi SHA; không tự suy rằng mọi kết quả cũ đều còn dùng được.
5. Lặp đến APPROVE trên HEAD cuối, không P0/P1/case bắt buộc thiếu, local đủ, CI bắt buộc xanh,
   không conflict hoặc yêu cầu merge còn chặn. P2 không chặn vẫn báo rõ.

Không dừng chỉ vì xong một lượt review. Giữ chặn an toàn: quá 5 vòng sửa, cùng finding không tiến triển
2 vòng, cần quyết định scope/quyền không có → HANDOFF/BLOCKED với bằng chứng và hỏi đúng điểm cần quyết định.
Không hạ mức finding/tắt test/bỏ check để approve. Không bật auto-merge hay bypass bảo vệ branch.

## Kết thúc và resume

Cập nhật state/report sau mỗi bước: stage, agent IDs, artifact, tested/reviewed SHA, PR/CI run IDs, blockers.
Chỉ tái dùng evidence khi kiểm được còn áp dụng cho code hiện tại. Report chỉ ghi skill thật sự mở và lệnh/log thật;
log worker không có định dạng CLI cũ thì ghi agent ID/evidence thực tế, không bịa log để qua `run.mjs skills`.
PARTIAL/BLOCKED → `HANDOFF.md` nêu bước tiếp theo/điều kiện tiếp tục, không mặc định chờ Claude.
Đủ điều kiện → ghi `MERGE_READY`, Codex chính tự merge theo `AGENTS.md` §6, báo link PR, vai/worker, số vòng sửa, evidence local/CI, P2 còn lại và “PR đã merge (<SHA>)”.
Chỉ ghi `story.mjs done`, heading hoàn thành và evidence hoàn thành/CI trong commit `docs(roadmap): <ID> done`
sau merge theo `AGENTS.md`. Test evidence và tick AC có bằng chứng local vẫn ghi trước PR; không đánh dấu story xong trước merge.
Sau khi push lịch sử có mốc mới, ghi URL Full regression và SHA vào bàn giao phát hành. Theo dõi riêng với PR đã merge.
