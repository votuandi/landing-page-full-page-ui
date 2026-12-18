import { createPlatformDb, forPlatform } from "@solar/db";
import { hashPassword } from "@solar/auth";

async function main() {
  const [action, id] = process.argv.slice(2);
  if (!/^[a-f0-9-]{36}$/.test(id) || !process.env.FIXTURE_PASSWORD) throw new Error("Invalid fixture");
  const db = createPlatformDb({ pool: 1 });
  try {
    const { platformAdmin } = forPlatform(db);
    const email = `actor-${id}@example.test`;
    if (action === "create") {
      await platformAdmin.create({ data: {
        email, name: "[DỮ LIỆU MẪU] Điều hành", passwordHash: await hashPassword(process.env.FIXTURE_PASSWORD),
      } });
    } else if (action === "cleanup") {
      await platformAdmin.deleteMany({ where: { email: { in: [email, `target-${id}@example.test`] } } });
    }
  } finally { await db.$disconnect(); }
}

void main();
