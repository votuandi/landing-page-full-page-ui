"use client";
import { useEffect, useState } from "react";

const statuses = { pending: "Chờ xác minh", verified: "Đã xác minh", active: "Đang hoạt động", error: "Lỗi", removed: "Đã gỡ" };
type Provider = "caddy" | "cloudflare";
type Row = {
  id: string; hostname: string; isPrimary: boolean; primaryWarning?: boolean; platform: boolean; status: keyof typeof statuses;
  sslProvider: Provider; cloudflareProvisioned?: boolean; checkPending: boolean; lastCheckedAt: string | null; verificationToken: string | null;
  redirectUntil?: string | null;
};
type Props = {
  rows: Row[]; enabled: boolean; used: number; limit: number;
  platformDomain: string; provider: Provider; vpsIp?: string | undefined;
  canManage: boolean; consoleMode: boolean; action: (data: FormData) => void | Promise<void>; refreshAction: () => void | Promise<void>;
};
const success = { remove: "Đã gỡ cặp tên miền.", add: "Đã thêm tên miền.", check: "Đã gửi yêu cầu kiểm tra DNS.", primary: "Đã đổi tên miền chính." };
const errors = {
  invalid: "Tên miền không hợp lệ. Hãy nhập tên miền riêng, không kèm đường dẫn.",
  duplicate: "Tên miền này đã được sử dụng.", limit: "Bạn đã đạt giới hạn tên miền của gói.",
  disabled: "Gói hiện tại chưa hỗ trợ tên miền riêng.", inactive: "Chỉ tên miền đang hoạt động mới có thể làm tên miền chính.",
  missing: "Không tìm thấy site hoặc tên miền."
};
type Query = string | string[] | undefined;
export function DomainNotice({ ok, error }: { ok?: Query; error?: Query }) {
  if (typeof error === "string" && Object.hasOwn(errors, error)) return <p role="alert" className="text-danger">{errors[error as keyof typeof errors]}</p>;
  if (typeof ok === "string" && Object.hasOwn(success, ok)) return <p role="status" className="text-success">{success[ok as keyof typeof success]}</p>;
  return null;
}

const guides = [
  ["Mắt Bão", "https://wiki.matbao.net/kb/huong-dan-cau-hinh-dns-ten-mien-ve-hosting/", "Mở Quản lý tên miền, chọn tên miền và vào tab Bản ghi DNS."],
  ["PA Việt Nam", "https://access.pavietnam.vn/", "Đăng nhập bằng tên miền, nhập bản ghi trong Cấu hình rồi chọn Lưu cấu hình."],
  ["Nhân Hòa", "https://zonedns.vn/", "Mở tên miền trong ZoneDNS, chọn loại bản ghi và lưu từng dòng."],
  ["iNET", "https://inet.vn/", "Vào Danh sách dịch vụ, chọn tên miền và mở phần quản lý DNS."],
  ["Tenten", "https://help.tenten.vn/huong-dan-cau-hinh-dns-tai-tenten/", "Trong cài đặt DNS, chọn Thêm rồi Lưu lại sau khi điền từng bản ghi."],
  ["Cloudflare", "https://developers.cloudflare.com/dns/manage-dns-records/how-to/create-dns-records/", "Mở DNS → Records → Add record. Với CNAME ở tên miền gốc, dùng CNAME flattening."],
] as const;

const button = "min-h-11 rounded-button px-4 py-2 text-sm font-medium focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50";
const secondary = button + " border border-line/20 hover:bg-bg-tint";
function CopyValue({ value, label, type }: { value: string; label: string; type: string }) {
  const [message, setMessage] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setMessage("Đã sao chép");
    } catch { setMessage("Hãy chọn và sao chép thủ công."); }
  }
  return <div className="min-w-0">
    <span className="text-fg-muted">{label}</span>
    <div className="flex flex-wrap items-center justify-between gap-x-2">
      <code className="min-w-0 select-all break-all" translate="no">{value}</code>
      <button type="button" onClick={copy} className="min-h-11 font-medium underline underline-offset-4" aria-label={`Sao chép ${label.toLowerCase()} ${type}`}>Sao chép</button>
    </div>
    <span role="status" className="text-fg-muted">{message}</span>
  </div>;
}

