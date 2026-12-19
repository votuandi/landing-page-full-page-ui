import { listSiteDomains } from "@solar/db";
import { change, refreshAction } from "./actions";
import { config } from "./config";
import { DomainNotice, SiteDomains } from "@solar/cms-ui";
import { requireSession } from "@/lib/session";
import { getRuntime } from "@/lib/runtime";
import { Shell } from "../shell";

export default async function Domains({ searchParams }: { searchParams: Promise<{ site?: string; ok?: string; error?: string }> }) {
  const { session } = await requireSession();
  const actorId = session.accountId!;
  const { repo, db } = getRuntime();
  const [actor, sites, query] = await Promise.all([
    repo.platformAdmin.findUniqueOrThrow({ where: { id: actorId }, select: { email: true } }),
    repo.domains.sites(actorId), searchParams,
  ]);
  const selected = sites.find(site => site.siteId === query.site);
  const model = selected && await listSiteDomains(db, { ...config(), actorId, tenantId: selected.tenantId, siteId: selected.siteId });

  return <Shell domains email={actor.email}>
    <h1>Tên miền</h1>
    <form action="/ten-mien" className="panel mb-6 flex flex-col gap-3 sm:flex-row sm:items-end">
      <label className="field min-w-0 flex-1">Chọn site
        <select name="site" required defaultValue={selected?.siteId ?? ""}
          className="mt-2 block min-h-11 w-full rounded-button border border-line/30 bg-bg-elevated px-3 font-normal text-fg">
          <option value="">Chọn site cần quản lý</option>
          {sites.map(site => <option key={site.siteId} value={site.siteId}>{site.name} ({site.slug})</option>)}
        </select>
      </label>
      <button className="action">Xem tên miền</button>
    </form>
    {model && selected && <>
      <DomainNotice ok={query.ok} error={query.error} />
      <SiteDomains {...model} {...config()} vpsIp={process.env.VPS_IP} canManage={model.enabled} consoleMode action={change.bind(null, selected.siteId)} refreshAction={refreshAction} />
    </>}
  </Shell>;
}
