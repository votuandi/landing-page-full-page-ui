import type { SiteSummary } from "@solar/db";
import Link from "next/link";
import { publicUrl } from "@/lib/siteForm";

export function SiteHeader({ site, current }: { site: SiteSummary; current: "Thông tin" | "Tài khoản" | "Tính năng & quyền" | "Nhật ký" }) {
  const path = "/site/" + site.id;
  const tabs = { "Thông tin": path, "Tài khoản": path + "/tai-khoan", "Tính năng & quyền": path + "/tinh-nang", "Nhật ký": path + "?tab=nhat-ky" };
  return <>
    <Link href="/site" className="quiet">← Danh sách site</Link>
    <h1 className="mb-1 break-words">{site.name}</h1>
    <p className="break-all text-sm text-fg-muted" translate="no">{site.domain?.hostname ?? "Chưa có tên miền chính"}</p>
    <div className="my-4 flex flex-wrap items-center gap-x-6 gap-y-2">
      {site.domain && <a className="quiet" href={publicUrl(site.domain.hostname)} target="_blank" rel="noopener noreferrer">Mở site</a>}
      <Link className="quiet" href={"/ten-mien?site=" + site.siteId}>Quản lý tên miền</Link>
      <span className="flex flex-wrap items-center gap-x-3">
        <button type="button" disabled aria-describedby="ghost-note" className="quiet cursor-not-allowed text-fg-muted hover:no-underline">Ghost vào CMS</button>
        <span id="ghost-note" className="text-sm text-fg-muted">Chưa hỗ trợ</span>
      </span>
    </div>
    <nav aria-label="Mục của site" className="mb-6 flex flex-wrap gap-x-6 border-b border-line/15">
      {Object.entries(tabs).map(([label, href]) => <Link key={label} href={href} aria-current={label === current ? "page" : undefined}
        className={`inline-flex min-h-11 items-center border-b-2 text-sm font-semibold no-underline ${label === current ? "border-primary text-primary" : "border-transparent text-fg-muted hover:text-fg"}`}>{label}</Link>)}
    </nav>
  </>;
}
