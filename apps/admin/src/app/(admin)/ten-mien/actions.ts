"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { changeSiteDomain, SiteDomainError } from "@solar/db";
import { action } from "../../../lib/action.ts";
import { requirePermission } from "../../../lib/auth.ts";
import { getRuntime } from "../../../lib/runtime.ts";
import { scope } from "./scope.ts";

const command = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("add"), hostname: z.string().max(1024) }),
  z.object({ operation: z.literal("check"), domainId: z.uuid() }),
]);

export const change = action("domains.manage", command, async input => {
  const session = await requirePermission("domains.view");
  try {
    await changeSiteDomain(getRuntime().db, await scope(session), input);
  } catch (error) {
    if (error instanceof SiteDomainError) return { error: error.message };
    throw error;
  }
  revalidatePath("/ten-mien");
  return { ok: true, message: input.operation === "add" ? "Đã thêm tên miền." : "Đã gửi yêu cầu kiểm tra DNS." };
});
