import Link from "next/link";
import { notFound } from "next/navigation";
import { actorEmail } from "@/lib/actor";
import { getRuntime } from "@/lib/runtime";
import { requireSession } from "@/lib/session";
import type { Query } from "@/lib/siteForm";
import { siteStatus } from "@/lib/labels";
import { Notice } from "../../parts";
import { Shell } from "../../shell";
import { removeCustomer } from "../actions";
import { CustomerForm } from "../form";
import { Submit } from "../../submit";

export default async function CustomerDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Query> }) {
  const { session } = await requireSession();
  const actorId = session.accountId!, { id } = await params, query = await searchParams;
  const customer = await getRuntime().repo.customers.get({ actorId, id });
  if (!customer) notFound();
  return <Shell current="Customer" email={await actorEmail(actorId)}>
    <Link href="/customer" className="quiet">← Danh sách customer</Link>
    <h1 className="break-words">{customer.name}</h1>
    <Notice {...query} />
    <section className="panel" key={customer.updatedAt.getTime()}><CustomerForm id={customer.id} value={customer} /></section>
    <h2 className="mt-10">Site của customer</h2>
    {!customer.tenants.length ? <p className="text-sm text-fg-muted">Chưa gắn site nào. Mở một site trong mục <Link href="/site">Site</Link> để chọn customer này.</p> :
      <ul className="divide-y divide-line/15 border-y border-line/15">
        {customer.tenants.map(site => <li key={site.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-3">
          <Link href={"/site/" + site.id} className="min-w-0 break-words">{site.name}</Link>
          <span className="text-sm text-fg-muted">{siteStatus[site.status]}</span>
        </li>)}
      </ul>}
    <details className="mt-10 border-t border-line/15" key={String(query.loi)}>
      <summary className="quiet">Xóa customer</summary>
      <form action={removeCustomer.bind(null, customer.id)} className="space-y-3 rounded-button bg-bg-sun p-4">
        <p className="text-sm">Xóa vĩnh viễn thông tin liên hệ và ghi chú của <strong className="break-words">{customer.name}</strong>. Chỉ xóa được khi customer không còn site.</p>
        <Submit>Xác nhận xóa</Submit>
      </form>
    </details>
  </Shell>;
}
