import { isDeepStrictEqual } from "node:util";
import { invalidationJob } from "@solar/cache";
import { ENTITLEMENTS_TAG } from "@solar/plans";
import { isSettingKey, parseSetting, readSettings, SETTING_KEYS, type PlatformSettings, type SettingKey } from "@solar/platform";
import type { Prisma } from "../generated/client.ts";
import { checkConnection, platformClient, type PlatformDb } from "./client.ts";
import { PlatformError } from "./platformError.ts";

/** `expectedVersion` is the `updatedAt` the caller's form was rendered from; null = the setting had never been saved. */
export type SettingChange = { actorId: string; key: string; value: unknown; expectedVersion: string | null };
export type SettingResult = { ok: true; changed: boolean; version: string | null } | { ok: false; errors: Record<string, string> };

/** Changes that alter what `can()` answers must also refresh every tenant page. */
function entitlementsChanged(key: SettingKey, before: unknown, after: unknown) {
  if (key === "features.disabled") return true;
  if (key !== "site.defaults") return false;
  return (before as PlatformSettings["site.defaults"]).trialDays !== (after as PlatformSettings["site.defaults"]).trialDays;
}

export function platformSettings(db: PlatformDb) {
  const client = platformClient(db);
  return {
    async load() {
      const rows = await client.platformSetting.findMany();
      const saved = new Map(rows.map(row => [row.key, row.updatedAt.toISOString()]));
      return { values: readSettings(rows),
        versions: Object.fromEntries(SETTING_KEYS.map(key => [key, saved.get(key) ?? null])) as Record<SettingKey, string | null> };
    },
    /** Callers authenticate the actor; this boundary validates, audits and queues the invalidation in one transaction. */
    async save({ actorId, key, value, expectedVersion }: SettingChange): Promise<SettingResult> {
      if (!isSettingKey(key)) throw new PlatformError("missing");
      const parsed = parseSetting(key, value);
      if (!parsed.ok) return parsed;
      await checkConnection(db);
      return client.$transaction(async tx => {
        // Rare writes; a table lock also serializes the first save, when there is no row to lock yet.
        await tx.$executeRaw`LOCK TABLE public."PlatformSetting" IN SHARE ROW EXCLUSIVE MODE`;
        const row = await tx.platformSetting.findUnique({ where: { key } });
        if ((row?.updatedAt.toISOString() ?? null) !== expectedVersion) throw new PlatformError("stale");
        const current = readSettings(row ? [row] : [])[key];
        // Compare with the stored value: saving over a broken row must repair it even when the default is unchanged.
        if (isDeepStrictEqual(row ? row.value : current, parsed.value)) return { ok: true, changed: false, version: expectedVersion };
        const after = parsed.value as Prisma.InputJsonValue;
        // Strictly newer than the previous version, even for two saves within one millisecond.
        const updatedAt = new Date(Math.max(Date.now(), (row?.updatedAt.getTime() ?? 0) + 1));
        await tx.platformSetting.upsert({ where: { key }, create: { key, value: after, updatedById: actorId, updatedAt }, update: { value: after, updatedById: actorId, updatedAt } });
        await tx.auditLog.create({ data: { actorType: "platform_admin", actorId, action: "platform.setting.update", entity: "PlatformSetting", entityId: key,
          data: { key, before: (row ? row.value : current) as Prisma.InputJsonValue, after } } });
        await tx.outbox.create({ data: invalidationJob(["platform:settings", ...(entitlementsChanged(key, current, after) ? [ENTITLEMENTS_TAG] : [])]) });
        return { ok: true, changed: true, version: updatedAt.toISOString() };
      });
    },
  };
}
