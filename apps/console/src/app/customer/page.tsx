import Link from "next/link";
import { getRuntime } from "@/lib/runtime";
import { requireSession } from "@/lib/session";
import { text, type Query } from "@/lib/siteForm";
import { actorEmail } from "@/lib/actor";
import { Notice, Pagination } from "../parts";
import { Shell } from "../shell";

export default async function Customers({ searchParams }: { searchParams: Promise<Query> }) {
  const { session } = await requireSession();
  const query = await searchParams, q = text(query.q), actorId = session.accountId!;
  const [email, { rows, total, page, pages }] = await Promise.all([
    actorEmail(actorId), getRuntime().repo.customers.list({ actorId, q, page: Number(query.page) }),
  ]);
  return <Shell current="Customer" email={email}>
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h1 className="mb-0">Customer</h1>
      <Link href="/customer/moi" className="action inline-flex items-center no-underline">Thêm customer</Link>
    </div>
    <Notice {...query} />
    <form key={q} role="search" action="/customer" className="mb-6 flex flex-wrap items-end gap-3">
      <label className="field min-w-0 flex-1 basis-64">Tìm kiếm<input name="q" type="search" defaultValue={q} placeholder="Tên, người liên hệ, email, SĐT, mã số thuế…" /></label>
      <button className="action">Lọc</button>
    </form>
    <p className="mb-3 text-sm text-fg-muted">{total} customer</p>
    {!rows.length ? <p>{q ? "Không có customer nào khớp từ khóa." : "Chưa có customer nào."}</p> : <div className="divide-y divide-line/15 border-y border-line/15">
      {rows.map(row => <article key={row.id} aria-label={row.name} className="grid gap-x-6 gap-y-1 py-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_5rem]">
        <h2 className="mb-0 break-words text-base"><Link href={"/customer/" + row.id}>{row.name}</Link></h2>
        <div className="min-w-0 text-sm"><p className="break-words">{row.contactName}</p>
          <p className="break-all text-fg-muted">{[row.contactPhone, row.contactEmail].filter(Boolean).join(" · ")}</p></div>
        <p className="text-sm text-fg-muted sm:text-right">{row.sites} site</p>
      </article>)}
    </div>}
    <Pagination path="/customer" filters={{ q }} page={page} pages={pages} />
  </Shell>;
}
