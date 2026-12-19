"use server";

import { checkPasswordPolicy, hashPassword, ForbiddenError, UnauthenticatedError } from "@solar/auth";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { clientIp } from "@/lib/access";
import { getRuntime } from "@/lib/runtime";
import { requireSession } from "@/lib/session";

function field(form: FormData, name: string) {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

export async function login(form: FormData) {
  await requireSession("anonymous");
  const h = await headers();
  const { auth } = getRuntime();
  const result = await auth.login({
    identifier: field(form, "email"), password: field(form, "password"), totp: field(form, "code").trim(),
    ip: clientIp(h) || "unknown", userAgent: (h.get("user-agent") ?? "").slice(0, 512),
  });
  if (!result) redirect("/dang-nhap?loi=1");
  (await cookies()).set(result.cookie);
  redirect(result.pending ? "/2fa" : "/");
}

export async function enroll(form: FormData) {
  const { session } = await requireSession("pending");
  const { auth } = getRuntime();
  const jar = await cookies();
  try {
    jar.set(await auth.enroll(session, field(form, "code").trim()));
  } catch (error) {
    if (error instanceof ForbiddenError || error instanceof UnauthenticatedError) redirect("/2fa?loi=1");
    throw error;
  }
  jar.delete(auth.pendingName);
  redirect("/");
}

export async function logout() {
  const { pending } = await requireSession("either");
  const { auth } = getRuntime();
  const jar = await cookies();
  await auth.logout(jar.get(pending ? auth.pendingName : auth.sid)!.value, pending);
  jar.delete(auth.sid);
  jar.delete(auth.pendingName);
  redirect("/dang-nhap");
}

export async function createAdmin(form: FormData) {
  const { session } = await requireSession();
  const password = field(form, "password"), email = field(form, "email");
  if (!checkPasswordPolicy(password, { identifiers: [email] }).ok) redirect("/super-admin?loi=mat-khau");
  try {
    await getRuntime().repo.admins.create({
      actorId: session.accountId!, sessionId: session.id, email, name: field(form, "name"), passwordHash: await hashPassword(password),
    });
  } catch { redirect("/super-admin?loi=them"); }
  redirect("/super-admin?ok=them");
}

export async function changeAdmin(form: FormData) {
  const { session } = await requireSession();
  const operation = field(form, "operation");
  if (operation !== "lock" && operation !== "resetTotp") redirect("/super-admin?loi=cap-nhat");
  try {
    await getRuntime().repo.admins[operation](session.accountId!, field(form, "id"), session.id);
  } catch { redirect("/super-admin?loi=cap-nhat"); }
  redirect("/super-admin?ok=" + operation);
}
