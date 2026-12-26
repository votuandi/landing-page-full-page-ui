"use server";

import { platformErrorCode, platformErrorText } from "@solar/db";
import { getRuntime } from "@/lib/runtime";
import { requireSession } from "@/lib/session";

type SaveResult = { ok: true; version: string | null } | { ok: false; error: string; errors?: Record<string, string> };

export async function saveSetting(key: string, expectedVersion: string | null, value: unknown): Promise<SaveResult> {
  const { session } = await requireSession();
  // Server Action arguments come from the browser: their TypeScript types prove nothing.
  if (typeof key !== "string" || (expectedVersion !== null && typeof expectedVersion !== "string")) return { ok: false, error: platformErrorText("missing")! };
  try {
    const result = await getRuntime().repo.settings.save({ actorId: session.accountId!, key, value, expectedVersion });
    return result.ok ? { ok: true, version: result.version } : { ok: false, error: "Chưa lưu được. Hãy sửa các giá trị sau:", errors: result.errors };
  } catch (error) {
    const code = platformErrorCode(error);
    if (code) return { ok: false, error: platformErrorText(code)! };
    throw error;
  }
}
