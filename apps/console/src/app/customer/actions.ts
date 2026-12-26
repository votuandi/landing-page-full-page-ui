"use server";

import { finish } from "@/lib/finish";
import { getRuntime } from "@/lib/runtime";
import { requireSession } from "@/lib/session";

const fields = ["name", "contactName", "taxCode", "contactEmail", "contactPhone", "address", "note"] as const;

export async function saveCustomer(id: string | undefined, form: FormData) {
  const { session } = await requireSession();
  const data = Object.fromEntries(fields.map(name => [name, String(form.get(name) ?? "")])) as Record<typeof fields[number], string>;
  await finish(id ? "/customer/" + encodeURIComponent(id) : "/customer/moi", "customer", async () =>
    "/customer/" + await getRuntime().repo.customers.save({ actorId: session.accountId!, id, data }));
}

export async function removeCustomer(id: string) {
  const { session } = await requireSession();
  await finish("/customer/" + encodeURIComponent(id), "removed", async () => {
    await getRuntime().repo.customers.remove({ actorId: session.accountId!, id });
    return "/customer";
  });
}
