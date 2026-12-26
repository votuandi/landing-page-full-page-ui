import { actorEmail } from "@/lib/actor";
import { getRuntime } from "@/lib/runtime";
import { requireSession } from "@/lib/session";
import { dayRange, text, type Query } from "@/lib/siteForm";
import { AuditList, Select } from "../parts";
import { Shell } from "../shell";

export default async function AuditTrail({ searchParams }: { searchParams: Promise<Query> }) {
  const { session } = await requireSession();
  const actorId = session.accountId!, query = await searchParams, { repo } = getRuntime();
  const filters = Object.fromEntries(["site", "actor", "action", "from", "to", "reads", "cursor"].map(name => [name, text(query[name])]));
  const { site = "", actor = "", action = "", from = "", to = "", reads, cursor } = filters;
  const [email, sites, admins, log] = await Promise.all([
    actorEmail(actorId), repo.domains.sites(actorId),
    repo.platformAdmin.findMany({ select: { id: true, name: true, email: true }, orderBy: { name: "asc" } }),
    repo.audit.list({ actorId, tenantId: site, actor, action, reads: Boolean(reads), cursor, ...dayRange(from, to) }),
  ]);
  return <Shell current="Nhật ký" email={email}>
    <h1>Nhật ký</h1>
    <form key={JSON.stringify(filters)} role="search" action="/nhat-ky" className="mb-6 grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <Select id="nk-site" label="Site" name="site" value={site}>
        <option value="">Tất cả</option>{sites.map(row => <option key={row.tenantId} value={row.tenantId}>{row.name} ({row.slug})</option>)}
      </Select>
      <Select id="nk-nguoi" label="Người thực hiện" name="actor" value={actor}>
        <option value="">Tất cả</option><option value="system">Hệ thống</option><option value="site">Tài khoản của site</option>
        {admins.map(row => <option key={row.id} value={row.id}>{row.name} ({row.email})</option>)}
      </Select>
      <label className="field min-w-0">Hành động<input name="action" defaultValue={action} placeholder="domain. hoặc tenant.plan.change…" autoCapitalize="none" spellCheck={false} /></label>
      <label className="field min-w-0">Từ ngày<input type="date" name="from" defaultValue={from} /></label>
      <label className="field min-w-0">Đến ngày<input type="date" name="to" defaultValue={to} /></label>
      <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" name="reads" value="1" defaultChecked={Boolean(reads)} className="h-5 w-5 accent-primary" />Hiện cả lượt xem</label>
      <button className="action justify-self-start">Lọc</button>
    </form>
    <AuditList {...log} path="/nhat-ky" filters={filters} showSite />
  </Shell>;
}
