import { AdminShell } from "@solar/ui";
import { logout } from "./actions";

export const upcoming = ["Customer", "Site", "Tài khoản site", "Tính năng & quyền", "Cấu hình nền tảng", "Thống kê", "Nhật ký"];

export function Shell({ email, admins = false, domains = false, children }: { email: string; admins?: boolean; domains?: boolean; children: React.ReactNode }) {
  return <AdminShell brand="Solar Console" nav={[{ items: [
    { href: "/", label: "Tổng quan", current: !admins && !domains },
    ...upcoming.map((label, index) => ({ href: "/#muc-" + index, label })),
    { href: "/ten-mien", label: "Tên miền", current: domains },
    { href: "/super-admin", label: "Super admin", current: admins },
  ] }]} account={<form action={logout}>
    <p className="break-all text-sm text-fg-muted">{email}</p>
    <button className="quiet">Đăng xuất</button>
  </form>}>{children}</AdminShell>;
}

export function AuthPanel({ title, children }: { title: string; children: React.ReactNode }) {
  return <main id="noi-dung" className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-10">
    <p className="mb-5 flex items-center gap-3 font-bold text-primary">
      <span aria-hidden className="h-3 w-3 rounded-full bg-accent ring-4 ring-primary" />Solar Console
    </p>
    <section className="panel shadow-lg"><h1>{title}</h1>{children}</section>
  </main>;
}

export function CodeField({ required = false }: { required?: boolean }) {
  return <label className="field">Mã xác thực
    <input name="code" autoComplete="one-time-code" inputMode="numeric" maxLength={6} pattern="[0-9]{6}" required={required} />
  </label>;
}
