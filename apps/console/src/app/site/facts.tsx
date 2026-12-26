import type { SiteSummary } from "@solar/db";
import { featureLabels, getPlan, isFeature, limit } from "@solar/plans";
import { siteStatus, sslStatus } from "@/lib/labels";
import { bytes, isPast, vnDate } from "@/lib/siteForm";

export function PlanLine({ site }: { site: SiteSummary }) {
  const expired = isPast(site.planExpiresAt);
  return <div className="min-w-0 space-y-1 text-sm">
    <p className="flex flex-wrap items-center gap-2">
      <span className="font-semibold">{getPlan(site.planId)?.name ?? site.planId}</span>
      <span className={site.status === "suspended" ? "tag bg-bg-sun text-danger" : "tag"}>{siteStatus[site.status]}</span>
    </p>
    {site.addons.length > 0 && <p className="break-words text-fg-muted">Thêm: {site.addons.map(id => isFeature(id) ? featureLabels[id] : id).join(", ")}</p>}
    <p className={expired ? "text-danger" : "text-fg-muted"}>{site.planExpiresAt ? (expired ? "Đã hết hạn " : "Hết hạn ") + vnDate(site.planExpiresAt) : "Không giới hạn thời gian"}</p>
  </div>;
}

export function SiteFacts({ site }: { site: SiteSummary }) {
  const facts = [
    ["Tên miền", site.domain ? sslStatus[site.domain.status] : "—"],
    ["Media", `${bytes(site.mediaBytes)} / ${limit(site, "mediaGb")} GB`],
    ["Lead tháng này", site.leads.toLocaleString("vi-VN")],
    ["Xuất bản", site.publishedAt ? vnDate(site.publishedAt) : "Chưa xuất bản"],
  ];
  return <dl className="grid min-w-0 content-start gap-y-1 text-sm">
    {facts.map(([label, value]) => <div key={label} className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-4">
      <dt className="text-fg-muted">{label}</dt><dd className="tabular-nums">{value}</dd>
    </div>)}
  </dl>;
}
