# @solar/db

## Thử nghiệm A/B landing (E12-S08)

`saveAbTest(db, tenantId, input)` kiểm gói `abTest` và hero đang bật trước khi lưu cột `Page.abTest` độc lập với
cài đặt trang. Sửa B khi chạy giữ id/số liệu; bắt đầu lại sau khi kết thúc tạo id mới. Trang đã xuất bản enqueue
invalidate tag trang trong cùng transaction. `parseAbTest` trả null cho dữ liệu cũ/hỏng, không log nội dung.

`recordAbView(db, tenantId, siteId, testId, variant)` chỉ đếm test đang chạy trên landing đã xuất bản đúng site;
upsert SQL cộng nguyên tử. `AbTestView` có khóa ghép, RLS và FK page cùng tenant; truy cập qua các hàm A/B, không
qua CRUD repository dùng id đơn. `abTestStats` trả lượt xem/lead A/B và bỏ lead spam. `Lead.abTestId/abVariant`
nullable; caller xác minh cookie và gói trước khi ghi attribution. Backup giữ cấu hình A/B (backup cũ vẫn đọc được),
không mang theo lượt xem hoặc lead.

## Kiểm tra sẵn sàng (E10-S01)

`checkConnection(db, { fresh: true })` chạy lại truy vấn xác minh kết nối và role cô lập trên pool hiện có, dành cho
`/api/health`. Probe chỉ kiểm hạ tầng, không đọc dữ liệu tenant. Cách gọi `checkConnection(db)` giữ nguyên kiểm role
được cache cho repository. Route health giới hạn 2 giây/check và chỉ trả trạng thái, không trả chi tiết lỗi hoặc URL.

## Sao lưu & khôi phục tenant (E7-S10)

Owner/phiên hỗ trợ tải JSON tại CMS → Cài đặt → Sao lưu (`GET /api/sao-luu`). Platform có thể chạy:

```sh
pnpm --filter @solar/db tenant:export --tenant demo-t15 --out ./demo-t15.json
pnpm --filter @solar/db tenant:restore ./demo-t15.json --slug clone-t15 --plan premium
```

Script dùng `PLATFORM_DATABASE_URL` (role platform), ghi AuditLog. Restore tạo tenant mới ở trạng thái `trial`,
đổi toàn bộ ID và khóa media, kiểm cấu trúc theo gói đích, sao tệp qua storage hiện tại. Slug đã có bị từ chối.
JSON bao gồm site, page/version, section (cả draft/đã gỡ), 12 collection và danh sách media; không chứa tài khoản,
phiên, token, tên miền, lead, tích hợp/bí mật, outbox hay audit cũ. Không có tài khoản nào được tạo ở tenant mới;
platform cấp owner/tên miền sau khi khôi phục. Nút restore trong console thuộc E15-S03; hiện dùng script platform.

Bundle không nhúng tệp media. Cần cấu hình storage và giữ tệp nguồn (cả variants) khi restore; chuyển máy chủ
phải đồng bộ storage riêng (E10-S06). File thiếu hoặc ref lỗi khiến restore thất bại, rollback DB và dọn file đã sao
(best-effort khi storage lỗi). Không thay đổi tenant nguồn. Bản sao lưu chứa nội dung công ty, cần lưu ở nơi riêng tư.
Tenant đích dùng gói `--plan`; addon/feature override của nguồn không nằm trong bundle nội dung. Platform cần cấu hình
lại các quyền lợi riêng đó nếu muốn kết quả render tương đương nguồn.

## Hồ sơ và giao diện site (E7-S07 / E7-S08)

`@solar/db/site-profile` cung cấp `siteProfileSchema`, `companyProfileSchema`, `COMPANY_KEYS` và
`mergeCompanyProfile` cho web/admin. Form công ty giữ nguyên guide, team, timeline, theme và legal.policies.
`saveSiteSettings` qua entry chính nhận `(db, tenantId, siteId, patch, expectedUpdatedAt?)`; phiên bản cũ trả 409,
site khác tenant trả 404. Site và outbox tag `tenant:<id>` được ghi trong cùng transaction. Caller kiểm quyền/gói.

`profile.brand.favicon` lưu UUID media. `siteProfileMediaIds` thu cả favicon và ảnh team để enqueue publish khi lưu
settings. Form thông tin công ty giữ favicon hiện tại; chỉ form Giao diện thay đổi trường này sau khi kiểm media.
Backup/restore remap UUID favicon cùng các ID media khác.

Nhập file cấu hình TypeScript tin cậy (script thực thi file):

```sh
pnpm import:site-config apps/web/src/config/site.config.ts --tenant demo-t15 --dry-run
pnpm import:site-config apps/web/src/config/site.config.ts --tenant demo-t15
```

Lệnh ghi cần `PLATFORM_DATABASE_URL`. Dry-run chỉ in mapping và các khóa chưa map, không cần DB.
Mapper kiểm toàn bộ hồ sơ/chi nhánh trước khi ghi, upsert chi nhánh theo `branch.id` làm slug, giữ các trường ngoài form,
ghi audit `site.import-config`. Các section/collection khác và ảnh public được chuyển tiếp ở E13-S02.
CLI ghi từng bước bằng các hàm transaction hiện có; lỗi DB giữa các bước có thể để lại phần đã nhập, chạy lại là an toàn.

## Collection (E7-S06)

