"use server";

import { hashPassword } from "@solar/auth";
import { PlatformError, platformErrorCode, platformErrorText } from "@solar/db";
import { revalidatePath } from "next/cache";
import { accountInput, cmsOrigin, temporaryPassword } from "@/lib/accountForm";
import { getRuntime } from "@/lib/runtime";
import { requireSession } from "@/lib/session";
import { text, vnTime } from "@/lib/siteForm";
import { config } from "../../../ten-mien/config";
import type { AccountResult } from "./accounts";

/** Links and passwords travel only in this response: never in a URL, a cookie or a log. */
export async function changeAccount(_previous: AccountResult, form: FormData): Promise<AccountResult> {
  const { session } = await requireSession();
  // Refresh the list after failures too: they usually mean someone else changed the account.
  revalidatePath("/site/[id]/tai-khoan", "page");
  const { siteUsers } = getRuntime().repo, op = text(form.get("op"));
  const target = { actorId: session.accountId!, tenantId: text(form.get("tenantId")), userId: text(form.get("userId")), cmsOrigin: cmsOrigin(config().platformDomain) };
  const link = (label: string, sent: Awaited<ReturnType<typeof siteUsers.resetPassword>>): AccountResult => sent.sentTo
    ? { message: `Đã xếp hàng gửi ${label.toLowerCase()} tới ${sent.sentTo}. Hiệu lực đến ${vnTime(sent.expiresAt)}.` }
    : { message: `Hãy gửi riêng link này cho người nhận, chẳng hạn qua Zalo. Link dùng một lần, hiệu lực đến ${vnTime(sent.expiresAt)}, và chỉ hiện lần này.`, secrets: [[label, sent.url!]] };
  try {
    return await run();
  } catch (error) {
    const message = platformErrorText(platformErrorCode(error));
    if (!message) throw error;
    // React clears the form after every submit; give the typed values back.
    return { error: message, ...(op === "invite" ? { values: { name: text(form.get("name")), identifier: text(form.get("identifier")), role: text(form.get("role")) } } : {}) };
  }

  async function run(): Promise<AccountResult> {
    switch (op) {
      case "invite": {
        const input = accountInput(form);
        if (!input) throw new PlatformError("account");
        return link("Link mời", await siteUsers.invite({ ...target, ...input }));
      }
      case "resend": return link("Link mời", await siteUsers.resendInvite(target));
      case "reset": return link("Link đặt lại mật khẩu", await siteUsers.resetPassword(target));
      case "temporary": {
        const password = temporaryPassword();
        const { login, cmsUrl, expiresAt } = await siteUsers.setTemporaryPassword({ ...target, passwordHash: await hashPassword(password) });
        return { message: `Mật khẩu tạm chỉ hiện lần này, hết hạn ${vnTime(expiresAt)} và phải đổi ở lần đăng nhập đầu.`,
          secrets: [["Địa chỉ CMS", cmsUrl], ["Tên đăng nhập", login], ["Mật khẩu tạm", password]] };
      }
      case "lock": await siteUsers.setLocked({ ...target, locked: true }); return { message: "Đã khóa tài khoản và thu hồi mọi phiên." };
      case "unlock": await siteUsers.setLocked({ ...target, locked: false }); return { message: "Đã mở khóa tài khoản." };
      case "totp": await siteUsers.removeTotp(target); return { message: "Đã gỡ 2FA và thu hồi mọi phiên." };
      case "transfer": await siteUsers.transferOwner({ ...target, toId: text(form.get("toId")) }); return { message: "Đã chuyển quyền chủ sở hữu. Hai tài khoản phải đăng nhập lại." };
      default: throw new PlatformError("missing");
    }
  }
}
