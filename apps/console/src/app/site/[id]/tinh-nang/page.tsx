import { deniedPermissions, PERMISSION_AREAS, PERMISSION_LABELS } from "@solar/auth";
import { loadRuntimeSettings, type SiteSummary } from "@solar/db";
import {
  FEATURES, featureLabels, getPlan, limit, limitLabels, planGrant, PLAN_IDS, plans,
  validFeatureOverrides, validLimitOverrides, type LimitKey,
} from "@solar/plans";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { actorEmail } from "@/lib/actor";
import { effective, liveEntry } from "@/lib/featureForm";
import { getRuntime } from "@/lib/runtime";
import { requireSession } from "@/lib/session";
import { vnDate, vnDay, type Query } from "@/lib/siteForm";
import { Notice, Select } from "../../../parts";
import { Shell } from "../../../shell";
import { Submit } from "../../../submit";
import { SiteHeader } from "../header";
import { saveFeature, saveLimit, savePermissions } from "./actions";

const grants = { plan: "Có trong gói", addon: "Tính năng thêm", trial: "Dùng thử" };
const groups = PLAN_IDS.map(id => ({
  label: plans[id].name,
  features: FEATURES.filter(key => PLAN_IDS.find(plan => plans[plan].features.has(key)) === id),
}));
const columns = { plan: "Theo gói", override: "Override", effective: "Hiệu lực", until: "Hết hạn" };

function Matrix({ title, children }: { title: string; children: ReactNode }) {
  return <div className="mt-6 divide-y divide-line/15 border-b border-line/15">
    <div className="grid items-center py-3 lg:grid-cols-6 lg:gap-4">
      <h3 className="font-semibold lg:col-span-2">{title}</h3>
      <div aria-hidden className="hidden text-sm text-fg-muted lg:col-span-4 lg:grid lg:grid-cols-4 lg:gap-4">
        {Object.values(columns).map(label => <span key={label}>{label}</span>)}
      </div>
    </div>
    {children}
  </div>;
}

type RowProps = {
  target: { feature: string } | { limit: string };
  label: string; plan: ReactNode; override: ReactNode; effective: ReactNode;
  entry?: { until?: string; reason: string }; now: Date; site: SiteSummary; children: ReactNode;
};

function Row({ target, label, plan, override, effective, entry, now, site, children }: RowProps) {
  const feature = "feature" in target;
  const key = feature ? target.feature : target.limit;
  const date = entry?.until ? new Date(entry.until) : null;
  const until = date ? (date <= now ? "Đã hết hạn " : "") + vnDate(date) : entry ? "Không thời hạn" : "—";
  const values = { plan, override, effective, until };
  return <div data-feature={feature ? key : undefined} data-limit={feature ? undefined : key} className="relative py-4 text-sm">
    <div className="grid gap-3 lg:grid-cols-6 lg:gap-4">
      <h4 className="min-h-6 pr-20 font-semibold lg:col-span-2">{label}</h4>
      <dl className="grid grid-cols-3 gap-3 lg:col-span-4 lg:grid-cols-4 lg:gap-4">
        {(Object.keys(columns) as (keyof typeof columns)[]).map(col => <div key={col} className={col === "until" && !entry ? "max-lg:hidden" : undefined}>
          <dt className="text-fg-muted lg:sr-only">{columns[col]}</dt>
          <dd data-col={col} className={col === "override" && entry ? "font-semibold text-accent-ink" : undefined}>{values[col]}</dd>
        </div>)}
      </dl>
    </div>
    <details>
      <summary className="quiet absolute right-0 top-1 lg:right-2/3 lg:mr-4">Chỉnh<span className="sr-only"> {label}</span></summary>
      <form action={(feature ? saveFeature : saveLimit).bind(null, site.id)}
        aria-label={(feature ? "Tính năng " : "Giới hạn ") + label}
        className="mt-4 grid min-w-0 gap-4 rounded-button bg-bg-tint p-4 sm:grid-cols-2">
        <input type="hidden" name="version" value={site.updatedAt.getTime()} />
        <input type="hidden" name="key" value={key} />
        {children}
        <label className="field min-w-0">Hết hạn<input type="date" name="until" max="9999-12-31" defaultValue={date && date > now ? vnDay(date) : ""} /></label>
        <label className="field min-w-0 sm:col-span-2">Lý do<input name="reason" maxLength={500} autoComplete="off" /></label>
        {entry && <p className="break-words text-sm text-fg-muted sm:col-span-2">Lý do hiện tại: {entry.reason}</p>}
        <Submit className="justify-self-start">{feature ? "Lưu tính năng" : "Lưu giới hạn"}</Submit>
      </form>
    </details>
  </div>;
}