`@solar/db/collections` là entry dùng được ở client: `COLLECTIONS`, `collectionDefs`, `collectionFormSchema`,
`collectionInputSchema`, các schema dữ liệu web và `slugify`. Entry này không import Prisma/connection.
Schema đọc cũ giữ nguyên; schema ghi còn kiểm giới hạn hiển thị của `@solar/sections` để nội dung lưu không bị web loại bỏ.

`saveCollectionItem`, `duplicateCollectionItem`, `deleteCollectionItem`, `reorderCollection` nhận `(db, tenantId, name, …)`
qua entry chính. Caller phải kiểm `content.edit` và entitlement trước. Mọi ghi dùng tenant transaction Serializable,
thử lại tối đa ba lần khi P2034. Slug trùng trả `CollectionError` 409; tham chiếu khác tenant trả 400; ID không thuộc
tenant trả 404. Nhân bản giữ dữ liệu, tạo slug `-ban-sao[-n]`, luôn nháp ở cuối danh sách. Danh mục cha không tạo vòng lặp.

Ghi/xóa có trạng thái published trước hoặc sau, hoặc sắp xếp danh sách có published, tạo Outbox invalidate
`tenant:<id>:collection:<model>` trong cùng transaction. Ghi nháp thuần không invalidate. Hủy xuất bản đặt
`publishedAt = null`; lưu bản đang xuất bản cập nhật website ngay. Sắp xếp cần đúng tập ID của tenant, tối đa 500 bản ghi.
`collectionWrite.int.test.ts` dùng UUID tenant riêng, chỉ dọn fixture của nó; có test rollback Outbox khi cung cấp
`TEST_OWNER_DATABASE_URL`.

## Draft / Publish / Preview (E5-S07)

`saveDraft(db, tenantId, { pageId, expectedRevision, draftSections?, sections?, actor })` khóa dòng Page bằng
compare-and-swap revision, tăng revision và lưu nháp trong một transaction. `sections` gồm
`{ sectionId, type, draftData }`; dữ liệu được parse theo schema chung của type, tham chiếu vẫn kiểm cùng tenant.
Không invalidate khi lưu nháp. `actor` nhận đúng một trong `siteUserId` / `platformAdminId`; caller phải xác thực
và kiểm permission trước khi gọi. Cấu trúc được kiểm bằng `validateSiteStructure` theo quyền/gói hiện hành;
bố cục published hiện tại là baseline cho các phần gói không cho sửa.

`publishPage(db, tenantId, { pageId, expectedRevision, actor })` dùng cùng khóa revision, chép toàn bộ nháp sang
published, xóa nháp về SQL NULL, tạo PageVersion và Outbox invalidate trong cùng transaction. Xung đột ném
`RevisionConflictError.currentRevision` (null nếu không có trang trong tenant), không ghi đè. Trang home và lần
đầu xuất bản còn invalidate site tag để header/footer và danh sách trang/sitemap được làm mới.
Mọi writer của Page phải dùng các primitive này để giữ hợp đồng revision; không sửa SectionContent riêng khi xuất bản.

Lỗi từ `validateSiteStructure` khi lưu nháp/xuất bản ném `StructureError` (export từ `@solar/db`),
giữ các thông báo tiếng Việt nối bằng `"; "`; admin trả 400 theo kiểu lỗi, lỗi ngoài dự kiến vẫn trả 500 chung.

`withTenantTransaction(db, tenantId, work, { isolationLevel: "RepeatableRead" })` cho phép đọc Page và
SectionContent từ cùng snapshot; mặc định vẫn giữ isolation cũ. Web dùng snapshot cho cả published và draft,
draft bỏ qua content cache. Có thể chọn `Serializable` khi caller cần mức cô lập cao hơn.

`createPreviewToken(db, tenantId, siteId, { ttlMs? })` trả token ngẫu nhiên 32 byte, DB chỉ lưu SHA-256,
TTL mặc định/tối đa 10 phút. `consumePreviewToken(db, tenantId, token)` tiêu thụ bằng UPDATE nguyên tử,
trả `{ siteId }` hoặc null khi hết hạn, đã dùng, sai tenant hay token lỗi. PreviewToken có FK cùng tenant và FORCE RLS.
`forPlatform(db).tenants.bySlug(slug)` dùng bridge SECURITY DEFINER chỉ trả tenantId/siteId/status để chọn host;
runtime không nhận các API ghi của platform.

## Hỗ trợ xác thực (E15-S01)

`SiteUser` và `PlatformAdmin` lưu `totpBackupCodes` dạng mảng hash SHA-256, mặc định rỗng.
Hai bảng có `totpLastStep Int?` để adapter auth ghi bước TOTP gần nhất bằng compare-and-swap,
từ chối bước đã dùng hoặc cũ hơn. Migration `20261020000000_auth_totp_replay` thêm cột nullable
(tài khoản hiện có bắt đầu ghi nhận từ lần xác thực tiếp theo); không đổi RLS hay quyền DB.
Client mặc định omit `passwordHash`, `totpSecret`, `totpBackupCodes`; adapter `@solar/auth/db`
chỉ opt-in khi xác thực. Repository `update(id, data, expected?)` hỗ trợ điều kiện so sánh trước khi ghi,
luôn giữ filter id/tenant của repository; auth dùng để tiêu thụ backup code/đổi token nguyên tử.
`isGhostSessionActive(db, tenantId, sessionId)` là bridge chỉ đọc trả boolean, ràng buộc tenant transaction,
kiểm grant đã dùng/chưa thu hồi/hạn phiên và trạng thái admin/tenant. Không mở quyền đọc `GhostGrant`
hay `PlatformAdmin` cho runtime. Tạo và đổi ghost grant vẫn do luồng ghost riêng đảm nhiệm.

