"use client";

import type { CustomerInput } from "@solar/db";
import { useActionState } from "react";
import { saveCustomer } from "./actions";
import { Submit } from "../submit";

type Values = { [K in keyof CustomerInput]?: string | null };
export function CustomerForm({ id, value: initial = {} }: { id?: string; value?: Values }) {
  const [{ error, value }, action] = useActionState(saveCustomer.bind(null, id), { value: initial } as { error?: string; value: Values });
  return <form action={action} aria-label="Thông tin customer" autoComplete="off" className="grid gap-4 sm:grid-cols-2">
    {error && <p role="alert" className="notice sm:col-span-2">{error}</p>}
    <label className="field sm:col-span-2">Tên công ty<input name="name" required maxLength={200} defaultValue={value.name ?? ""} /></label>
    <label className="field">Người liên hệ<input name="contactName" required maxLength={120} defaultValue={value.contactName ?? ""} /></label>
    <label className="field">Mã số thuế<input name="taxCode" inputMode="numeric" pattern="\d{10}(-?\d{3})?|\d{12}" title="10, 12 hoặc 13 chữ số" defaultValue={value.taxCode ?? ""} /></label>
    <label className="field">Email<input name="contactEmail" type="email" spellCheck={false} maxLength={254} defaultValue={value.contactEmail ?? ""} /></label>
    <label className="field">Số điện thoại<input name="contactPhone" type="tel" pattern="[\d\s.+\(\)\-]{8,20}" title="Từ 8 chữ số" defaultValue={value.contactPhone ?? ""} /></label>
    <label className="field sm:col-span-2">Địa chỉ<input name="address" maxLength={500} defaultValue={value.address ?? ""} /></label>
    <label className="field sm:col-span-2">Ghi chú<textarea name="note" maxLength={2000} defaultValue={value.note ?? ""} /></label>
    <Submit className="justify-self-start sm:col-span-2">Lưu customer</Submit>
  </form>;
}
