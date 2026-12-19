"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { changeSiteDomain, SiteDomainError } from "@solar/db";
import { requireSession } from "@/lib/session";
import { getRuntime } from "@/lib/runtime";
import { config } from "./config";

export async function refreshAction() {
  await requireSession();
  revalidatePath("/ten-mien");
}

export async function change(siteId: string, form: FormData) {
  const { session } = await requireSession();
  const actorId = session.accountId!;
  const { db, repo } = getRuntime();
  const selected = (await repo.domains.sites(actorId)).find(site => site.siteId === siteId);
  if (!selected) redirect("/ten-mien?error=missing");
  const url = "/ten-mien?site=" + encodeURIComponent(siteId);
  const operation = form.get("operation");
  if (operation !== "add" && operation !== "check" && operation !== "primary" && operation !== "remove") redirect(url + "&error=invalid");
  try {
    await changeSiteDomain(db, { ...config(), tenantId: selected.tenantId, siteId, actorId },
      operation === "add" ? { operation, hostname: String(form.get("hostname") ?? "") }
        : { operation, domainId: String(form.get("domainId") ?? "") });
  } catch (error) {
    if (error instanceof SiteDomainError) redirect(url + "&error=" + error.code);
    throw error;
  }
  redirect(url + "&ok=" + operation);
}