function DnsGuide({ row, platformDomain, vpsIp }: { row: Row } & Pick<Props, "platformDomain" | "vpsIp">) {
  const apex = row.hostname.replace(/^www\./, "");
  const target = "sites." + platformDomain;
  const cloudflare = row.sslProvider === "cloudflare";
  const records = [["CNAME", "www", target],
    ...cloudflare ? [] : [[vpsIp ? "A" : "ALIAS", "@", vpsIp || target] as const],
    ["TXT", "_solar-verify." + apex, row.verificationToken!]] as const;
  return <details className="border-t border-line/20 text-sm">
    <summary className="cursor-pointer py-3 font-semibold">Hướng dẫn trỏ DNS</summary>
    <p>Thêm các bản ghi dưới đây tại nơi quản lý DNS của <strong translate="no" className="break-all">{apex}</strong>. Nếu hệ thống tự nối tên miền, chỉ nhập _solar-verify ở ô tên của bản ghi TXT.</p>
    {cloudflare ? <p className="mt-2">Dùng www làm tên miền chính. Tại nhà cung cấp, thiết lập chuyển hướng tên miền gốc sang www.
      Chỉ trỏ trực tiếp tên miền gốc khi nền tảng đã bật hỗ trợ và DNS có CNAME flattening hoặc Apex Proxying.</p> : !vpsIp && <p className="mt-2">Nếu không có ALIAS, dùng CNAME tại @ khi nhà cung cấp hỗ trợ CNAME flattening.</p>}
    <ul className="my-3 divide-y divide-line/20 rounded-card bg-bg px-3">
      {records.map(([type, name, value]) => <li key={type} className="grid items-center gap-x-3 gap-y-2 py-3 md:grid-cols-[5rem_minmax(0,1fr)_minmax(0,1fr)]">
        <strong translate="no">{type}</strong>
        <CopyValue label="Tên" type={type} value={name} />
        <CopyValue label="Giá trị" type={type} value={value} />
      </li>)}
    </ul>
    <h3 className="font-semibold">Cách điền bản ghi tại nhà cung cấp DNS</h3>
    <svg viewBox="0 0 340 66" role="img" aria-label="Minh họa ba ô loại, tên và giá trị của bản ghi CNAME" className="my-3 w-full max-w-lg" fill="currentColor">
      {["Loại", "Tên", "Giá trị"].map((label, i) => <g key={label} transform={`translate(${2 + i * 78},0)`}>
        <text x="4" y="15" fontSize="13">{label}</text>
        <rect x="0" y="24" width={i === 2 ? 180 : 70} height="36" fill="none" stroke="currentColor" opacity=".4" />
        <text x="6" y="47" fontSize="13">{["CNAME", "www", target.length > 23 ? "sites.…" : target][i]}</text>
      </g>)}
    </svg>
    <ul className="space-y-2">{guides.map(([name, url, hint]) => <li key={name}>
      <a href={url} target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-4">{name}</a> — {hint}
    </li>)}</ul>
  </details>;
}

function redirectApex(row: Row) {
  return row.sslProvider === "cloudflare" && !row.platform && !row.hostname.startsWith("www.")
    && row.status === "pending" && row.cloudflareProvisioned === false;
}

function removable(item: Row) {
  return !item.platform && !item.isPrimary && item.status !== "removed" && item.sslProvider === "cloudflare";
}

