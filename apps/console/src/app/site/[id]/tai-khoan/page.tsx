import { notFound } from "next/navigation";
import { actorEmail } from "@/lib/actor";
import { getRuntime } from "@/lib/runtime";
import { requireSession } from "@/lib/session";
import { isPast, vnTime } from "@/lib/siteForm";
import { Shell } from "../../../shell";
import { SiteHeader } from "../header";
import { Accounts } from "./accounts";

export default async function SiteAccounts({ params }: { params: Promise<{ id: string }> }) {
  const { session } = await requireSession();
  const actorId = session.accountId!, tenantId = (await params).id, { repo } = getRuntime();
  const site = await repo.sites.get({ actorId, tenantId });
  const accounts = site && await repo.siteUsers.list({ actorId, tenantId });
  if (!accounts) notFound();
  const { users, clients, used, max } = accounts;
  return <Shell current="Site" email={await actorEmail(actorId)}>
    <SiteHeader site={site} current="Tài khoản" />
    {site.status === "suspended" && <p className="notice">Site đang tạm ngưng: mọi tài khoản bị chặn khỏi CMS và chưa cấp được link hay mật khẩu mới.</p>}
    <p className="mb-6 text-sm text-fg-muted">Đang dùng {used}/{max} tài khoản của gói. Khách hàng của site: {clients} tài khoản, chỉ hiện số lượng.</p>
    <Accounts tenantId={tenantId} full={used >= max} users={users.map(user => ({
      id: user.id, name: user.name, role: user.role, status: user.status, hasTotp: user.hasTotp, version: user.updatedAt.getTime(),
      login: [user.username, user.email, user.phone].filter(Boolean).join(" · "),
      lastLogin: user.lastLoginAt ? vnTime(user.lastLoginAt) : "chưa có",
      password: user.tempPasswordExpiresAt
        ? `Mật khẩu tạm ${isPast(user.tempPasswordExpiresAt) ? "đã hết hạn" : "hết hạn"} ${vnTime(user.tempPasswordExpiresAt)}`
        : user.mustChangePassword ? "Đang chờ đặt mật khẩu mới" : undefined,
    }))} />
  </Shell>;
}
