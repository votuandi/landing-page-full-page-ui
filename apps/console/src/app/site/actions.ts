"use server";

import { PlatformError } from "@solar/db";
import { finish } from "@/lib/finish";
import { getRuntime } from "@/lib/runtime";
import { requireSession } from "@/lib/session";
import { planChanges, text } from "@/lib/siteForm";
import { config } from "../ten-mien/config";

const detail = (id: string) => "/site/" + encodeURIComponent(id);

export async function assignCustomer(tenantId: string, form: FormData) {
  const { session } = await requireSession();
  await finish(detail(tenantId), "assigned", () => getRuntime().repo.customers.assign({
    actorId: session.accountId!, tenantId, customerId: text(form.get("customerId")) || null }));
}

export async function savePlan(tenantId: string, form: FormData) {
  const { session } = await requireSession();
  const actorId = session.accountId!, { repo } = getRuntime();
  await finish(detail(tenantId), "plan", async () => {
    const tenant = await repo.sites.get({ actorId, tenantId });
    if (!tenant) throw new PlatformError("missing");
    const changes = planChanges(form, tenant), expectedUpdatedAt = new Date(Number(form.get("version")));
    if (!changes || !Number.isFinite(expectedUpdatedAt.getTime())) throw new PlatformError("plan");
    await repo.tenants.changePlan({ actorId, tenantId, changes, expectedUpdatedAt });
  });
}

export async function setStatus(tenantId: string, status: "active" | "suspended", form: FormData) {
  const { session } = await requireSession();
  // Bound arguments still arrive from the browser.
  const next = status === "suspended" ? "suspended" : "active";
  await finish(detail(tenantId), next, async () => {
    await getRuntime().repo.sites.setStatus({ actorId: session.accountId!, tenantId, status: next, reason: String(form.get("reason") ?? "") });
  });
}

export async function renameSite(tenantId: string, form: FormData) {
  const { session } = await requireSession();
  await finish(detail(tenantId), "renamed", () => getRuntime().repo.sites.rename({
    actorId: session.accountId!, tenantId, slug: text(form.get("slug")), platformDomain: config().platformDomain }));
}