## Migration section (E3-S09)

`migrateSectionRow(row)` từ `@solar/db` nâng cả `data` và `draftData` trước khi parse,
giữ draft null và không ghi DB khi đọc. E5-S04/E7 dùng helper này khi tải nội dung.
Repository `sectionContent.create` điền version hiện hành khi không truyền `schemaVersion`.
Khi `sectionContent.update` nhận `data` hoặc `draftData`, payload được coi là version hiện hành;
repository chỉ nâng trường cũ cần giữ lại, ghi một version chung; payload đầy đủ có thể thay
JSON cũ bị hỏng. `type` là bất biến sau create (chặn bằng kiểu API và runtime).
Row hiện hành chỉ ghi trường gửi lên. Khi nâng version, repository ghi có điều kiện trên
version và JSON đã đọc, đọc lại rồi thử lại nếu có cập nhật đồng thời (tối đa 5 lần, sau đó báo lỗi để lưu lại).
`Prisma.DbNull` xóa draft về SQL NULL; row future-version giữ version đang lưu. Luôn truyền
JSON đầy đủ đã migrate khi sửa nội dung; giữ key lạ để không mất trường của app mới trong rolling deploy.

```sh
pnpm sections:migrate --dry-run
pnpm sections:migrate
pnpm sections:migrate --file /absolute/path/backup.json --dry-run
pnpm sections:migrate --file /absolute/path/backup.json
```

DB cần `PLATFORM_DATABASE_URL`. Script duyệt từng tenant qua builder repository nội bộ có filter/ref guard, đọc lô 100 bản ghi theo id,
nâng `SectionContent.data`/`draftData` và `PageVersion.snapshot`; chỉ ghi bản ghi thay đổi.
Dry-run in tenant, bảng, type, version và số lượng, không ghi dữ liệu. Chạy lần hai báo 0 thay đổi.
Backup là snapshot hoặc mảng snapshot theo README sections; `--file` không cần DB,
đường dẫn tương đối tính từ `packages/db` do pnpm filter. Ghi qua file tạm cùng thư mục rồi rename;
backup có lỗi giữ nguyên toàn bộ file. Lỗi báo id bản ghi hoặc index snapshot, tiếp tục xử lý,
exit 1 cuối lượt (exit 0 khi không lỗi). Dữ liệu lỗi cần sửa trước khi chạy lại.

Chạy lượt ghi DB trong cửa sổ bảo trì/deploy khi CMS đã ngừng ghi: script không khóa lạc quan
theo `revision`, nên ghi đồng thời có thể bị ghi đè. Luôn backup trước lượt ghi DB.

