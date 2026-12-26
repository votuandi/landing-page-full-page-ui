"use server";

import { platformErrorCode, platformErrorText } from "@solar/db";
import { redirect } from "next/navigation";
import { finish } from "@/lib/finish";
import { getRuntime } from "@/lib/runtime";
import { requireSession } from "@/lib/session";

const fields = ["name", "contactName", "taxCode", "contactEmail", "contactPhone", "address", "note"] as const;

type Values = Record<typeof fields[number], string>;
/** Returns what was typed when the server refuses it, so nobody has to enter it twice. */
export async function saveCustomer(id: string | undefined, _previous: unknown, form: FormData): Promise<{ error?: string; value: Values }> {
  const { session } = await requireSession();
  const data = Object.fromEntries(fields.map(name => [name, String(form.get(name) ?? "")])) as Values;
  let saved: string;
  try { saved = await getRuntime().repo.customers.save({ actorId: session.accountId!, id, data }); } catch (error) {
    const message = platformErrorText(platformErrorCode(error));
    if (message) return { error: message, value: data };
    throw error;
  }
  redirect(`/customer/${saved}?ok=customer`);
}

export async function removeCustomer(id: string) {
  const { session } = await requireSession();
  await finish("/customer/" + encodeURIComponent(id), "removed", async () => {
    await getRuntime().repo.customers.remove({ actorId: session.accountId!, id });
    return "/customer";
  });
}
