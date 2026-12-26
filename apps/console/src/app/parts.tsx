import type { AuditRow } from "@solar/db";
import { platformErrorText } from "@solar/db";
import Link from "next/link";
import type { ReactNode } from "react";
import { pageHref, vnTime } from "@/lib/siteForm";

const done: Record<string, string> = {
  feature: "Đã lưu tính năng của site.", limit: "Đã lưu giới hạn của site.", permission: "Đã lưu quyền của site.",
  customer: "Đã lưu customer.", removed: "Đã xóa customer.", assigned: "Đã cập nhật customer của site.",
  plan: "Đã lưu gói dịch vụ.", suspended: "Đã tạm ngưng site.", active: "Đã kích hoạt lại site.", renamed: "Đã đổi subdomain.",
};
export function Notice({ ok, loi }: { ok?: string | string[]; loi?: string | string[] }) {
  const error = platformErrorText(loi);
  if (error) return <p role="alert" className="notice">{error}</p>;
  return typeof ok === "string" && Object.hasOwn(done, ok) ? <p role="status" className="done">{done[ok]}</p> : null;
}

export function Select({ id, label, name, value, children }: { id: string; label: string; name: string; value: string; children: ReactNode }) {
  return <div className="field min-w-0">
    <label htmlFor={id}>{label}</label>
    <select id={id} name={name} defaultValue={value}>{children}</select>
  </div>;
}

type Filters = Record<string, string | undefined>;
export function Pagination({ path, filters, page, pages }: { path: string; filters: Filters; page: number; pages: number }) {
  if (pages < 2) return null;
  return <nav aria-label="Phân trang" className="mt-6 flex flex-wrap items-center gap-x-6">
    {page > 1 && <Link className="quiet" href={pageHref(path, filters, { page: page - 1 })}>Trang trước</Link>}
    <span className="text-sm text-fg-muted">Trang {page}/{pages}</span>
    {page < pages && <Link className="quiet" href={pageHref(path, filters, { page: page + 1 })}>Trang sau</Link>}
  </nav>;
}

const actions: Record<string, string> = {
  "tenant.plan.change": "Đổi gói, tính năng, quyền hoặc trạng thái", "tenant.customer.change": "Đổi customer của site", "tenant.suspend.expired": "Tự tạm ngưng vì quá hạn",
  "tenant.renewal.reminded": "Nhắc gia hạn", "site.subdomain.change": "Đổi subdomain", "site.subdomain.expired": "Gỡ subdomain cũ hết hạn chuyển hướng",
  "platform.setting.update": "Sửa cấu hình nền tảng",
  "customer.create": "Tạo customer", "customer.update": "Sửa customer", "customer.delete": "Xóa customer",
  "domain.add": "Thêm tên miền", "domain.check": "Yêu cầu kiểm tra tên miền", "domain.primary": "Đổi tên miền chính", "domain.remove": "Gỡ tên miền",
  "domain.verified": "Tên miền đã xác minh", "domain.active": "Tên miền hoạt động", "domain.error": "Tên miền lỗi",
  "staff.invited": "Tạo tài khoản, gửi lời mời", "staff.invite_resent": "Gửi lại lời mời", "staff.password_reset": "Buộc đặt lại mật khẩu",
  "staff.temp_password": "Tạo mật khẩu tạm", "staff.totp_removed": "Gỡ 2FA của tài khoản site", "staff.locked": "Khóa tài khoản site", "staff.unlocked": "Mở khóa tài khoản site",
  "staff.owner_transferred": "Chuyển quyền chủ sở hữu", "siteUser.list": "Xem tài khoản của site",
  "platformAdmin.create": "Thêm super admin", "platformAdmin.lock": "Khóa super admin", "platformAdmin.resetTotp": "Đặt lại 2FA",
  "site.list": "Xem danh sách site", "site.view": "Xem chi tiết site", "customer.list": "Xem danh sách customer", "customer.view": "Xem customer", "audit.list": "Xem nhật ký",
};
export function AuditList({ rows, next, path, filters, showSite }: { rows: AuditRow[]; next?: string; path: string; filters: Filters; showSite?: boolean }) {
  if (!rows.length) return <p className="text-fg-muted">Không có hoạt động nào khớp bộ lọc.</p>;
  return <>
    <ol className="divide-y divide-line/15 border-y border-line/15">
      {rows.map(row => <li key={row.id} data-audit={row.action} className="grid gap-x-6 gap-y-1 py-4 text-sm sm:grid-cols-[9rem_minmax(0,1fr)]">
        <time dateTime={row.createdAt.toISOString()} className="tabular-nums text-fg-muted">{vnTime(row.createdAt)}</time>
        <div className="min-w-0">
          <p className="break-words"><span className="font-semibold">{actions[row.action] ?? row.action}</span>
            {showSite && row.tenant && <> · <Link href={"/site/" + row.tenant.id}>{row.tenant.name}</Link></>}</p>
          <p className="break-words text-fg-muted">{row.actor}{row.ghostGrantId && " (ghost)"} · <code>{row.action}</code>
            {!row.tenant && row.entityId && <> · <code className="break-all">{row.entityId}</code></>}</p>
          {row.data !== null && <details>
            <summary className="quiet">Chi tiết</summary>
            <pre className="whitespace-pre-wrap break-all rounded-button bg-bg-sun p-3 text-xs">{JSON.stringify(row.data, null, 2)}</pre>
          </details>}
        </div>
      </li>)}
    </ol>
    <nav aria-label="Phân trang" className="mt-4 flex flex-wrap gap-x-6">
      {filters.cursor && <Link className="quiet" href={pageHref(path, { ...filters, cursor: undefined }, {})}>Mới nhất</Link>}
      {next && <Link className="quiet" href={pageHref(path, filters, { cursor: next })}>Cũ hơn</Link>}
    </nav>
  </>;
}