Prisma **7.10.0**, Postgres **16**. Client sinh bằng `prisma-client` vào `generated/` (không commit).
`prisma.config.ts` giữ cấu hình CLI; runtime dùng `@prisma/adapter-pg` và driver `pg`.
Yêu cầu Node ≥ 20.19 (CI dùng Node 22). Tham khảo [hướng dẫn Prisma 7](https://www.prisma.io/docs/guides/upgrade-prisma-orm/v7).

## Lệnh

Từ gốc workspace:

```sh
pnpm --filter @solar/db generate
pnpm --filter @solar/db typecheck
pnpm --filter @solar/db lint
pnpm --filter @solar/db test
pnpm --filter @solar/db db:erd
```

`generate`, validate schema, ERD và test không có DB chạy được khi không đặt `DATABASE_URL`.
Test tích hợp ghi/xóa dữ liệu: dùng DB test riêng đã migrate. Thiếu URL thì test tích hợp skip có lý do;
URL có nhưng không kết nối được thì test lỗi, không skip. Turbo không cache test DB.

PowerShell với Postgres 16 đã chạy:

```powershell
$env:DATABASE_URL = 'postgresql://app_runtime:<secret>@localhost:5432/solar_e5'
$env:MIGRATION_DATABASE_URL = 'postgresql://app_owner:<secret>@localhost:5432/solar_e5'
$env:PLATFORM_DATABASE_URL = 'postgresql://app_platform:<secret>@localhost:5432/solar_e5'
pnpm --filter @solar/db db:deploy
pnpm db:seed
pnpm db:seed
pnpm --filter @solar/db test
```

Linux/macOS: export các credential tương ứng trước các lệnh trên. Prisma 7 không tự nạp `.env`;
đặt biến môi trường trong shell/CI. Tạo migration mới bằng `pnpm --filter @solar/db db:migrate --name <name>`.
Khi không có DB, sinh SQL từ schema (vẫn cần kiểm `db:deploy` trên Postgres thật trước khi duyệt):

```sh
pnpm --filter @solar/db exec prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script --output prisma/migrations/<timestamp>_init/migration.sql
```

Job CI `db` tạo Postgres 16 sạch, deploy migration, seed hai lần và chạy test tích hợp.
Kiểm image standalone thuộc E10-S01.

## Client và pool

```ts
import { createDb, POOL_BUDGET } from "@solar/db";
const db = createDb({ pool: POOL_BUDGET.web });
// App giữ instance riêng và đóng bằng await db.$disconnect() khi dừng.
```

URL mặc định từ `process.env.DATABASE_URL`; có thể truyền `url` rõ ràng. `pool` bắt buộc, nguyên dương.
Ngân sách: web ≤ 10/instance, admin ≤ 5/instance, worker ≤ 5/instance.
Tổng pool của **mọi instance** phải `< max_connections − 20` để chừa kết nối vận hành.
Package không tạo singleton hay tự kết nối khi import. Runtime dependencies: `@prisma/client` cho runtime
client sinh mã, `@prisma/adapter-pg` cho adapter bắt buộc ở Prisma 7, `pg` cho kết nối/pool Postgres.

## Tenant và khóa ghép

`Tenant`, `Plan`, `Customer`, `PlatformAdmin`, `PlatformSession`, `GhostGrant`, `PlatformSetting` thuộc nền tảng
(không có cột `tenantId`; `GhostGrant` trỏ tenant bằng `targetTenantId`). Mọi bảng khác có FK `tenantId` và unique
`(tenantId, id)`. Mỗi tenant có đúng một `Site` (`@@unique([tenantId])`, D17). `Outbox`/`AuditLog` cho phép `tenantId = null` cho việc nền tảng.
FK giữa bảng tenant luôn `(tenantId, xxxId) → (tenantId, id)`; cập nhật khóa cha bị `Restrict`
để không tự lan truyền việc đổi tenant. Collection slug unique theo tenant; page slug theo tenant + site;
hostname domain và media key unique toàn cục. ID UUIDv7 sinh ở Prisma Client.

`createDb()` trả client có query extension kiểm nested writes trước khi gọi Prisma, kể cả trong transaction.
Khi connect tới category/media/page hoặc model tenant khác, dùng selector ghép cùng tenant:

```ts
await db.product.create({ data: {
  slug: "san-pham", title: { vi: "Sản phẩm" }, tenant: { connect: { id: tenantId } },
  category: { connect: { tenantId_id: { tenantId, id: categoryId } } },
} });
```

Selector chỉ `{ id }`, tenant khác hoặc thiếu tenant đang ghi sẽ ném `CrossTenantRefError`.
Guard kiểm `connect`, `connectOrCreate.where`, `set` (kể cả mảng), kế thừa tenant khi nested create/createMany,
và kiểm cả hai nhánh upsert cùng nested update. Tenant ghi rõ ở data/where/parent phải khớp nhau;
`tenant.connect.id` cũng phải khớp. Dưới `tenant.update`, tenant cha lấy từ `where.id`.
Các trường JSON không bị duyệt như relation. Quan hệ toàn cục tới User/Plan dùng selector bình thường.
Danh sách relation trong `src/tenantGuard.ts` được test đối chiếu schema khi thêm quan hệ mới.
Hàm thuần `assertNoCrossTenantConnect` export để test không cần DB; kiểu client mở rộng là `Db`.
Query extension theo [Prisma query extensions](https://www.prisma.io/docs/orm/v7/prisma-client/client-extensions/query).

`Domain.hostname` cần lưu chữ thường, đúng host, không cổng; `User.email` chữ thường; `Media.key`
phải do server tạo dạng `tenants/<tenantId>/…`. Các phép chuẩn hóa này thuộc repository/resolver/storage
ở story tiếp theo; schema này định nghĩa kiểu dữ liệu và ràng buộc FK/unique.

Ref trong JSON không được FK bảo vệ: gọi `assertRefsBelongToTenant(db, tenantId, refs)` khi ghi.
Hàm hỗ trợ client hoặc transaction client, gom đủ ID thiếu vào `CrossTenantRefError.missing`,
không truy vấn UUID sai định dạng, bỏ qua media ID ảnh tĩnh `/images/…` (không bỏ qua `//host/…`).
RLS thuộc E5-S09.

## Repository

Ứng dụng dùng `forTenant(db, tenantId)` từ `@solar/db`; nhận đủ 25 delegate có scope tenant
(`project`, `page`, `sectionContent`, `media`…), mỗi delegate có `list`, `first`, `get`,
`count`, `create`, `update`, `delete`. Tenant phải là UUID. Repository tự gắn tenant,
loại bỏ `tenantId`/`tenant` khỏi dữ liệu ghi; filter AND/OR của caller không thể bỏ scope.
`get(id)` ngoài tenant hoặc sai định dạng UUID trả `null` (UUID sai không gửi truy vấn),
`update(id, data)`/`delete(id)` ngoài tenant trả `{ count: 0 }`.

```ts
const repo = forTenant(db, tenantId);
const projects = await repo.project.list({ where: { status: "published" } });
await withTenantTransaction(db, tenantId, async (repo) => {
  await repo.project.update(projectId, { title: { vi: "Tiêu đề mới" } });
});
```

Create/update SectionContent (cả data/draftData) và sáu collection có schema dùng
`collectRefs` từ `@solar/sections`, rồi kiểm ID media/collection thuộc tenant trước khi ghi.
Ảnh tĩnh giữ quy tắc ở trên; tên collection lạ bị từ chối. Đây chỉ là kiểm tham chiếu,
không thay thế validation nội dung của CMS. Khi cần ghi nhiều bước nguyên tử, dùng `withTenantTransaction`; kiểm ref và ghi luôn cùng connection.

`createDb` ném `MissingTenantError` ở mọi môi trường nếu model tenant thiếu scope;
raw SQL cũng bị chặn. Outbox/AuditLog cần scope tường minh (`tenantId: null` cho tác vụ nền tảng).
Filter tenant chỉ nhận chuỗi không rỗng, `{ equals: chuỗi }`, `{ in: chuỗi[] }` không rỗng;
Outbox/AuditLog còn nhận `null`/`{ equals: null }`. Toán tử hoặc thuộc tính khác bị từ chối.
Tenant trong dữ liệu ghi là chuỗi (hoặc `null` ở bảng tùy chọn), hoặc `tenant.connect.id`;
không nhận object filter/field operator. Update/updateMany và hai nhánh upsert không được đổi tenant:
tenant ghi tường minh phải khớp mọi tenant trong where; upsert.create phải có tenant cùng where.
Plan chỉ đọc ở runtime; Tenant chỉ đọc trong tenant context; các bảng nền tảng cần platform credential. Client nội bộ không scope
không được export. `forPlatform(runtimeDb).domains.resolve(hostname)` là ngoại lệ bootstrap công khai,
chỉ gọi `resolve_tenant_host` SECURITY DEFINER. Runtime không có delegate bảng nền tảng.
`forPlatform(createPlatformDb({ pool: 2 }))` nhận credential `PLATFORM_DATABASE_URL` riêng (bắt buộc, không fallback).
Audit bắt buộc kèm actor/reason của API console hoãn tới E15-S02; không coi client platform là bằng chứng xác thực actor.

### Phân giải tên miền

`forPlatform(db).domains.resolve(hostname)` trả `HostRecord | null`: chỉ các trường
định tuyến, trạng thái tenant và `primaryHost` của cùng tenant + site có trạng thái
`verified|active`. Tra cứu qua function
SQL SECURITY DEFINER do `app_platform` sở hữu; không mở scope cho truy vấn nội dung. Các kiểu `HostRecord`,
`DomainStatus`, `TenantStatus` export từ `@solar/db`. Proxy kiểm trạng thái domain
và tenant trước khi phục vụ, kể cả chứng chỉ TLS vẫn còn hạn.

Console dùng `forPlatform(db).domains.sites(actorId)` để chọn site. Sau khi kiểm tra phiên và quyền,
console và CMS gọi `listSiteDomains(db, scope)` và `changeSiteDomain(db, scope, command)`. Tên miền gốc
và www được thêm trong một giao dịch, dùng chung token và tính một suất. Chỉ console được đặt bản ghi
`active` làm chính. Nút kiểm tra ghi `checkRequestedAt`. Job E9-S02 sẽ cập nhật `lastCheckedAt` và trạng thái.

Chuyển domain sang tenant khác: gỡ bản ghi cũ, tạo bản ghi `pending` với
`verificationToken` mới rồi xác minh lại (E9-S02). Invalidate toàn bộ
host bị ảnh hưởng sau commit; đổi primary phải invalidate cả alias của site.
`forPlatform(db).sites`, `.customers` và `.audit` phục vụ console. Mọi hàm nhận `actorId` và ghi AuditLog cùng transaction.
`siteUsers` quản lý tài khoản nhân viên của một site (E15-S04) trong transaction Serializable như CMS, giữ ít nhất một owner đang hoạt động.
Link mời hoặc đặt lại chỉ trả về khi tài khoản không có email nhận được thư; mật khẩu tạm truyền vào dưới dạng hash.
`sites.rename` khóa Site rồi Tenant, giữ host cũ với `Domain.redirectUntil` (90 ngày). Worker gọi `sites.purgeRedirects` mỗi giờ.
Lỗi nghiệp vụ là `PlatformError`, nhận diện bằng `platformErrorCode(error)` thay cho `instanceof`.
Trigger trên Domain giữ mốc `statusSince` qua các lần poll, chỉ đặt lại khi trạng thái đổi.
Cloudflare mất SSL trên miền chính chuyển miền đó sang error và giữ nguyên lựa chọn.
Sau hơn 24 giờ, danh sách tên miền hiển thị cảnh báo. Super admin có thể chọn lại subdomain nền tảng đang active.
Chi tiết cache và ranh giới `Host` ở [web/README](../../apps/web/README.md).

## Lead và outbox (E11-S01)

- `createLead(db, tenantId, siteId, lead, { kinds })`: một `withTenantTransaction` ghi `Lead` + một `Outbox{topic:"lead.deliver"}` cho
  mỗi `LeadIntegration` đang bật thuộc `kinds` (khóa `lead.deliver:<leadId>:<integrationId>`). Intake tính danh sách từ gói,
  override và kill switch; email/Telegram luôn có, webhook/Sheets cần `leadWebhook`. Caller nội bộ/test S01 có thể bỏ
  options để giữ hành vi mọi kênh bật. Lỗi bất kỳ → không có lead thiếu job.
- `forPlatform(platformDb).outbox` (chỉ client `app_platform`, dùng ở worker/console): `claim` (SKIP LOCKED + lease),
  `complete`, `fail` (backoff `backoffMs`, dead = `failed` sau `maxAgeMs`), `resend`, `enqueue` (bỏ qua khóa trùng).
  Chi tiết ngữ nghĩa: `apps/worker/README.md`.

## Giới hạn đã biết

- Runtime không đọc được bảng nền tảng; relation Tenant chỉ thấy tenant trong context. RLS không thay permission/auth.
- `Page.sections`/`draftSections` chỉ chứa descriptor `{ id, type, variant, enabled, anchor, layout }`,
  không chứa data/ref nên không rút ref riêng. `PageVersion.snapshot` là bản chụp nội dung đã kiểm khi ghi
  SectionContent; repository chưa kiểm ref độc lập khi ghi trực tiếp snapshot. E7 phải giữ ranh giới này
  khi thêm schema/luồng ghi CMS.
- `Site.widgets/profile/seo/themeOverrides`, `data` của faq/brand/certificate/pressItem/service/productCategory
  và `Media.variants` chưa có schema Zod, nên chưa kiểm ref JSONB. E7 CMS phải thêm schema và gọi `collectRefs`
  khi ghi; hiện chỉ SectionContent và sáu collection có `collectionSchemas` được kiểm.
- Outbox/AuditLog dùng `null` cho việc nền tảng; guard kiểm scope tường minh, không kiểm quyền gọi.
  Kiểm ref và ghi cùng transaction; dùng `withTenantTransaction` để gom nhiều thao tác nguyên tử.
  Luật lint đường dẫn literal chưa kiểm module được tính động từ biến.

## Seed demo

Seed `demo-t15` (premium) và `demo-t12` (pro), tên tenant/site có `[DỮ LIỆU MẪU]`.
Mỗi tenant có một site, domain `t15.localhost`/`t12.localhost`, trang home slug rỗng,
revision 1 và snapshot `PageVersion`. `Page.sections` chỉ giữ descriptor; dữ liệu và schemaVersion
nằm trong `SectionContent`, kể cả section disabled. Snapshot có `sections` và `contents`.
`Page.publishedAt` cùng `revision` đánh dấu bản xuất bản; Page không có cột status riêng.

Cả hai tenant dùng toàn bộ dữ liệu t15 từ `apps/web/src/data/*`: products/category/brand,
projects, posts, stories, testimonials, FAQ. Slug cố ý trùng giữa tenant; title localizable `{ vi }`,
nội dung gốc giữ trong JSON `data` (gồm chi tiết, specs, đường dẫn ảnh tĩnh). FAQ question/answer là `{ vi }`.
Việc ánh xạ JSON gốc sang DTO renderer thuộc repository. Seed không tạo Media hay User/mật khẩu.

Seed dùng upsert theo khóa tự nhiên, tìm lại site demo theo tenant + preset, chạy transaction theo tenant.
Chạy lại cập nhật dữ liệu demo, không nhân bản; đây không phải công cụ đồng bộ nội dung khách hàng.
Plans tạm có features rỗng/limits `{}`; khi plan đã tồn tại, seed giữ cấu hình features/limits (E6-S01).
Nếu hostname demo đã thuộc tenant khác, seed báo lỗi và rollback tenant đó.

Có `SEED_PASSWORD` thì seed thêm tài khoản demo (E5-S10): mỗi tenant có owner `owner@demo.vn` / `0901234567` /
`demo<id>_admin` (mật khẩu `<SEED_PASSWORD>-t15` hoặc `-t12`), và `khach@demo.vn` là `client` ở t15, `staff` ở t12;
`PlatformAdmin` `owner@demo.vn` (mật khẩu `<SEED_PASSWORD>-platform`). Thiếu biến thì bỏ qua tài khoản, vẫn seed nội dung.

ERD: [ERD.md](./ERD.md). Test ERD yêu cầu tài liệu khớp schema.

## Tài khoản (E5-S10, D17–D21)

Hai realm không có bảng/khóa nối nhau:

- `SiteUser` (bảng tenant): đăng nhập bằng `email`, `phone` hoặc `username`, mỗi trường unique **theo tenant**; tenant khác
  được trùng. CHECK trong DB: có ít nhất một định danh; email đã `lower(btrim)`; phone dạng `normalizeVnPhone` (`0…`);
  username `^[a-z0-9_]{3,70}$` và có chữ cái. Chuẩn hóa trước khi ghi (`normalizeVnPhone`, `toLowerCase`).
  `role`: `owner|admin|editor|staff|viewer|client`. `SiteSession` (`audience admin|storefront`, `kind user|ghost` — ghost chỉ
  `admin`, CHECK), `SiteToken` (lời mời, xác minh email, đặt lại mật khẩu, magic link).
- `PlatformAdmin` (email unique toàn hệ thống), `PlatformSession`, `GhostGrant`, `PlatformSetting`, `Customer`.
- `passwordHash`/`totpSecret`/`totpBackupCodes` của `SiteUser` và `PlatformAdmin` bị **omit mặc định** ở client; lấy hash phải truyền
  `omit: { passwordHash: false }`. `forTenant(id).siteUser|siteSession|siteToken` theo tenant như các bảng khác;
  `forPlatform(platformDb)` có `customer`, `platformAdmin`, `platformSession`, `ghostGrant`, `settings`.
- `settings.load()` / `settings.save({ actorId, key, value, expectedVersion })` (E15-S06): kiểm bằng schema của `@solar/platform`,
  ghi cùng transaction với `AuditLog` (trước/sau) và Outbox `platform:settings` (thêm `platform:entitlements` khi đổi kill switch hoặc
  số ngày dùng thử). Tab cũ nhận lỗi `stale`. App dùng role runtime chỉ đọc được phần cần dùng qua `loadRuntimeSettings(db)`
  (hàm SQL `platform_runtime_settings()`), không đọc được email vận hành hay link đối tác.
- `Tenant.slug` (= subdomain) có CHECK định dạng nhãn DNS 3–63 ký tự, không `--`, không thuộc danh sách dành riêng;
  danh sách giữ khớp `RESERVED_TENANT_SLUGS` của `@solar/core` (test `schema.test.ts`).
- `AuditLog` ghi `actorType` + `actorId` (không FK để nhật ký sống lâu hơn tài khoản), `ghostGrantId` khi ghost.
  `PageVersion` ghi `publishedBySiteUserId` (khóa ghép) hoặc `publishedByPlatformAdminId`.

## Đồng bộ gói E6-S01

`@solar/plans/plans.ts` là nguồn quyền sản phẩm. `syncPlans(db)` nội bộ chạy một transaction
upsert đúng basic/pro/premium với tên VI, features có thứ tự ổn định, limits bốn key và syncedAt.
Lỗi rollback cả đợt; không xóa Plan lạ, không đổi Tenant.planId/addons/status hoặc nội dung.
Plan DB là bản đồng bộ, không dùng SQL để override quyền; E6-S02 đọc định nghĩa code khi kiểm quyền.
Nhóm theme ở code, không cần Prisma migration.

```sh
pnpm --filter @solar/db plans:sync
```

Chạy CLI này trong deploy sau migrate với PLATFORM_DATABASE_URL; pool 2 và disconnect trong finally.
Seed demo gọi cùng helper trước khi tạo nội dung nên không còn quyền rỗng. **Không dùng db:seed
trên tenant khách để đồng bộ gói**: seed là công cụ dựng demo. Demo t12 vẫn pro theo scope S01;
E5-S04 xử lý sự khác biệt nhóm theme Signature. Test Postgres kiểm drift, idempotence, giữ tenant/addons,
Plan lạ, rollback thật và seed hai lần giữ danh tính nội dung/quyền khớp code.

## RLS và vận hành (E5-S09)

- `DATABASE_URL`: chỉ `app_runtime`, không sở hữu bảng, không superuser/BYPASSRLS/membership owner/platform.
  `createDb` kiểm session/current role và đặc quyền trước SQL nghiệp vụ. Truy vấn Prisma trực tiếp có filter vẫn không
  tự đặt context; ứng dụng dùng `forTenant` hoặc `withTenantTransaction` (import từ `@solar/db`).
- Mỗi operation repository tự mở transaction, `set_config('app.tenant_id', id, true)` trước query, bao gồm ref check và
  optimistic section migration. Context hết ở commit/rollback; repo nhận từ callback không dùng được sau khi kết thúc.
  `forTenant(tx, id)` không còn được hỗ trợ. Không gọi HTTP/Redis trong callback.
- 25 bảng có tenantId và `Tenant` bật ENABLE + FORCE; thiếu/rỗng context SELECT/UPDATE/DELETE không thấy dòng nào,
  INSERT bị policy chặn. Plan chỉ đọc. Tenant chỉ đọc đúng id. AuditLog runtime chỉ SELECT/INSERT của tenant;
  null tenant thuộc platform, không được runtime đọc/ghi. Platform không UPDATE/DELETE AuditLog.
- Operator Postgres 16 chạy `psql -v ON_ERROR_STOP=1 -f packages/db/scripts/provision-roles.sql` bằng superuser trên DB
  kiểm thử/local, cấp `APP_OWNER_PASSWORD`, `APP_RUNTIME_PASSWORD`, `APP_PLATFORM_PASSWORD` từ môi trường. Script có inventory
  ownership cho DB cũ, không đưa secret vào migration. Sau đó `pnpm --filter @solar/db db:deploy` dùng
  `MIGRATION_DATABASE_URL` bắt buộc. Shadow DB cũng phải provision role/schema tương ứng. Managed DB production cần E10
  xác nhận quyền tạo role, chuyển ownership/membership trước rollout. Không chạy runtime bằng owner để né RLS.
- Seed, plans-sync, sections-migrate và browser fixture là tác vụ platform. Các process web/admin chỉ nhận DATABASE_URL;
  CI browser xóa platform/migration/test-owner/seed secret khỏi môi trường server. Tổng pool worker hai credential ≤ 5.
- Bootstrap host không ghi AuditLog từng lookup; trả đúng hostname/tenantId/siteId/status/isPrimary/tenantStatus/primaryHost/statusSince (epoch ms)
  và chỉ primary cùng tenant/site. Ngoại lệ D3 đã chốt, không có `resolve_admin_tenant`; slug admin để E7-S01.
- `redeemGhostGrant(db, tenantId, rawToken)` dùng SHA-256, consume nguyên tử qua `redeem_ghost_grant`, tạo session ghost/admin
  và lưu hash session token trong cùng transaction. Token sai/hết hạn/đã dùng/thu hồi, actor disabled hoặc tenant suspended
  trả lỗi chung; lỗi tạo session rollback consume. Các DateTime Prisma là UTC; SQL so sánh hạn ở UTC dù session timezone khác.
  Đây chỉ là primitive: auth/TOTP/permission, ghost audit và kiểm revokedAt trên request tiếp theo (cache ≤ 5s) thuộc E15-S03.
- Hai function SECURITY DEFINER có owner app_platform, search_path pg_catalog/pg_temp, bảng định danh public và không EXECUTE
  cho PUBLIC. Không dùng credential platform cho bootstrap public.
- Test DB dùng runtime thật để assert; PLATFORM_DATABASE_URL setup fixture, TEST_OWNER_DATABASE_URL chỉ cleanup/benchmark
  và kiểm FORCE owner. `RLS_REQUIRED=1` làm CI db job lỗi nếu thiếu bất kỳ credential hoặc SEED_PASSWORD; unit offline được skip DB.
- `pnpm --filter @solar/db exec tsx scripts/rls-bench.ts` tạo hai schema clone riêng, 20×1000 Product/SiteUser, 100 warmup và
  1000 mẫu xen kẽ cho get/list/join/login. EXPLAIN ANALYZE BUFFERS TIMING OFF loại chi phí bấm giờ từng node; gate mỗi median
  execution tăng ≤ 10% HOẶC ≤ 0,02 ms tuyệt đối (hai ngưỡng đều inclusive), không nới theo wall time.
  `RLS_BENCH_OUTPUT` lưu JSON raw samples/plans; wall autocommit/transaction báo
  riêng cho pg round trips và production repository builder qua Prisma (baseline autocommit / RLS transaction). Script exit 1 khi bất kỳ workload vượt gate; không chạy trong test.

### Xuất bản và cache (E5-S05)

Gọi `enqueueInvalidate(repo, tags, hosts?)` trong cùng callback `withTenantTransaction` sau khi ghi nội dung.
Hàm dùng đúng repository transaction được truyền vào; không tự mở transaction hay gọi web trước khi commit.
Ví dụ: `await enqueueInvalidate(repo, [pageTag(tenantId, slug)])` (`pageTag` từ `@solar/cache`).
Khi thêm/xóa/đổi slug trang, thêm `siteTag(tenantId)` để làm mới danh sách trang; đổi slug vô hiệu cả tag cũ và mới.

### CSV sản phẩm (E7-S14)

`exportProductsCsv` xuất UTF-8 BOM/CRLF, tham chiếu danh mục và thương hiệu bằng slug của tenant.
`previewProductCsv` kiểm schema dùng chung, lỗi theo số bản ghi/cột, giới hạn 500 kB và 1000 dòng.
`importProductCsv` tính lại preview và ghi trong một transaction Serializable (timeout batch 60 giây),
giữ ID/thứ tự/ngày xuất bản khi cập nhật và enqueue một invalidation khi có thay đổi nội dung đã xuất bản.
Dòng xuất nguyên trạng được bỏ qua cả validate và write, giữ cả dữ liệu legacy và updatedAt.
CSV dùng dấu phẩy; công thức Excel được escape và khôi phục hai chiều. Không xóa sản phẩm vắng mặt trong file.

### Danh mục trang và section đã xóa (E7-S13)

E12-S07: `createLandingPage(db, tenantId, { siteId, title, slug, source })` tạo bản nháp từ trang trắng,
mẫu trang hoặc bản nháp của trang nguồn cùng site. Khóa hàng Site trước đếm home + landing theo `limits.pages`;
section ngoài gói, header/footer và content đã gỡ không được nhân bản. Trang nguồn giữ nguyên.
`savePageSettings` lưu tiêu đề và `Page.settings` cho landing có entitlement `landingPages`, áp dụng ngay,
giữ revision bố cục; trang đã xuất bản enqueue `pageTag` + `siteTag` để cập nhật metadata và sitemap.
Backup v1 thêm `settings` tùy chọn nên backup cũ vẫn nhập được.

`setPageTypes(db, tenantId, { siteId, pageTypes, expected })` kiểm quyền gói bằng `validateSiteStructure`,
đối chiếu danh mục cũ để chặn hai tab ghi đè, tạo Page thiếu dưới dạng chưa xuất bản và enqueue `siteTag` cùng transaction.
Trang tắt vẫn giữ Page/content. `siteStructureOf` loại trang tắt khỏi cấu trúc đang hoạt động, kể cả khi lưu/xuất bản trang khác.

`saveDraft`/`publishPage` đánh dấu `SectionContent.removedAt` khi ID không còn trong cả nháp và bản xuất bản;
tham chiếu lại sẽ xóa dấu này. Snapshot mới chỉ chứa content của section đang xuất bản. Worker giữ content 30 ngày,
kiểm lại Page và PageVersion mới nhất trước khi xóa; các version lịch sử vẫn giữ snapshot riêng.

### Thư viện media (E8-S05)

`mediaReferences` quét nội dung section hiện hành và bản nháp chưa bị gỡ, collection (cột FK và JSON), cùng profile
website qua repository tenant. `updateMediaMeta` lưu alt/focal mặc định; alt/focal riêng trong từng chỗ dùng vẫn được giữ.
`Media.name` chỉ dùng hiển thị/tìm kiếm, không tham gia tạo khóa storage. Backup cũ không có name/focal vẫn được nhập.

`deleteMedia` chỉ xóa media ready/failed. Media đang dùng cần xác nhận; transaction gỡ FK, xóa hàng, ghi audit và enqueue
invalidation nếu public. Caller dọn object gốc/variants sau commit; lỗi storage không phục hồi hàng đã xóa (E8-S06 dọn tiếp).
**Giới hạn đã biết:** JSON trong section/collection/profile giữ UUID cũ sau xóa có xác nhận. Những nơi này sẽ mất ảnh;
biên tập viên phải chọn ảnh thay thế. Luồng quarantine dùng cancel upload hiện hữu.

`forPlatform(db).domains.verification(platformDomain)` phục vụ worker Caddy. Kết quả kiểm
DNS/TLS chỉ được ghi nếu phiên bản, token và chủ sở hữu vẫn khớp. Gọi `release` với
`tenantId`, `siteId`, `domainId` và `actorId` của quản trị viên nền tảng để xóa cặp
apex/www sau khi đổi miền chính. Lần thêm sau tạo token mới. Audit và outbox invalidation
được ghi trong cùng giao dịch khi đổi trạng thái hoặc gỡ miền.
