import { z } from "zod";
import { checkConnection, platformClient, type PlatformDb } from "./client.ts";

const profile = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  name: z.string().trim().min(1).max(120),
  passwordHash: z.string().min(1),
});
type Actor = { actorId: string; sessionId: string };
type Creator = Actor | { actorId: null; sessionId?: never };
type Enrollment = { sessionId: string; tokenHash: string; sessionTtl: number };
type Totp = { totpSecret: string; totpLastStep: number; totpBackupCodes: string[] };
type Change = Creator & { action: "create"; data: z.input<typeof profile> }
  | Actor & { action: "lock" | "resetTotp"; targetId: string }
  | { action: "enroll"; actorId: string; sessionId: string; enrollment: Enrollment;
      data: Totp };

export function platformAdmins(db: PlatformDb) {
  async function apply(change: Change) {
    await checkConnection(db);
    return platformClient(db).$transaction(async tx => {
      // Rare admin mutations must serialize even when there are no rows yet (first CLI invocation).
      await tx.$executeRaw`LOCK TABLE public."PlatformAdmin" IN SHARE ROW EXCLUSIVE MODE`;
      const { actorId, action } = change;
      if (actorId === null) {
        if (action !== "create" || await tx.platformAdmin.count()) throw new Error("Đã có super admin");
      } else {
        const id = z.uuid().parse(change.sessionId);
        // Serialize with logout as well as reset. Read the clock only after acquiring both locks.
        await tx.$queryRaw`SELECT id FROM public."PlatformSession" WHERE id = ${id}::uuid FOR UPDATE`;
        const now = Date.now();
        const pending = action === "enroll" ? change.enrollment : null;
        const session = await tx.platformSession.findUnique({ where: {
          id, platformAdminId: z.uuid().parse(actorId), tokenHash: pending?.tokenHash,
          expiresAt: { gt: new Date(now + (pending ? Math.max(0, pending.sessionTtl - 600_000) : 0)) },
          lastSeenAt: { gt: new Date(now - 1800_000) },
          platformAdmin: { status: "active", totpSecret: pending ? null : { not: null } },
        }, select: { id: true } });
        if (!session) {
          if (pending) return false;
          throw new Error("Phiên không còn hiệu lực");
        }
      }
      if (action === "enroll") {
        await tx.platformAdmin.update({ where: { id: change.actorId }, data: change.data });
        return true;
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
    async create(input: z.input<typeof profile> & Creator) {
      await apply({ ...input, action: "create", data: input });
    },
    async lock(actorId: string, targetId: string, sessionId: string) { await apply({ action: "lock", actorId, targetId, sessionId }); },
    async resetTotp(actorId: string, targetId: string, sessionId: string) { await apply({ action: "resetTotp", actorId, targetId, sessionId }); },
    enroll: (actorId: string, enrollment: Enrollment, data: Totp) =>
      apply({ action: "enroll", actorId, sessionId: enrollment.sessionId, enrollment, data }),
  };
}
