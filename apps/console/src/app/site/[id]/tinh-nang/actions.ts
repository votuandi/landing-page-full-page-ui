"use server";

import { denyPermissions } from "@solar/auth";
import { PlatformError } from "@solar/db";
import { auditReason, deniedInput, featureChange, limitChange } from "@/lib/featureForm";
import { finish } from "@/lib/finish";
import { getRuntime } from "@/lib/runtime";
import { requireSession } from "@/lib/session";

async function save(actorId: string, tenantId: string, form: FormData, kind: "feature" | "limit" | "permission") {
  const { repo } = getRuntime();
  await finish("/site/" + encodeURIComponent(tenantId) + "/tinh-nang", kind, async () => {
    const site = await repo.sites.get({ actorId, tenantId });
    if (!site) throw new PlatformError("missing");
    const version = form.get("version");
    if (version !== String(site.updatedAt.getTime())) throw new PlatformError("stale");
    const target = { actorId, tenantId, expectedUpdatedAt: site.updatedAt };
    if (kind === "permission") {
      const denied = deniedInput(form), reason = auditReason(form);
      if (!denied) throw new PlatformError("permission");
      if (reason === null) throw new PlatformError("reason");
      const permissionPolicy = denyPermissions(site.permissionPolicy, denied);
      await repo.tenants.changePlan({ ...target, changes: { permissionPolicy }, reason: reason || undefined });
      return;
    }
    const change = kind === "feature" ? featureChange(form, site.featureOverrides, new Date()) : limitChange(form, site.limitOverrides, new Date());
    if (!change) throw new PlatformError("override");
    const { reason, ...changes } = change;
    await repo.tenants.changePlan({ ...target, changes, reason });
  });
}

export async function saveFeature(tenantId: string, form: FormData) {
  const { session } = await requireSession();
  await save(session.accountId!, tenantId, form, "feature");
}

export async function saveLimit(tenantId: string, form: FormData) {
  const { session } = await requireSession();
  await save(session.accountId!, tenantId, form, "limit");
}

export async function savePermissions(tenantId: string, form: FormData) {
  const { session } = await requireSession();
  await save(session.accountId!, tenantId, form, "permission");
}
