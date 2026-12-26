import { actorEmail } from "@/lib/actor";
import { requireSession } from "@/lib/session";
import type { Query } from "@/lib/siteForm";
import { Notice } from "../../parts";
import { Shell } from "../../shell";
import { CustomerForm } from "../form";

export default async function NewCustomer({ searchParams }: { searchParams: Promise<Query> }) {
  const { session } = await requireSession();
  return <Shell current="Customer" email={await actorEmail(session.accountId!)}>
    <h1>Thêm customer</h1>
    <Notice {...await searchParams} />
    <section className="panel"><CustomerForm /></section>
  </Shell>;
}
