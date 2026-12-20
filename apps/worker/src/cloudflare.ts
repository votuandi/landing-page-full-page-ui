import { checkRoute } from "./domainMonitor.ts";
import { Resolver } from "node:dns/promises";
import { forPlatform, type PlatformDb } from "@solar/db";
import { every } from "./loop.ts";

type Config = {
  DOMAIN_PROVIDER: "caddy" | "cloudflare";
  PLATFORM_DOMAIN?: string;
  CLOUDFLARE_ZONE_ID?: string;
  CLOUDFLARE_API_TOKEN?: string;
  CLOUDFLARE_APEX_HOSTS?: string;
  CLOUDFLARE_APEX_IPS?: string;
  CLOUDFLARE_METADATA?: string;
};
type Row = { postPending: boolean; beginPost(): Promise<void>; rejectPost(): Promise<void>; id: string; hostname: string; verificationToken: string; status: string; cfHostnameId: string | null };
const resolver = new Resolver({ timeout: 1500, tries: 1 });
const invalid = () => new Error("Cloudflare chưa xác nhận tên miền");

export async function reconcile(env: Config, row: Row, request = fetch, txt = (host: string) => resolver.resolveTxt(host), recovered = false) {
  if (env.DOMAIN_PROVIDER !== "cloudflare") return;
  const { hostname, cfHostnameId } = row;
  const removing = row.status === "removed";
  if (!cfHostnameId && !removing) {
    // A previously managed hostname deleted at Cloudflare requires explicit removal/re-add.
    if (row.status === "error") return;
    if (!hostname.startsWith("www.") && !env.CLOUDFLARE_APEX_HOSTS?.split(",").some(name => name.trim() === hostname)) return;
    const records = await txt("_solar-verify." + hostname.replace(/^www\./, "")).catch(() => []);
    if (!records.some(record => record.join("") === row.verificationToken)) return;
  }
  const url = "https://api.cloudflare.com/client/v4/zones/" + env.CLOUDFLARE_ZONE_ID + "/custom_hostnames";
  async function api(method: string, path: string, body?: object) {
    try {
      const response = await request(url + path, { method, redirect: "error", signal: AbortSignal.timeout(4000),
        headers: { Authorization: "Bearer " + env.CLOUDFLARE_API_TOKEN, "Content-Type": "application/json" },
        body: JSON.stringify(body) });
      if (method === "POST" && [400, 401, 403, 429].includes(response.status)) await row.rejectPost();
      if (!response.ok) throw invalid();
      const data = await response.json();
      if (data?.success !== true || !data.result) throw invalid();
      return data.result;
    } catch { throw invalid(); }
  }

  const matches = await api("GET", "?hostname=" + encodeURIComponent(hostname));
  if (!Array.isArray(matches) || matches.length > 1) throw invalid();
  let remote = matches[0];
  if (matches.length) {
    if (remote?.hostname !== hostname || !validId(remote.id)) throw invalid();
    if (cfHostnameId && remote.id !== cfHostnameId && !removing) return { status: "error" as const, cfHostnameId: null };
    if (cfHostnameId ? remote.id !== cfHostnameId : remote.custom_metadata?.solar_domain !== row.id) throw invalid();
  }
  // An empty listing cannot disprove a timed-out POST. Never repeat it or
  // release the tombstone until we can reconcile an owned hostname.
  if (!remote && row.postPending) return;
  if (removing) {
    if (remote) {
      const deleted = await api("DELETE", "/" + remote.id);
      if (deleted.id !== remote.id) throw invalid();
    }
    return { status: "removed" as const, cfHostnameId: null };
  }
  if (!remote) {
    if (cfHostnameId) return { status: "error" as const, cfHostnameId: null };
    await row.beginPost();
    remote = await api("POST", "", { hostname, ssl: { method: "http", type: "dv" },
      custom_metadata: env.CLOUDFLARE_METADATA === "true" ? { solar_domain: row.id } : undefined });
  }
  if (!validId(remote.id) || remote.hostname !== hostname) throw invalid();
  // The public proxy also serves verified domains, so wait in pending for both signals.
  const active = remote.status === "active" && remote.ssl?.status === "active";
  if (row.status === "error" && (!active || !recovered)) return { status: "error" as const, cfHostnameId };
  return { status: active ? "active" as const : "pending" as const, cfHostnameId: remote.id as string };
}

function validId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9-]+$/i.test(value);
}

export function startCloudflare(db: PlatformDb, env: Config) {
  if (env.DOMAIN_PROVIDER !== "cloudflare") return;
  const cf = forPlatform(db).cloudflare;
  let cursor: string | undefined;
  return every(60_000, async () => {
    const rows = await cf.page(env.PLATFORM_DOMAIN!, cursor);
    for (const row of rows) {
      try {
        const recovered = row.status === "error" && row.cfHostnameId !== null &&
          Boolean(await checkRoute(row.hostname, { platform: env.PLATFORM_DOMAIN!, provider: "cloudflare", apexIps: env.CLOUDFLARE_APEX_IPS }));
        await cf.sync(row, current => reconcile(env, current, fetch, undefined, recovered));
      }
      catch { console.warn("[worker] Không đồng bộ được Cloudflare", row.id); }
    }
    cursor = rows.length === 100 ? rows.at(-1)?.id : undefined;
  });
}
