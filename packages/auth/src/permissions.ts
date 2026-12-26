import { z } from "zod";

export const PERMISSIONS = [
  "dashboard.view", "pages.view", "pages.edit", "pages.publish", "pages.structure", "content.edit",
  "media.view", "media.manage", "leads.view", "leads.manage", "theme.manage", "domains.view", "domains.manage", "email.manage",
  "billing.view", "users.view", "users.manage", "settings.manage", "audit.view", "clients.view", "clients.manage",
  "bookings.view", "bookings.manage", "account.password", "account.totp", "users.resetPassword",
  "users.transferOwner", "users.delete", "site.backup", "storefront.account", "storefront.cart", "storefront.booking",
] as const;
export type Permission = (typeof PERMISSIONS)[number];
export type Role = "owner" | "admin" | "editor" | "staff" | "viewer" | "client";
export type Audience = "admin" | "storefront";
export type SessionKind = "user" | "ghost";
export const PERMISSION_GROUPS = {
  "account.security": ["account.password", "account.totp", "users.resetPassword", "users.transferOwner", "users.delete"],
} as const satisfies Record<string, readonly Permission[]>;
export const PERMISSION_LABELS: Record<Permission, string> = {
  "dashboard.view": "Xem tổng quan", "pages.view": "Xem trang", "pages.edit": "Sửa trang", "pages.publish": "Xuất bản trang",
  "pages.structure": "Sắp xếp cấu trúc trang", "content.edit": "Sửa nội dung", "media.view": "Xem thư viện", "media.manage": "Quản lý thư viện",
  "leads.view": "Xem yêu cầu tư vấn", "leads.manage": "Quản lý yêu cầu tư vấn", "theme.manage": "Quản lý giao diện", "domains.view": "Xem tên miền", "domains.manage": "Quản lý tên miền",
  "email.manage": "Quản lý email", "billing.view": "Xem thanh toán", "users.view": "Xem nhân viên", "users.manage": "Quản lý nhân viên",
  "settings.manage": "Quản lý cài đặt", "audit.view": "Xem nhật ký", "clients.view": "Xem khách hàng", "clients.manage": "Quản lý khách hàng",
  "bookings.view": "Xem lịch hẹn", "bookings.manage": "Quản lý lịch hẹn", "account.password": "Đổi mật khẩu", "account.totp": "Quản lý xác thực hai bước",
  "users.resetPassword": "Đặt lại mật khẩu nhân viên", "users.transferOwner": "Chuyển chủ sở hữu", "users.delete": "Xóa nhân viên",
  "storefront.account": "Tài khoản khách hàng", "storefront.cart": "Giỏ hàng", "storefront.booking": "Đặt lịch hẹn",
  "site.backup": "Sao lưu website",
};
export const PERMISSION_AREAS: readonly { label: string; permissions: readonly Permission[] }[] = [
  { label: "Tổng quan", permissions: ["dashboard.view"] },
  { label: "Trang & nội dung", permissions: ["pages.view", "pages.edit", "pages.publish", "pages.structure", "content.edit"] },
  { label: "Media", permissions: ["media.view", "media.manage"] },
  { label: "Lead", permissions: ["leads.view", "leads.manage"] },
  { label: "Giao diện", permissions: ["theme.manage"] },
  { label: "Tên miền & email", permissions: ["domains.view", "domains.manage", "email.manage"] },
  { label: "Khách hàng & lịch hẹn", permissions: ["clients.view", "clients.manage", "bookings.view", "bookings.manage"] },
  { label: "Nhân viên", permissions: ["users.view", "users.manage"] },
  { label: "Gói, cài đặt & nhật ký", permissions: ["billing.view", "settings.manage", "audit.view", "site.backup"] },
  { label: "Bảo mật tài khoản", permissions: PERMISSION_GROUPS["account.security"] },
  { label: "Khách hàng trên trang công khai", permissions: ["storefront.account", "storefront.cart", "storefront.booking"] },
];
const storefront = PERMISSIONS.filter(p => p.startsWith("storefront."));
const owner = PERMISSIONS.filter(p => !p.startsWith("storefront."));
export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  owner,
  admin: owner.filter(p => p !== "users.transferOwner" && p !== "site.backup"),
  editor: ["dashboard.view", "pages.view", "pages.edit", "pages.publish", "pages.structure", "content.edit", "media.view", "media.manage", "account.password", "account.totp"],
  staff: ["dashboard.view", "leads.view", "leads.manage", "clients.view", "bookings.view", "bookings.manage", "media.view", "account.password", "account.totp"],
  viewer: ["dashboard.view", "pages.view", "media.view", "account.password", "account.totp"],
  client: [],
};
function denyList(policy: unknown): string[] {
  if (!policy || typeof policy !== "object" || !("deny" in policy) || !Array.isArray(policy.deny)) return [];
  return policy.deny.filter((name): name is string => typeof name === "string");
}

export const isPermission = (name: string): name is Permission => (PERMISSIONS as readonly string[]).includes(name);

export function deniedPermissions(policy: unknown): ReadonlySet<Permission> {
  const denied = new Set<Permission>();
  for (const name of denyList(policy)) {
    if (name === "account.security") PERMISSION_GROUPS[name].forEach(p => denied.add(p));
    else if (isPermission(name)) denied.add(name);
  }
  return denied;
}

const policySchema = z.record(z.string(), z.json());
export function denyPermissions(policy: unknown, denied: Iterable<Permission>) {
  const { deny: _, ...rest } = policySchema.safeParse(policy).data ?? {};
  const unknown = denyList(policy).filter(name => name !== "account.security" && !isPermission(name));
  const selected = new Set(denied);
  const deny = [...unknown, ...PERMISSIONS.filter(p => selected.has(p))];
  return deny.length ? { ...rest, deny } : rest;
}

export function effectivePermissions({ role, kind = "user", audience, policy }: { role: Role; kind?: SessionKind; audience: Audience; policy?: unknown }): ReadonlySet<Permission> {
  const permissions = new Set(audience === "storefront" ? kind === "ghost" ? [] : storefront
    : role === "client" ? [] : kind === "ghost" ? owner : ROLE_PERMISSIONS[role]);
  if (kind === "ghost") for (const p of PERMISSION_GROUPS["account.security"]) permissions.delete(p);
  for (const permission of deniedPermissions(policy)) permissions.delete(permission);
  return permissions;
}
export function hasPermission(permissions: ReadonlySet<Permission>, permission: Permission): boolean { return permissions.has(permission); }
export class ForbiddenError extends Error {
  readonly status = 403;
  constructor() { super("Bạn không có quyền thực hiện thao tác này"); }
}