export function SiteDomains({ rows, enabled, used, limit, platformDomain, vpsIp, canManage, consoleMode, action, refreshAction }: Props) {
  const pending = rows.some(row => row.checkPending || row.status === "verified" || (row.status === "pending" && !redirectApex(row)));
  useEffect(() => {
    if (!pending) return;
    const interval = setInterval(() => {
      if (!document.hidden) void refreshAction();
    }, 15000);
    return () => clearInterval(interval);
  }, [pending, refreshAction]);
  const manage = enabled && canManage;
  return <div className="min-w-0 space-y-4 text-fg">
    <div className="space-y-3">
      <p className="text-sm text-fg-muted">Tên miền phải đứng tên công ty khách hàng. Nền tảng không giữ quyền sở hữu tên miền.</p>
      <p className="font-medium">Tên miền riêng · {used}/{limit}</p>
      {!enabled ? <p>{errors.disabled}</p> : !manage ? <p>Bạn chỉ có quyền xem tên miền.</p> : used >= limit ? <p>{errors.limit}</p> :
        <form action={action} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="operation" value="add" />
          <label className="min-w-0 flex-auto font-medium">Tên miền
            <input name="hostname" required inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false}
              className="mt-1 block min-h-11 w-full rounded-input border border-line/30 bg-bg-elevated px-3 font-normal focus-visible:ring-2 focus-visible:ring-primary" />
          </label>
          <button className={button + " bg-primary text-on-primary hover:bg-primary-strong"} type="submit">Thêm tên miền</button>
        </form>}
      <p className="text-sm text-fg-muted">Tên miền gốc và www tính chung một lượt. Tên miền nền tảng không tính vào hạn mức.</p>
    </div>
    {rows.map(row => {
      const custom = !row.platform && row.status !== "removed";
      const canRemove = manage && consoleMode && removable(row) && !row.hostname.startsWith("www.")
        && rows.some(item => item.hostname === "www." + row.hostname && removable(item));
      const recommended = row.sslProvider === "cloudflare" ? row.hostname.startsWith("www.") : !row.hostname.startsWith("www.");
      return <article key={row.id} aria-label={row.hostname} className="min-w-0 space-y-3 rounded-card border border-line/20 bg-bg-elevated p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="min-w-0 break-all text-lg font-semibold" translate="no">{row.hostname}</h2>
          <span className="rounded-pill bg-bg-tint px-3 py-1 text-sm font-medium" aria-live="polite">{redirectApex(row) ? "Mặc định chuyển hướng sang www" : statuses[row.status]}</span>
        </div>
        {row.primaryWarning && <p role="alert" className="text-danger">
          Tên miền chính đã lỗi hơn 24 giờ. {consoleMode ? "Bạn có thể chọn lại tên miền nền tảng làm tên miền chính." : "Liên hệ quản trị viên nền tảng để chuyển về tên miền nền tảng."}
        </p>}
        <p className="text-sm">{row.isPrimary ? "Tên miền chính" : "Tên miền phụ"}{row.redirectUntil
          ? " · Chuyển hướng đến " + new Date(row.redirectUntil).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })
          : row.platform && " · Nền tảng (không thể gỡ)"}
          {custom && recommended && !row.isPrimary && consoleMode && " · Đề xuất làm tên miền chính"}</p>
        <p className="text-sm text-fg-muted">SSL · {row.sslProvider === "caddy" ? "Caddy" : "Cloudflare"} · {row.lastCheckedAt
          ? "Lần kiểm tra gần nhất " + new Date(row.lastCheckedAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "Chưa kiểm tra"}</p>
        {custom && row.verificationToken && <DnsGuide row={row} platformDomain={platformDomain} vpsIp={vpsIp} />}
        {manage && row.status !== "removed" && !row.redirectUntil && (custom || (consoleMode && !row.isPrimary)) &&
          <form action={action} className="flex flex-wrap gap-2">
            <input type="hidden" name="domainId" value={row.id} />
            {custom && <button type="submit" name="operation" value="check" className={secondary}>Kiểm tra ngay</button>}
            {consoleMode && !row.isPrimary && <button type="submit" name="operation" value="primary" disabled={row.status !== "active"} className={secondary}>Đặt làm tên miền chính</button>}
          </form>}
        {canRemove && <details className="border-t border-line/20">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium text-danger hover:underline">Gỡ cặp tên miền</summary>
          <form action={action} className="space-y-3">
            <input type="hidden" name="domainId" value={row.id} />
            <p className="text-sm">Site sẽ ngừng phục vụ cả <strong translate="no" className="break-all">{row.hostname}</strong> và{" "}
              <strong translate="no" className="break-all">www.{row.hostname}</strong> ngay khi xác nhận.</p>
            <button type="submit" name="operation" value="remove" className={secondary + " text-danger"}>Xác nhận gỡ</button>
          </form>
        </details>}
      </article>;
    })}
  </div>;
}
