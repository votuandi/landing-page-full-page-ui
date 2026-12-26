import { isPermission, type Permission } from "@solar/auth";
import {
  can, featureDependencies, featureLabels, isFeature, limitLabels, planGrant, validFeatureOverrides, validLimitOverrides,
  type EntitlementContext, type EntitlementSubject, type Feature, type LimitKey,
} from "@solar/plans";
import { expiryDate, vnDay } from "./siteForm.ts";

export function auditReason(form: FormData) {
  const value = form.get("reason") ?? "";
  return typeof value === "string" && value.length <= 500 ? value.trim() : null;
}

function overrideFields(form: FormData, previous: string | undefined, now: Date) {
  const reason = auditReason(form), day = form.get("until");
  if (!reason) return null;
  if (day === null || day === "") return { reason };
  const end = expiryDate(day);
  if (!end) return null;
  const until = previous && vnDay(new Date(previous)) === day ? previous : end.toISOString();
  return Date.parse(until) > now.getTime() ? { reason, until } : null;
}

export function featureChange(form: FormData, raw: unknown, now: Date) {
  const key = form.get("key"), mode = form.get("mode");
  if (typeof key !== "string" || !isFeature(key)) return null;
  const featureOverrides = validFeatureOverrides(raw);
  if (mode === "default") {
    const reason = auditReason(form);
    if (reason === null) return null;
    delete featureOverrides[key];
    return { featureOverrides, reason: reason || undefined };
  }
  if (mode !== "on" && mode !== "off") return null;
  const fields = overrideFields(form, featureOverrides[key]?.until, now);
  if (!fields) return null;
  featureOverrides[key] = { on: mode === "on", ...fields };
  return { featureOverrides, reason: fields.reason };
}

export function limitChange(form: FormData, raw: unknown, now: Date) {
  const name = form.get("key"), value = form.get("add");
  if (typeof name !== "string" || !Object.hasOwn(limitLabels, name)) return null;
  if (typeof value !== "string" || !/^\d*$/.test(value) || Number(value) > 9999) return null;
  const key = name as LimitKey, add = Number(value), limitOverrides = validLimitOverrides(raw);
  if (!add) {
    const reason = auditReason(form);
    if (reason === null) return null;
    delete limitOverrides[key];
    return { limitOverrides, reason: reason || undefined };
  }
  const fields = overrideFields(form, limitOverrides[key]?.until, now);
  if (!fields) return null;
  limitOverrides[key] = { add, ...fields };
  return { limitOverrides, reason: fields.reason };
}

export function deniedInput(form: FormData): Permission[] | null {
  const names = form.getAll("deny");
  return names.every((name): name is Permission => typeof name === "string" && isPermission(name)) ? names : null;
}

/** Mục còn hiệu lực. Hết hạn thì form chọn sẵn mức của gói: lưu lại với ngày trống không được thành vô thời hạn. */
export function liveEntry<T extends { until?: string }>(entry: T | undefined, now: Date) {
  return entry && !(entry.until && Date.parse(entry.until) <= now.getTime()) ? entry : undefined;
}

export function effective(site: EntitlementSubject, feature: Feature, ctx: EntitlementContext & { now: Date }) {
  const { now } = ctx, on = can(site, feature, ctx);
  if (site.status === "suspended") return { on, note: "Site tạm ngưng" };
  if (ctx.disabled?.includes(feature)) return { on, note: "Tắt toàn nền tảng" };
  const live = liveEntry(validFeatureOverrides(site.featureOverrides)[feature], now);
  if (!(live ? live.on : planGrant(site, feature, now, ctx.trialDays))) return { on };
  const missing = featureDependencies[feature]?.find(dep => !can(site, dep, ctx));
  return missing ? { on, note: "Cần bật " + featureLabels[missing] } : { on };
}
