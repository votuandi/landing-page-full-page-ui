import Link from "next/link";
import { requireSession } from "@/lib/session";
import { getRuntime } from "@/lib/runtime";
import { Shell, upcoming } from "./shell";

export default async function Overview() {
  const { session } = await requireSession();
  const actor = await getRuntime().repo.platformAdmin.findUniqueOrThrow({
    where: { id: session.accountId! }, select: { email: true, name: true },
  });
  return <Shell current="Tổng quan" email={actor.email}>
    <h1>Tổng quan</h1>
    <section className="panel border-l-4 border-l-primary">
      <h2 className="break-words">Xin chào, {actor.name}</h2>
      <p className="mb-6 text-sm text-fg-muted">Bạn đã xác thực hai bước. Mở danh sách site để đổi gói, tạm ngưng hoặc đổi subdomain.</p>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <Link href="/site" className="action inline-flex items-center no-underline">Quản lý site</Link>
        <Link href="/super-admin" className="quiet">Quản lý super admin</Link>
      </div>
    </section>
    <h2 className="mt-10">Tính năng sắp ra mắt</h2>
    <ul className="divide-y divide-line/15">
      {upcoming.map((label, i) => <li key={label} id={"muc-" + i} className="rounded-button p-3 text-sm text-fg-muted target:bg-bg-tint target:text-primary">{label}</li>)}
    </ul>
  </Shell>;
}
