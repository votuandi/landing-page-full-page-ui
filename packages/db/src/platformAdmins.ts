import { z } from "zod";
import { checkConnection, platformClient, type PlatformDb } from "./client.ts";

const profile = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  name: z.string().trim().min(1).max(120),
  passwordHash: z.string().min(1),
});
type Change = { action: "create"; actorId: string | null; data: z.input<typeof profile> }
  | { action: "lock" | "resetTotp"; actorId: string; targetId: string };

export function platformAdmins(db: PlatformDb) {
  async function apply(change: Change) {
    await checkConnection(db);
    await platformClient(db).$transaction(async tx => {
      // Rare admin mutations must serialize even when there are no rows yet (first CLI invocation).
      await tx.$executeRaw`LOCK TABLE public."PlatformAdmin" IN SHARE ROW EXCLUSIVE MODE`;
      const { actorId, action } = change;
      if (actorId === null) {
        if (action !== "create" || await tx.platformAdmin.count()) throw new Error("Đã có super admin");
      } else {
        await tx.platformAdmin.findUniqueOrThrow({ where: { id: z.uuid().parse(actorId), status: "active" }, select: { id: true } });
      }
      let entityId: string;
      if (action === "create") {
        const admin = await tx.platformAdmin.create({ data: profile.parse(change.data), select: { id: true } });
        entityId = admin.id;
      } else {
        // The active actor is distinct in PostgreSQL UUID semantics, so at least one active admin remains.
        const admin = await tx.platformAdmin.update({
          where: { id: z.uuid().parse(change.targetId), status: "active", NOT: { id: change.actorId } },
          data: action === "lock" ? { status: "locked" } : { totpSecret: null, totpLastStep: null, totpBackupCodes: [] },
          select: { id: true },
        });
        entityId = admin.id;
        await tx.platformSession.deleteMany({ where: { platformAdminId: entityId } });
      }
      await tx.auditLog.create({ data: {
        actorType: actorId === null ? "system" : "platform_admin", actorId,
        action: "platformAdmin." + action, entity: "PlatformAdmin", entityId,
      } });
    });
  }
  return {
    create: ({ actorId, ...data }: z.input<typeof profile> & { actorId: string | null }) => apply({ action: "create", actorId, data }),
    lock: (actorId: string, targetId: string) => apply({ action: "lock", actorId, targetId }),
    resetTotp: (actorId: string, targetId: string) => apply({ action: "resetTotp", actorId, targetId }),
  };
}
