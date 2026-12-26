import type { TenantStatus } from "@solar/db";
import { PLAN_IDS, plans } from "@solar/plans";
import { themes } from "@solar/themes";
import Link from "next/link";
import { actorEmail } from "@/lib/actor";
import { siteStatus } from "@/lib/labels";
import { getRuntime } from "@/lib/runtime";
import { requireSession } from "@/lib/session";
import { text, type Query } from "@/lib/siteForm";
import { Notice, Pagination, Select } from "../parts";
import { Shell } from "../shell";
import { PlanLine, SiteFacts } from "./facts";

export default async function Sites({ searchParams }: { searchParams: Promise<Query> }) {
  const { session } = await requireSession();
  const actorId = session.accountId!, query = await searchParams;
  const requested = text(query.status), status = Object.hasOwn(siteStatus, requested) ? requested as TenantStatus : undefined;
  const filters = { q: text(query.q), plan: text(query.plan), status, theme: text(query.theme) };
  const [email, { rows, total, page, pages }] = await Promise.all([
    actorEmail(actorId), getRuntime().repo.sites.list({ actorId, ...filters, page: Number(query.page) }),
  ]);
  return <Shell current="Site" email={email}>
    <h1>Site</h1>
    <Notice {...query} />
    <form key={JSON.stringify(filters)} role="search" action="/site" className="mb-6 grid items-end gap-3 sm:grid-cols-3 lg:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))_auto]">
      <label className="field min-w-0 sm:col-span-3 lg:col-span-1">Tìm kiếm<input name="q" type="search" defaultValue={filters.q} placeholder="Tên, subdomain, tên miền, customer…" /></label>
      <Select id="loc-goi" label="Gói" name="plan" value={filters.plan}>
        <option value="">Tất cả</option>{PLAN_IDS.map(id => <option key={id} value={id}>{plans[id].name}</option>)}
      </Select>
      <Select id="loc-trang-thai" label="Trạng thái" name="status" value={status ?? ""}>
        <option value="">Tất cả</option>{Object.entries(siteStatus).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </Select>
      <Select id="loc-giao-dien" label="Giao diện" name="theme" value={filters.theme}>
        <option value="">Tất cả</option>{[...themes].sort((a, b) => a.meta.id.localeCompare(b.meta.id)).map(({ meta }) => <option key={meta.id} value={meta.id}>{meta.id} · {meta.name}</option>)}
      </Select>
      <button className="action justify-self-start">Lọc</button>
    </form>
    <p className="mb-3 text-sm text-fg-muted">{total} site</p>
    {!rows.length ? <p>Không có site nào khớp bộ lọc. <Link href="/site">Bỏ lọc</Link></p> : <div className="divide-y divide-line/15 border-y border-line/15">
      {rows.map(site => <article key={site.id} aria-label={site.name} className="grid gap-x-8 gap-y-3 py-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,3fr)_minmax(0,4fr)]">
        <div className="min-w-0">
          <h2 className="mb-1 break-words text-base"><Link href={"/site/" + site.id}>{site.name}</Link></h2>
          <p className="break-all text-sm" translate="no">{site.domain?.hostname ?? "Chưa có tên miền chính"}</p>
          <p className="break-words text-sm text-fg-muted">{site.customer ? site.customer.name : "Chưa gắn customer"} · {site.slug}</p>
        </div>
        <PlanLine site={site} />
        <SiteFacts site={site} />
      </article>)}
    </div>}
    <Pagination path="/site" filters={filters} page={page} pages={pages} />
  </Shell>;
}
