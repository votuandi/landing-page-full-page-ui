import { listSiteDomains } from "@solar/db";
import { requirePageFeature, requirePagePermission } from "../../../lib/auth.ts";
import { getRuntime } from "../../../lib/runtime.ts";
import { DomainsView } from "./DomainsView.tsx";
import { scope } from "./scope.ts";

export default async function Domains() {
  const session = await requirePagePermission("domains.view");
  await requirePageFeature("customDomain");
  const context = await scope(session);
  const model = await listSiteDomains(getRuntime().db, context);
  return <section>
    <h1 className="mb-5 text-2xl font-bold">Tên miền</h1>
    <DomainsView {...model} platformDomain={context.platformDomain} provider={context.provider} vpsIp={process.env.VPS_IP}
      canManage={model.enabled && session.permissions.has("domains.manage")} />
  </section>;
}
