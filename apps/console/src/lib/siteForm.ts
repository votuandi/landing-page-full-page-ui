import { isFeature, isPlanId, type Feature, type PlanId } from "@solar/plans";

export type Query = Record<string, string | string[] | undefined>;
/** A single, bounded query or form value; anything else counts as missing. */
export const text = (value: unknown) => typeof value === "string" ? value.trim().slice(0, 200) : "";

export function pageHref(path: string, filters: Record<string, string | undefined>, extra: Record<string, string | number | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filters, ...extra })) if (value) query.set(key, String(value));
  return query.size ? `${path}?${query}` : path;
}

const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit" });
const moment = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" });
/** `YYYY-MM-DD` in Vietnam, the value format of a date input. */
export const vnDay = (date: Date | null) => date ? day.format(date) : "";
export const vnDate = (date: Date) => vnDay(date).split("-").reverse().join("/");
export const isPast = (date: Date | null) => date !== null && date.getTime() < Date.now();
export const vnTime = (date: Date) => moment.format(date);

function startOfDay(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(value + "T00:00:00+07:00");
  // JavaScript rolls 30 February over to March.
  return Number.isFinite(date.getTime()) && vnDay(date) === value ? date : undefined;
}
const DAY = 86_400_000;
export const dayRange = (from: unknown, to: unknown) => {
  const last = startOfDay(to);
  return { from: startOfDay(from), before: last && new Date(last.getTime() + DAY) };
};
/** A plan runs through the whole chosen day. */
export function expiryDate(value: unknown) {
  const start = startOfDay(value);
  return start && new Date(start.getTime() + DAY - 1);
}

/** Null when a value is not allowed. An untouched date is left out, so saving never shifts its time of day. */
export function planChanges(form: FormData, tenant: { planId: string; planExpiresAt: Date | null }) {
  const planId = text(form.get("planId")), expires = text(form.get("planExpiresAt")), addons = form.getAll("addons").map(text);
  const changes: { planId?: PlanId; addons: Feature[]; planExpiresAt?: Date | null } = { addons: addons.filter(isFeature) };
  if (changes.addons.length !== addons.length) return null;
  if (planId !== tenant.planId) {
    if (!isPlanId(planId)) return null;
    changes.planId = planId;
  }
  if (expires !== vnDay(tenant.planExpiresAt)) {
    const date = expires ? expiryDate(expires) : null;
    if (date === undefined) return null;
    changes.planExpiresAt = date;
  }
  return changes;
}

export const publicUrl = (hostname: string, { production = process.env.NODE_ENV === "production", port = process.env.TENANT_PUBLIC_PORT }:
  { production?: boolean; port?: string } = {}) => production ? `https://${hostname}` : `http://${hostname}${port ? ":" + port : ""}`;

const size = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });
export const bytes = (value: number) => value >= 1024 ** 3 ? `${size.format(value / 1024 ** 3)} GB` : `${size.format(value / 1024 ** 2)} MB`;
