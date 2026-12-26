import { featureLabels, FEATURES, getPlan, isPlanId, PLAN_IDS, plans } from "@solar/plans";
import Link from "next/link";
import { notFound } from "next/navigation";
import { actorEmail } from "@/lib/actor";
import { getRuntime } from "@/lib/runtime";
import { requireSession } from "@/lib/session";
import { text, vnDay, type Query } from "@/lib/siteForm";
import { AuditList, Notice, Select } from "../../parts";
import { Shell } from "../../shell";
import { config } from "../../ten-mien/config";
import { assignCustomer, renameSite, savePlan, setStatus } from "../actions";
import { PlanLine, SiteFacts } from "../facts";
import { Submit } from "../../submit";
import { SiteHeader } from "./header";

export default async function SiteDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Query> }) {
  const { session } = await requireSession();
  const actorId = session.accountId!, { id } = await params, query = await searchParams, { repo } = getRuntime();
  const site = await repo.sites.get({ actorId, tenantId: id });
  if (!site) notFound();
  const path = "/site/" + site.id, showLog = query.tab === "nhat-ky", { platformDomain } = config();
  const [email, log, customers] = await Promise.all([
    actorEmail(actorId),
    showLog ? repo.audit.list({ actorId, tenantId: site.id, cursor: text(query.cursor) }) : null,
    showLog ? [] : repo.customers.options(actorId),
  ]);
  // Remount after every result: forms pick up saved values and confirmations close.
  const version = [site.updatedAt.getTime(), query.ok, query.loi].join();

  return <Shell current="Site" email={email}>
    <SiteHeader site={site} current={showLog ? "Nhật ký" : "Thông tin"} />
    <Notice {...query} />
    {log ? <>
      <AuditList {...log} path={path} filters={{ tab: "nhat-ky", cursor: text(query.cursor) }} />
      <Link className="quiet" href={"/nhat-ky?site=" + site.id}>Lọc trong nhật ký nền tảng</Link>
    </> : <div key={version} className="space-y-10">
      <section aria-label="Tình trạng" className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
        <PlanLine site={site} /><SiteFacts site={site} />
      </section>

      <section>
        <form aria-label="Customer của site" action={assignCustomer.bind(null, site.id)} className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-64"><Select id="customer" label="Customer" name="customerId" value={site.customer?.id ?? ""}>
            <option value="">Chưa gắn customer</option>{customers.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </Select></div>
          <Submit>Lưu customer</Submit>
        </form>
        <Link className="quiet" href={site.customer ? "/customer/" + site.customer.id : "/customer/moi"}>{site.customer ? "Xem customer" : "Thêm customer mới"}</Link>
      </section>

      <section className="panel">
        <h2>Gói dịch vụ</h2>
        <form aria-label="Gói dịch vụ" action={savePlan.bind(null, site.id)} className="grid gap-4 sm:grid-cols-2">
          <input type="hidden" name="version" value={site.updatedAt.getTime()} />
          <Select id="goi" label="Gói" name="planId" value={site.planId}>
            {!isPlanId(site.planId) && <option value={site.planId}>{site.planId}</option>}
            {PLAN_IDS.map(plan => <option key={plan} value={plan}>{plans[plan].name}</option>)}
          </Select>
          <div><label className="field">Ngày hết hạn<input type="date" name="planExpiresAt" max="9999-12-31" defaultValue={vnDay(site.planExpiresAt)} aria-describedby="han-goi" /></label>
            <p id="han-goi" className="mt-1 text-sm text-fg-muted">Dùng được hết ngày đã chọn. Bỏ trống nếu không giới hạn.</p></div>
          <details className="min-w-0 sm:col-span-2" open={site.addons.length > 0}>
            <summary className="quiet">Tính năng thêm ngoài gói ({site.addons.length})</summary>
            <fieldset className="grid min-w-0 gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
              <legend className="sr-only">Tính năng thêm ngoài gói</legend>
              {FEATURES.filter(feature => site.addons.includes(feature) || !getPlan(site.planId)?.features.has(feature)).map(feature =>
                <label key={feature} className="flex min-h-11 items-center gap-3 text-sm">
                  <input type="checkbox" name="addons" value={feature} defaultChecked={site.addons.includes(feature)} className="h-5 w-5 shrink-0 accent-primary" />{featureLabels[feature]}
                </label>)}
            </fieldset>
          </details>
          <Submit className="justify-self-start">Lưu gói</Submit>
        </form>
      </section>

      <section>
        <h2>Vận hành</h2>
        <div className="divide-y divide-line/15 border-y border-line/15">
          {site.status === "suspended" ? <form aria-label="Trạng thái site" action={setStatus.bind(null, site.id, "active")} className="flex flex-wrap items-center justify-between gap-3 py-4">
            <p className="min-w-0 flex-1 basis-64 text-sm">Site đang tạm ngưng: trang công khai trả lỗi 403 và CMS không đăng nhập được.</p>
            <Submit>Kích hoạt lại</Submit>
          </form> : <details>
            <summary className="quiet">Tạm ngưng site</summary>
            <form aria-label="Trạng thái site" action={setStatus.bind(null, site.id, "suspended")} className="mb-4 space-y-3 rounded-button bg-bg-sun p-4">
              <p className="text-sm">Khách truy cập sẽ thấy lỗi 403 và mọi tài khoản bị chặn khỏi CMS trong tối đa 60 giây. Nội dung được giữ nguyên.</p>
              <label className="field">Lý do<input name="reason" required maxLength={500} /></label>
              <Submit>Xác nhận tạm ngưng</Submit>
            </form>
          </details>}
          <details>
            <summary className="quiet">Đổi subdomain</summary>
            <form aria-label="Đổi subdomain" action={renameSite.bind(null, site.id)} className="mb-4 space-y-3 rounded-button bg-bg-sun p-4">
              <p className="text-sm">Địa chỉ hiện tại <strong className="break-all" translate="no">{site.slug}.{platformDomain}</strong> sẽ chuyển hướng về tên miền chính thêm 90 ngày.</p>
              <p className="text-sm">CMS chuyển sang địa chỉ mới trong tối đa 60 giây và người dùng phải đăng nhập lại ở đó. Tên đăng nhập giữ nguyên. Link mời và đặt lại mật khẩu đã gửi sẽ không dùng được nữa.</p>
              <label className="field">Subdomain mới<input name="slug" required minLength={3} maxLength={63} autoComplete="off" autoCapitalize="none" spellCheck={false} /></label>
              <Submit>Xác nhận đổi subdomain</Submit>
            </form>
          </details>
        </div>
      </section>
    </div>}
  </Shell>;
}
