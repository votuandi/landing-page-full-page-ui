# Chiến lược test

Giữ `node:test` theo [D15](roadmap/02-decisions.md#d15-test-logic-nghiệp-vụ-bằng-nodetest),
không thêm Vitest hay Testcontainers. CI dùng Node 22; cổng coverage cần Node ≥ 22.8.
Chạy `node scripts/agents/doctor.mjs` trước test; lệnh dài qua
`node scripts/agents/doctor.mjs run --idle 3 -- <lệnh>`, ghi log ra file.

## Các lớp test

| Lớp | Vị trí và mục đích | Lệnh |
|---|---|---|
| Unit | `packages/*/src/__tests__`, riêng plans có `__tests__` ở gốc package; logic, token, entitlement, schema section | `pnpm --filter @solar/<package> test` |
| Contract | `packages/storage/src/__tests__/contract.ts`: `runContract` dùng chung cho local và S3/MinIO; `packages/leads/src/__tests__/contract.test.ts`: email, Telegram, webhook, Google Sheets dùng chung bảng trạng thái và lỗi mạng | `pnpm --filter @solar/storage test`; `pnpm --filter @solar/leads test` |
| Integration | `packages/db/src/__tests__`, `packages/auth/src/__tests__`, `packages/cache/src/__tests__`: repository với Postgres thật, RLS và Redis | `bash scripts/local-ci.sh up`, rồi `bash scripts/local-ci.sh db` |
| E2E | `tooling/visual/*.spec.ts`: hành vi người dùng trên trình duyệt thật, môi trường tenant/preview/admin/production; smoke chuyển đổi trong `journey.spec.ts` | `bash scripts/local-ci.sh e2e <tenant\|preview\|admin\|production\|sections\|journey>` |
| Visual | `tooling/visual/visual.spec.ts`, `matrix.spec.ts`, `playwright.matrix.config.ts`: ảnh trang và ma trận theme/variant | Xem [hướng dẫn visual](tooling/visual/README.md) và bộ kiểm do `scripts/ci/checks-map.mjs` chọn |

`*.test.ts`/`*.test.tsx` là test Node TypeScript; một số package dùng `*.test.mjs` thuần ESM.
`*.int.test.ts` dành cho tích hợp, skip khi thiếu env dịch vụ; một số test repository cũ chưa có hậu tố này,
kiểm tra điều kiện skip trong file. `contract.ts` là bộ assertion dùng lại, `contract.test.ts` là entry chạy test.
Runner hiện có dùng `tsc` sang `.test-dist`, `tsx`, hoặc `scripts/test.mjs` để liệt kê file;
script coverage đọc lại `scripts.test`, riêng auth/cms-ui/db dùng glob tương đương runner.
Thêm test vào danh sách của runner khi package liệt kê file tường minh.

Postgres 16 + Redis được dựng bằng compose của `local-ci.sh up`, cùng role, migrate, seed với service CI.
Nạp env `.env.ci.local` trước khi chạy trực tiếp package. Không dùng mock DB để thay bằng chứng RLS/repository thật.
Storage cần MinIO để chạy contract S3; xem README package và cấu hình trong `local-ci.sh`.

## Cổng độ phủ dòng

| Package | Ngưỡng | Nguồn tính coverage |
|---|---|---|
| `@solar/core` | 85% | `.test-dist`, loại test/fixture theo script có sẵn |
| `@solar/tokens` | 70% | `.test-dist/**` |
| `@solar/plans` | 70% | `.test-dist/*.js` (nguồn ở gốc package) |
| `@solar/sections` | 70% | `.test-dist/sections/src/**` |
| `@solar/ui` | 70% | `.test-dist/ui/src/**` |
| `@solar/themes` | 70% | `src/**` |
| `@solar/presets` | 70% | `src/**` |
| `@solar/storage` | 70% | `src/**` |
| `@solar/leads` | 70% | `src/**` |
| `@solar/env` | 70% | `src/**` |
| `@solar/cache` | 70% | `src/**` |
| `@solar/cms-ui` | 70% | `src/**` |
| `@solar/auth` | 70% | `src/**` |
| `@solar/db` | 70% | `src/**`, đo trong job có Postgres |

Chạy `pnpm --filter @solar/<package> test:coverage` để đo riêng;
`pnpm turbo run test:coverage --filter=!@solar/db` chạy cổng trong job `verify`.
Job `db` chạy `pnpm --filter @solar/db test:coverage` với Postgres/RLS, thay lần test thường.
Helper `scripts/ci/coverage.mjs` chèn cờ Node vào mọi token `--test`, giữ nguyên bước biên dịch,
giới hạn include về nguồn của chính package, loại `**/__tests__/**` và `**/*.test.*`.
Lệnh không có `--test` hoặc tham số sai bị từ chối; dưới ngưỡng trả exit khác 0.
`node --test scripts/ci/coverage.test.mjs` kiểm helper và chặn package mới có test nhưng thiếu cổng.

**Giới hạn:** Node chỉ đo file mà test thực sự nạp, không phải tất cả file nguồn trong package.
Kiểm bảng file trong báo cáo cùng tỷ lệ; include sai có thể cho bảng rỗng 100%.
`ui` hiện chỉ nạp `mediaUrl.ts`; component React cần e2e/visual. Khi DB/Redis bị skip,
số đo auth/cache/db không đại diện cho lần chạy có dịch vụ; phải ghi rõ môi trường.
`packages/config` không có test nên chưa có cổng. `apps/*` nằm ngoài cổng package,
có unit/integration hiện hữu và e2e cho luồng ứng dụng; `tooling/eslint-plugin` nằm ngoài `packages/*`.

## Luồng e2e và khoảng trống

| Luồng | Bằng chứng hiện có | Phần tiếp theo |
|---|---|---|
| Xem trang → dự toán → gửi lead | `journey.spec.ts`: toàn bộ luồng đến hộp thư CMS trên t08/t12/t15, giỏ báo giá t13/t15 và popup tự mở t13; `conversion.spec.ts` kiểm segment/dự toán/prefill; `turnstile.spec.ts` kiểm gửi lead | CI job `journey` đo thời gian bước smoke, mục tiêu ≤ 6 phút |
| CMS sửa → revalidate | `production.spec.ts`: tenant revalidate và nội dung production; `admin.spec.ts`: chỉnh nội dung | E14-S02 bổ sung khi cần trong luồng chuyển đổi |
| Thêm tên miền | `console.spec.ts` và `admin.spec.ts` › E9-S01 kiểm cặp apex + www, yêu cầu kiểm tra, quyền owner và đổi chính khi fixture chuyển sang active. `tenant.spec.ts` kiểm chuyển hướng host phụ. | E9-S02 kiểm xác minh DNS và TLS thật |

## Chọn phạm vi và xử lý flaky

Theo [AGENTS.md §3](AGENTS.md#3-lệnh): story thường chạy unit/int package bị ảnh hưởng và e2e mới/sửa;
kiểm `pnpm audit --prod --audit-level high` trước khi chạy bộ dài. Audit lỗi thì xử lý trước Turbo.
Ngoại lệ smoke E14-S02: `e2e:journey` chạy **cả file** khi PR chạm `packages/sections`, `packages/core`,
`packages/leads`, `apps/web` (trừ lab, tài liệu và unit test), kể cả khi chỉ sửa một test journey hoặc không sửa spec.
Fixture seed và hộp thư lead CMS cũng kích hoạt bộ này theo bảng. Local `bash scripts/local-ci.sh e2e journey`
mặc định build/start cả admin + web; CI job riêng `journey` chạy `next dev`, upload `test-results/journey`.
`scripts/ci/checks-map.mjs` là bảng chọn chung cho local và CI; visual/matrix chỉ bật khi đầu vào pixel đổi
hoặc khi chạy toàn bộ. Quyền thực thi theo AGENTS.md §3 và §6. Xem mục **Test flaky đã biết** trong [README visual](tooling/visual/README.md)
để xem bằng chứng và story xử lý; không tăng retry hoặc bỏ test để che lỗi.

## Regression sau merge

1. PR dùng phạm vi từ `scripts/ci/checks-map.mjs`, kể cả khi `S.regression.due` là true.
   Nhãn `regression` chỉ dành cho yêu cầu chạy toàn bộ trên một PR cụ thể. Gắn nhãn không tự kích hoạt CI.
2. Sau merge, ghi `node scripts/agents/story.mjs done <ID> --pr <số>` cùng commit cập nhật epic trên base.
   Cứ 8 story, dòng mới trong `roadmap/story-history.json` có `regression: true`. Đây là mốc lịch, không chứng nhận pass.
   Khi push, [Full regression](.github/workflows/regression.yml) đọc các dòng mới và chạy một lần trên HEAD
   nếu có ít nhất một mốc. Các push không đến hạn chỉ kiểm lịch. Có thể chạy tay Full regression trên base.
3. Kiểm Workspace (audit, build, DB, storage và e2e), Visual (compare, sections cả quarantine)
   và Thumbnails trên cùng SHA. Lượt định kỳ so ảnh với cha của commit lịch sử. Kiểm ảnh theo diff vẫn chạy trên PR.
   Matrix không nằm trong lượt định kỳ: commit lịch sử chỉ đổi tài liệu nên hai phía giống hệt nhau. PR đổi đầu vào matrix
   đã so với base, và push sau merge dựng lại baseline với cùng kiểm tra màu, tương phản, lỗi runtime.
   Ghi URL run, SHA, kết quả và chủ xử lý vào bàn giao. Không dùng run chỉ kiểm lịch để xác nhận regression.
4. Trước phát hành, người phụ trách phải xác nhận lượt full gần nhất đến hạn đã xanh. Nếu thất bại, thiếu run
   hoặc bị hủy, giữ phát hành, tạo việc xử lý riêng và chạy lại Full regression sau sửa. Đây là bước kiểm của
   người phát hành, repo chưa có cổng tự động chặn deploy.

### Ngân sách CI: tối đa 20 phút

- Mọi job trong Workspace, Visual, Thumbnails, Images có `timeout-minutes` ≤ 20 (`scripts/ci/affected.test.mjs` kiểm).
  Job gần chạm mức này thì chia shard hoặc bỏ việc lặp; không nâng timeout, không bỏ test.
- Mỗi bộ e2e là một job riêng (`browser` trong `workspace.yml`). Thêm bộ e2e → khai báo số shard ở `BROWSER_SHARDS`
  trong `scripts/ci/checks-map.mjs`. Test trong bộ có shard phải tự tạo dữ liệu, không dựa vào test chạy trước.
- Một job đỏ do hạ tầng: `gh run rerun <run> --failed` chỉ chạy lại job đó, một lần.
- Push mới lên PR tự hủy lượt cũ. Commit chỉ đổi `roadmap/epics`, `roadmap/plans`, `roadmap/story-history.json` trên
  base không chạy lại Workspace và Images; deploy dùng SHA của commit merge ngay trước nó.
- GitHub chạy đồng thời khoảng 20 job. Tránh thêm job nhỏ khi có thể gộp, vì job dư phải xếp hàng.

### Khi CI kéo dài

- Ghi giờ bắt đầu, thời lượng từng lệnh và SHA. Sau 30 phút báo bước chặn, thời gian dự kiến và phương án.
  Theo dõi job đang chạy theo trạng thái. Phân biệt timeout, shutdown, lỗi assertion và thiếu dữ liệu.
  Chỉ kết luận thiếu RAM khi có bằng chứng. Job admin in RAM và RSS mỗi phút, không in đối số hay biến môi trường.
- Khi chạy toàn bộ hoặc trọn file spec (không lọc tên test), admin dùng 6 runner với DB và Redis riêng. Mỗi runner chạy 1 worker. Kiểm chia nhóm bằng
  `bash scripts/local-ci.sh e2e admin --fully-parallel --workers=1 --shard=1/6 --list` cho cả 6 chỉ số.
  So danh sách với `bash scripts/local-ci.sh e2e admin --list`, đảm bảo không thiếu và không trùng.
  Bỏ `--list` để chạy thật. Tách dữ liệu dùng một lần giữa các test và kiểm từng ca có thể chạy độc lập.
- Job bị ngắt do hạ tầng chỉ chạy lại một lần trên cùng SHA. Nếu vẫn lỗi, lưu run/job ID, bước cuối,
  log, số ca chưa chạy và điều kiện tiếp tục. Không retry cả workflow để tìm lượt xanh.
  Lỗi assertion cần tái hiện, so với base và kiểm sau sửa. Không đánh dấu đạt cho test bị bỏ qua.
