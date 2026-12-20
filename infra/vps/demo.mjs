const domain = process.env.PLATFORM_DOMAIN;
const count = Number(process.env.DEMO_COUNT ?? 1);
if (!domain || domain.length > 245 || !domain.includes(".") ||
    domain.split(".").some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
  throw new Error("PLATFORM_DOMAIN không hợp lệ");
}
if (!Number.isInteger(count) || count < 1 || count > 200) throw new Error("DEMO_COUNT phải từ 1 đến 200");

const { createPlatformDb } = await import("../../packages/db/src/client.ts");
const { forPlatform } = await import("../../packages/db/src/repository.ts");
const { seedDemoTenant } = await import("../../packages/db/prisma/seed-demo.ts");
const db = createPlatformDb({ pool: 2 });
try {
  if ((await forPlatform(db).tenants.listIds()).length) throw new Error("Chỉ tạo demo khi chưa có tenant");
  for (let i = 1; i <= count; i++) {
    const hostname = `demo${i === 1 ? "" : i}.${domain}`;
    await seedDemoTenant(db, { id: "t15", slug: i === 1 ? "demo-t15" : `demo-t15-${i}`, hostname });
    console.log(`[DỮ LIỆU MẪU] https://${hostname}`);
  }
} finally {
  await db.$disconnect();
}
