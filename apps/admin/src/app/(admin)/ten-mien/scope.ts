import { forTenant } from "@solar/db";
import type { Session } from "@solar/auth";
import { getTenant } from "../../../lib/auth.ts";
import { getRuntime } from "../../../lib/runtime.ts";

export async function scope(session: Session) {
  const { tenantId, siteId } = await getTenant();
  const { db, platform } = getRuntime();
  const ghost = session.kind === "ghost" ? await forTenant(db, tenantId).siteSession.get(session.id) : null;
  return { tenantId, siteId, actorId: session.accountId ?? null, ghostGrantId: ghost?.ghostGrantId, platformDomain: platform,
    provider: process.env.DOMAIN_PROVIDER === "cloudflare" ? "cloudflare" as const : "caddy" as const };
}
