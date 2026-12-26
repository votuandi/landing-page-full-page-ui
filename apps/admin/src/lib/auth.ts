import { cache } from "react";
import { cookies, headers } from "next/headers";
import { forbidden, notFound, redirect } from "next/navigation";
import { UnauthenticatedError, MustChangePasswordError } from "@solar/auth";
import { forTenant, loadRuntimeSettings } from "@solar/db";
import { MAINTENANCE_MESSAGE } from "@solar/platform";
import type { Feature } from "@solar/plans";
import { assertPageFeature, getSiteEntitlements } from "./entitlements.ts";
import { getRuntime } from "./runtime.ts";
import { authorize, type Access } from "./gate.ts";
import { requestHost } from "./hostContext.ts";
import type { ActionContext } from "./action.ts";

export const getTenant = cache(async () => {
  // Resolve Host again at the trust boundary; never trust a caller-supplied x-tenant-id.
  const runtime = getRuntime();
  const tenant = await runtime.resolveHost(requestHost(await headers(), runtime.platform, runtime.secret));
  if (!tenant || !["active", "trial"].includes(tenant.tenantStatus)) throw new UnauthenticatedError();
  return tenant;
});
export const getAdminSession = cache(async () => {
  const tenant = await getTenant(), { realm } = getRuntime();
  return realm.getSession((await cookies()).get(realm.cookieOptions().name)?.value, { tenantOfHost: tenant.tenantId });
});
/** Text to show while the CMS is read-only. Read on every request, so switching maintenance on or off applies at once. */
export const getMaintenance = cache(async () => {
  const { maintenance } = await loadRuntimeSettings(getRuntime().db);
  return maintenance.enabled ? maintenance.message ?? MAINTENANCE_MESSAGE : undefined;
});
export async function requirePermission(permission: Access) {
  return authorize(await getAdminSession(), (await getTenant()).tenantId, permission);
}
export async function requirePagePermission(permission: Access) {
  try { return await requirePermission(permission); }
  catch (error) {
    if (error instanceof MustChangePasswordError) redirect("/doi-mat-khau");
    if (error instanceof UnauthenticatedError) redirect("/dang-nhap");
    if (error instanceof Error && "status" in error && error.status === 403) forbidden();
    notFound();
  }
}
export async function requirePageFeature(feature: Feature) {
  assertPageFeature(await getSiteEntitlements(), feature);
}
export const getAdminAccountName = cache(async () => {
  const session = await requirePermission("session");
  if (!session.accountId || session.kind === "ghost") return null;
  const user = await forTenant(getRuntime().db, (await getTenant()).tenantId).siteUser.first({
    where: { id: session.accountId }, select: { name: true },
  });
  return user?.name ?? null;
});
export async function setSessionCookie(cookie: ReturnType<ReturnType<typeof getRuntime>["realm"]["cookieOptions"]> & { value: string }) {
  (await cookies()).set(cookie.name, cookie.value, cookie);
}
export async function requestInfo() {
  const h = await headers();
  // Caddy must overwrite these headers; never expose the app port directly in production.
  return { ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown", userAgent: (h.get("user-agent") ?? "").slice(0, 512) };
}
export async function origin(context: ActionContext) {
  const h = (await headers()).get("host")!;
  const port = h.includes(":") ? `:${h.split(":")[1]}` : "";
  return `${process.env.NODE_ENV === "production" ? "https" : "http"}://${context.slug}.admin.${getRuntime().platform}${port}`;
}
