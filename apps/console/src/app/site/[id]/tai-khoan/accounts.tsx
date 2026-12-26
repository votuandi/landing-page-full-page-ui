"use client";

import type { SiteAccount } from "@solar/db";
import { useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import { Submit } from "../../../submit";
import { changeAccount } from "./actions";

export type AccountResult = { message?: string; error?: string; secrets?: [label: string, value: string][];
  values?: { name: string; identifier: string; role: string } };
/** Dates are formatted on the server, so both renders print the same text. */
export type AccountRow = Pick<SiteAccount, "id" | "name" | "role" | "status" | "hasTotp"> & { version: number; login: string; lastLogin: string; password?: string };

const roles = { owner: "Chủ sở hữu", admin: "Quản trị viên", editor: "Biên tập viên", staff: "Nhân viên", viewer: "Chỉ xem", client: "Khách hàng" };
const statuses = { active: "Đang hoạt động", invited: "Chờ nhận lời mời", unverified: "Chưa xác minh", locked: "Đã khóa", disabled: "Đã vô hiệu hóa" };

function Secret({ label, value }: { label: string; value: string }) {
  const input = useRef<HTMLInputElement>(null), [copied, setCopied] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(value); setCopied(true); } catch { input.current?.select(); }
  }
  return <div className="flex items-end gap-3">
    <label className="field min-w-0 flex-1">{label}<input ref={input} readOnly value={value} translate="no" autoComplete="off" /></label>
    <button type="button" onClick={copy} className="quiet shrink-0" aria-label={`Sao chép ${label.toLowerCase()}`}>{copied ? "Đã chép" : "Sao chép"}</button>
  </div>;
}

function Result({ result }: { result: AccountResult }) {
  const box = useRef<HTMLDivElement>(null);
  // The list can be long: bring every new result, and its one-time secret, into view.
  useEffect(() => { if (result.message || result.error) box.current?.focus(); }, [result]);
  if (result.error) return <div ref={box} tabIndex={-1} role="alert" className="notice">{result.error}</div>;
  if (!result.message) return null;
  return <div ref={box} tabIndex={-1} className="mb-6 space-y-4 rounded-button bg-bg-tint p-4 text-sm">
    <p role="status" className="text-primary">{result.message}</p>
    {result.secrets?.map(([label, value]) => <Secret key={label + value} label={label} value={value} />)}
  </div>;
}

export function Accounts({ tenantId, users, full }: { tenantId: string; users: AccountRow[]; full: boolean }) {
  // tenantId is a hidden field: with a bound action, Next never finishes the response to a form sent without JavaScript.
  const [result, action] = useActionState(changeAccount, {});
  const receivers = users.filter(user => user.status === "active" && user.role !== "owner");
  const op = (user: AccountRow, name: string, children: ReactNode, className = "") => <form action={action} className={className}>
    <input type="hidden" name="tenantId" value={tenantId} /><input type="hidden" name="op" value={name} /><input type="hidden" name="userId" value={user.id} />{children}
  </form>;
  const confirm = (user: AccountRow, name: string, label: string, note: string, extra?: ReactNode) => <details className="open:basis-full">
    <summary className="quiet">{label}</summary>
    {op(user, name, <><p className="text-sm">{note}</p>{extra}<Submit className="justify-self-start">Xác nhận {label[0]!.toLowerCase() + label.slice(1)}</Submit></>, "mb-3 grid gap-3 rounded-button bg-bg-sun p-4")}
  </details>;

  return <>
    <Result result={result} />
    <section className="panel mb-10">
      <h2>Tạo tài khoản</h2>
      {full && <p className="mb-4 text-sm text-accent-ink">Site đã dùng hết số tài khoản của gói. Hãy nâng gói trước khi tạo thêm.</p>}
      <form aria-label="Tạo tài khoản" action={action} className="grid gap-4 sm:grid-cols-2">
        <input type="hidden" name="tenantId" value={tenantId} /><input type="hidden" name="op" value="invite" />
        <label className="field">Họ và tên<input name="name" required maxLength={100} autoComplete="off" defaultValue={result.values?.name} /></label>
        <label className="field">Email hoặc số điện thoại<input name="identifier" required maxLength={200} autoComplete="off" autoCapitalize="none" spellCheck={false}
          defaultValue={result.values?.identifier} aria-describedby="cach-gui" /></label>
        <label className="field">Vai trò<select name="role" key={result.values?.role} defaultValue={result.values?.role ?? "owner"}>
          <option value="owner">{roles.owner}</option><option value="admin">{roles.admin}</option>
        </select></label>
        <Submit className="self-end justify-self-start">Tạo và gửi lời mời</Submit>
        <p id="cach-gui" className="text-sm text-fg-muted sm:col-span-2">Email sẽ nhận thư mời. Với số điện thoại, bạn nhận link mời dùng một lần để gửi qua Zalo.</p>
      </form>
    </section>

    <h2>Nhân viên của site</h2>
    <div className="divide-y divide-line/15 border-y border-line/15">
      {users.map(user => <article key={user.id + user.version} aria-label={user.name} className="py-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <h3 className="min-w-0 break-words font-semibold">{user.name} <span className="font-normal text-fg-muted">· {roles[user.role]}</span></h3>
          <span className={`text-sm font-semibold ${user.status === "active" ? "text-primary" : "text-accent-ink"}`}>{statuses[user.status]}</span>
        </div>
        <p className="break-all text-sm" translate="no">{user.login}</p>
        <p className="mt-1 text-sm text-fg-muted">Đăng nhập gần nhất: {user.lastLogin} · 2FA: {user.hasTotp ? "đã bật" : "chưa bật"}</p>
        {user.password && <p className="mt-1 text-sm text-accent-ink">{user.password}</p>}
        <div className="mt-1 flex flex-wrap items-start gap-x-6">
          {user.status === "invited" && op(user, "resend", <Submit quiet>Gửi lại lời mời</Submit>)}
          {user.status === "locked" && op(user, "unlock", <Submit quiet>Mở khóa</Submit>)}
          {user.status === "active" && confirm(user, "reset", "Buộc đặt lại mật khẩu", "Mật khẩu hiện tại và mọi phiên đăng nhập hết hiệu lực ngay. Email đã xác minh sẽ nhận link, nếu không bạn nhận link để gửi riêng.")}
          {(user.status === "active" || user.status === "invited") && confirm(user, "temporary", "Tạo mật khẩu tạm", "Dùng khi bàn giao site hoặc tài khoản không có email. Mật khẩu cũ, link đã gửi và mọi phiên hết hiệu lực ngay.")}
          {user.hasTotp && confirm(user, "totp", "Gỡ 2FA", "Chỉ gỡ khi đã xác nhận đúng chủ tài khoản. Lần đăng nhập sau chỉ cần mật khẩu, và mọi phiên bị thu hồi.")}
          {user.role === "owner" && receivers.length > 0 && confirm(user, "transfer", "Chuyển quyền chủ sở hữu", `${user.name} sẽ trở thành quản trị viên. Cả hai phải đăng nhập lại.`,
            <label className="field">Chủ sở hữu mới<select name="toId">{receivers.map(row => <option key={row.id} value={row.id}>{row.name} ({row.login})</option>)}</select></label>)}
          {user.status === "active" && confirm(user, "lock", "Khóa tài khoản", "Người này bị đăng xuất ngay và không vào được CMS cho tới khi mở khóa.")}
        </div>
      </article>)}
    </div>
  </>;
}
