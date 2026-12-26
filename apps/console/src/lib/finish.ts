import { platformErrorCode } from "@solar/db";
import { redirect } from "next/navigation";
import { pageHref } from "./siteForm";

/** Runs a console mutation, then returns to `path` with a result code the page turns into a message. */
export async function finish(path: string, ok: string, work: () => Promise<string | void>) {
  let target: string | void;
  try { target = await work(); } catch (error) {
    const loi = platformErrorCode(error);
    if (loi) redirect(pageHref(path, {}, { loi }));
    throw error;
  }
  redirect(pageHref(target ?? path, {}, { ok }));
}