function Permissions({ site }: { site: SiteSummary }) {
  const denied = deniedPermissions(site.permissionPolicy);
  return <section id="quyen" className="panel scroll-mt-20">
    <h2>Quyền trong CMS</h2>
    <p>Chọn quyền cần tắt cho mọi vai trò của site. Bỏ chọn để áp dụng lại quyền theo vai trò.</p>
    <form aria-label="Quyền trong CMS" action={savePermissions.bind(null, site.id)} className="mt-5 space-y-5">
      <input type="hidden" name="version" value={site.updatedAt.getTime()} />
      {PERMISSION_AREAS.map(area => <fieldset key={area.label} className="grid min-w-0 gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
        <legend className="font-semibold">{area.label}</legend>
        {area.permissions.map(permission => <label key={permission} className="flex min-h-11 items-center gap-3 text-sm">
          <input type="checkbox" name="deny" value={permission} defaultChecked={denied.has(permission)}
            className="h-5 w-5 shrink-0 accent-primary" />{PERMISSION_LABELS[permission]}
        </label>)}
        {area.permissions.includes("account.password") && <p className="notice col-span-full">
          Nếu tắt quyền Đổi mật khẩu, người dùng có mật khẩu tạm sẽ không thể đổi mật khẩu để vào CMS.
        </p>}
      </fieldset>)}
      <label className="field">Lý do (tùy chọn)<input name="reason" maxLength={500} autoComplete="off" /></label>
      <Submit>Lưu quyền</Submit>
    </form>
  </section>;
}

export default async function SiteFeatures({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Query> }) {
  const { session } = await requireSession();
  const actorId = session.accountId!, { id } = await params, { repo, db } = getRuntime();
  const site = await repo.sites.get({ actorId, tenantId: id });
  if (!site) notFound();
  const [email, settings, query] = await Promise.all([actorEmail(actorId), loadRuntimeSettings(db), searchParams]);
  const now = new Date(), plan = getPlan(site.planId);
  const features = validFeatureOverrides(site.featureOverrides), limits = validLimitOverrides(site.limitOverrides);
  return <Shell current="Site" email={email}>
    <SiteHeader site={site} current="Tính năng & quyền" />
    <Notice {...query} />
    {site.status === "suspended" && <p className="notice">Site đang tạm ngưng. Các tính năng chỉ hoạt động khi site được kích hoạt lại.</p>}
    <div key={[site.updatedAt.getTime(), query.ok, query.loi].join()} className="space-y-10">
      <section>
        <h2>Tính năng</h2>
        <p>Site đang dùng gói <strong>{plan?.name ?? site.planId}</strong>. Các tính năng được nhóm theo gói thấp nhất có hỗ trợ.</p>
        <p className="mt-2 text-sm text-fg-muted">Khi bật hoặc tắt riêng, hãy nhập lý do. Thay đổi có hiệu lực đến hết ngày đã chọn theo giờ Việt Nam. Bỏ trống ngày nếu không giới hạn.</p>
        <nav aria-label="Trong trang này" className="mt-2 flex flex-wrap gap-x-6">
          <a className="quiet" href="#gioi-han">Giới hạn</a><a className="quiet" href="#quyen">Quyền trong CMS</a>
        </nav>
        {groups.map(group => <Matrix key={group.label} title={group.label}>
          {group.features.map(key => {
            const grant = planGrant(site, key, now, settings.trialDays), entry = features[key], live = liveEntry(entry, now), { on, note } = effective(site, key, { ...settings, now });
            return <Row key={key} target={{ feature: key }} label={featureLabels[key]} site={site} entry={entry} now={now}
              plan={grant ? grants[grant] : "Không có"} override={entry ? entry.on ? "Bật" : "Tắt" : "Mặc định"}
              effective={<><span className={on ? "font-semibold text-primary" : "text-fg-muted"}>{on ? "Đang bật" : "Đang tắt"}</span>{note && <p className="text-fg-muted">{note}</p>}</>}>
              <Select id={"mode-" + key} label="Override" name="mode" value={live ? live.on ? "on" : "off" : "default"}>
                <option value="default">Mặc định theo gói</option><option value="on">Bật</option><option value="off">Tắt</option>
              </Select>
            </Row>;
          })}
        </Matrix>)}
      </section>
      <section id="gioi-han" className="scroll-mt-20">
        <h2>Giới hạn</h2>
        <p className="text-sm text-fg-muted">Nhập lý do khi cộng thêm. Để trống mức cộng hoặc nhập 0 để dùng lại giới hạn của gói.</p>
        <Matrix title="Hạn mức">
          {(Object.keys(limitLabels) as LimitKey[]).map(key => <Row key={key} target={{ limit: key }} label={limitLabels[key]}
            site={site} now={now} entry={limits[key]} plan={plan?.limits[key] ?? 0}
            override={limits[key] ? "+" + limits[key].add : "Mặc định"} effective={limit(site, key, { now })}>
            <label className="field min-w-0">Cộng thêm<input type="number" name="add" min={0} max={9999} step={1} defaultValue={liveEntry(limits[key], now)?.add} /></label>
          </Row>)}
        </Matrix>
      </section>
      <Permissions site={site} />
    </div>
  </Shell>;
}
