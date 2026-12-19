import { checkPasswordPolicy, hashPassword } from "@solar/auth";
import { createPlatformDb, forPlatform } from "@solar/db";

async function main() {
  const [email, name] = process.argv.slice(2);
  if (!email || !name || process.argv.length !== 4 || process.stdin.isTTY) {
    console.error("Cách dùng: pnpm console:create-admin <email> <tên> (mật khẩu từ stdin)");
    process.exitCode = 1;
    return;
  }
  let input = "";
  for await (const chunk of process.stdin.setEncoding("utf8")) {
    input += chunk;
    if (input.length > 130) throw new Error();
  }
  const password = input.replace(/\r?\n$/, "");
  if (/[\r\n]/.test(password)) throw new Error();
  const policy = checkPasswordPolicy(password, { identifiers: [email] });
  if (!policy.ok) {
    console.error(policy.reason);
    process.exitCode = 1;
    return;
  }
  const db = createPlatformDb({ pool: 1 });
  try {
    await forPlatform(db).admins.create({ actorId: null, email, name, passwordHash: await hashPassword(password) });
    console.log("Đã tạo super admin đầu tiên. Hãy thiết lập 2FA khi đăng nhập.");
  } finally { await db.$disconnect(); }
}

main().catch(() => {
  console.error("Không tạo được super admin. Kiểm tra thông tin, kết nối và tài khoản hiện có.");
  process.exitCode = 1;
});
