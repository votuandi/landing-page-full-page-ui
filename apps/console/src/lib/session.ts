import type { Session } from "@solar/auth";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getRuntime } from "./runtime";

type Guard = { session: Session; pending: boolean };
export function requireSession(mode: "anonymous"): Promise<undefined>;
export function requireSession(mode?: "verified" | "pending" | "either"): Promise<Guard>;
export async function requireSession(mode: "anonymous" | "pending" | "either" | "verified" = "verified") {
  const jar = await cookies();
  const { auth } = getRuntime();
  const current = await auth.requireSession(jar.get(auth.sid)?.value, false);
  if (current) {
    if (mode === "anonymous" || mode === "pending") redirect("/");
    return { session: current, pending: false };
  }
  const pending = await auth.requireSession(jar.get(auth.pendingName)?.value, true);
  if (pending) {
    if (mode === "verified" || mode === "anonymous") redirect("/2fa");
    return { session: pending, pending: true };
  }
  if (mode !== "anonymous") redirect("/dang-nhap");
}
