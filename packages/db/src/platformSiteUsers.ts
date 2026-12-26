import { createHash, randomBytes } from "node:crypto";
import { assertWithinLimit, EntitlementError, limit } from "@solar/plans";
import type { SiteTokenPurpose } from "../generated/enums.ts";
import type { PlatformDb } from "./client.ts";
import { PlatformError } from "./platformError.ts";
import { isUuid } from "./platformList.ts";
import type { TenantRepo } from "./repository.ts";
import { withTenantTransaction } from "./tenantTransaction.ts";

const HOUR = 3600_000, TEMPORARY_MS = 7 * 24 * HOUR;
const fields = {
  id: true, name: true, email: true, phone: true, username: true, role: true, status: true, emailVerifiedAt: true,
  lastLoginAt: true, mustChangePassword: true, tempPasswordExpiresAt: true, totpSecret: true, updatedAt: true,
} as const;
/** Same rule as the CMS: end customers and disabled accounts do not use up the plan. */
const counted = { role: { not: "client" as const }, status: { not: "disabled" as const } };
const open = ["active", "trial"];

type Scope = { actorId: string; tenantId: string };
type Target = Scope & { userId: string };
/** Builds the CMS origin; the slug is read inside the transaction, so a rename cannot leave a dead link. */
type Links = { cmsOrigin: (slug: string) => string };

/** Accounts of one site, managed by a super admin. The caller authenticates the actor. */
export function platformSiteUsers(db: PlatformDb) {
  type Context = { repo: TenantRepo; tenant: Awaited<ReturnType<typeof tenantOf>>; actorId: string };

  async function tenantOf(repo: TenantRepo) {
    const site = await repo.site.first({ include: { tenant: true } });
    if (!site) throw new PlatformError("missing");
    return site.tenant;
  }

  /** Serializable like the CMS staff service, so the two apps together cannot lock out the last owner. */
  async function run<T>({ actorId, tenantId }: Scope, work: (context: Context) => Promise<T>): Promise<T> {
    if (!isUuid(tenantId)) throw new PlatformError("missing");
    for (let attempt = 0; ; attempt++) {
      try {
        return await withTenantTransaction(db, tenantId, async repo => work({ repo, tenant: await tenantOf(repo), actorId }),
          { isolationLevel: "Serializable" });
      } catch (error) {
        const code = (error as { code?: string } | null)?.code;
        if (code === "P2002") throw new PlatformError("accountDuplicate");
        if (code !== "P2034") throw error;
        if (attempt === 3) throw new PlatformError("stale");
      }
    }
  }

  async function find(repo: TenantRepo, id: string) {
    const user = isUuid(id) ? await repo.siteUser.first({ where: { id }, select: fields }) : null;
    if (!user || user.role === "client") throw new PlatformError("missing");
    return user;
  }
  type User = Awaited<ReturnType<typeof find>>;

  function expect(user: User, ...statuses: User["status"][]) {
    if (!statuses.includes(user.status)) throw new PlatformError("accountState");
  }
  /** The CMS refuses links and logins of a suspended site, so do not hand any out. */
  function requireOpen({ tenant }: Context) {
    if (!open.includes(tenant.status)) throw new PlatformError("siteInactive");
  }
  async function revokeSessions(repo: TenantRepo, siteUserId: string) {
    for (const row of await repo.siteSession.list({ where: { siteUserId }, select: { id: true } })) await repo.siteSession.delete(row.id);
  }
  async function revokeTokens(repo: TenantRepo, siteUserId: string) {
    for (const row of await repo.siteToken.list({ where: { siteUserId, usedAt: null }, select: { id: true } })) await repo.siteToken.delete(row.id);
  }
  const audit = ({ repo, actorId }: Context, action: string, entityId: string, data?: Record<string, string>) =>
    repo.auditLog.create({ actorType: "platform_admin", actorId, action, entity: "SiteUser", entityId, data });

  /** Replaces every unused link of the account. Mails the new one, or returns it for the super admin to pass on. */
  async function issueLink({ repo, tenant }: Context, { cmsOrigin }: Links, user: { id: string }, mail: string | null, purpose: SiteTokenPurpose & ("invite" | "reset_password")) {
    await revokeTokens(repo, user.id);
    const raw = randomBytes(32).toString("base64url");
    const url = `${cmsOrigin(tenant.slug)}/${purpose === "invite" ? "moi" : "dat-lai-mat-khau"}?token=${raw}`;
    // Mailed lifetimes match the mail template and the worker; a link passed on by hand needs longer than an hour.
    const expiresAt = new Date(Date.now() + (purpose === "invite" ? 72 : mail ? 1 : 24) * HOUR);
    const token = await repo.siteToken.create({ siteUserId: user.id, purpose, tokenHash: createHash("sha256").update(raw).digest("hex"), expiresAt });
    if (!mail) return { url, expiresAt };
    await repo.outbox.create({ topic: "mail.send", idempotencyKey: `auth:${token.id}`, payload: { to: mail, template: purpose, url } });
    return { sentTo: mail, expiresAt };
  }

  return {
    /** Null when the site does not exist. End customers are only counted (D20). */
    async list(scope: Scope) {
      try {
        return await run(scope, async ({ repo, tenant, actorId }) => {
          const rows = await repo.siteUser.list({ where: { role: { not: "client" } }, select: fields, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
          await repo.auditLog.create({ actorType: "platform_admin", actorId, action: "siteUser.list", entity: "SiteUser" });
          return {
            users: rows.map(({ totpSecret, ...row }) => ({ ...row, hasTotp: !!totpSecret })),
            clients: await repo.siteUser.count({ where: { role: "client" } }),
            used: await repo.siteUser.count({ where: counted }), max: limit(tenant, "users"),
          };
        });
      } catch (error) {
        if (error instanceof PlatformError && error.code === "missing") return null;
        throw error;
      }
    },

    invite: ({ loginId, name, role, cmsOrigin, ...scope }: Scope & Links & { loginId: { kind: "email" | "phone"; value: string }; name: string; role: "owner" | "admin" }) =>
      run(scope, async context => {
        requireOpen(context);
        const { repo, tenant } = context, login = { [loginId.kind]: loginId.value };
        const existing = await repo.siteUser.first({ where: login, select: { role: true } });
        if (existing) throw new PlatformError(existing.role === "client" ? "accountClient" : "accountDuplicate");
        try { assertWithinLimit(tenant, "users", await repo.siteUser.count({ where: counted }), 1); } catch (error) {
          throw error instanceof EntitlementError ? new PlatformError("accountLimit") : error;
        }
        const user = await repo.siteUser.create({ ...login, name, role, status: "invited", source: "console" });
        await audit(context, "staff.invited", user.id, { role });
        return issueLink(context, { cmsOrigin }, user, user.email, "invite");
      }),

    resendInvite: ({ userId, cmsOrigin, ...scope }: Target & Links) => run(scope, async context => {
      const user = await find(context.repo, userId);
      expect(user, "invited");
      requireOpen(context);
      await audit(context, "staff.invite_resent", user.id);
      return issueLink(context, { cmsOrigin }, user, user.email, "invite");
    }),

    /** The old password stops working at once; signing in by magic link still leads to the change-password page. */
    resetPassword: ({ userId, cmsOrigin, ...scope }: Target & Links) => run(scope, async context => {
      const user = await find(context.repo, userId);
      expect(user, "active");
      requireOpen(context);
      await context.repo.siteUser.update(user.id, { passwordHash: null, mustChangePassword: true, tempPasswordExpiresAt: null });
      await revokeSessions(context.repo, user.id);
      await audit(context, "staff.password_reset", user.id);
      // An address nobody confirmed may be mistyped and belong to a stranger.
      return issueLink(context, { cmsOrigin }, user, user.emailVerifiedAt && user.email, "reset_password");
    }),

    /** Takes only the hash: the caller shows the password once and never stores it. */
    setTemporaryPassword: ({ userId, passwordHash, cmsOrigin, ...scope }: Target & Links & { passwordHash: string }) => run(scope, async context => {
      const user = await find(context.repo, userId);
      expect(user, "active", "invited");
      requireOpen(context);
      const expiresAt = new Date(Date.now() + TEMPORARY_MS);
      await context.repo.siteUser.update(user.id, { passwordHash, status: "active", mustChangePassword: true, tempPasswordExpiresAt: expiresAt });
      await revokeSessions(context.repo, user.id);
      await revokeTokens(context.repo, user.id);
      await audit(context, "staff.temp_password", user.id);
      return { login: (user.username ?? user.email ?? user.phone)!, cmsUrl: cmsOrigin(context.tenant.slug), expiresAt };
    }),

    setLocked: ({ userId, locked, ...scope }: Target & { locked: boolean }) => run(scope, async context => {
      const { repo } = context, user = await find(repo, userId);
      expect(user, locked ? "active" : "locked");
      if (locked && user.role === "owner" && !await repo.siteUser.count({ where: { role: "owner", status: "active", id: { not: user.id } } })) {
        throw new PlatformError("lastOwner");
      }
      await repo.siteUser.update(user.id, { status: locked ? "locked" : "active" });
      await revokeSessions(repo, user.id);
      await revokeTokens(repo, user.id);
      await audit(context, locked ? "staff.locked" : "staff.unlocked", user.id);
    }),

    removeTotp: ({ userId, ...scope }: Target) => run(scope, async context => {
      const user = await find(context.repo, userId);
      if (!user.totpSecret) throw new PlatformError("accountState");
      await context.repo.siteUser.update(user.id, { totpSecret: null, totpLastStep: null, totpBackupCodes: [] });
      await revokeSessions(context.repo, user.id);
      await audit(context, "staff.totp_removed", user.id);
    }),

    /** The receiver is active, so the site keeps an active owner whatever the state of the previous one. */
    transferOwner: ({ userId, toId, ...scope }: Target & { toId: string }) => run(scope, async context => {
      const { repo } = context, from = await find(repo, userId), to = await find(repo, toId);
      if (from.role !== "owner" || to.role === "owner" || to.status !== "active") throw new PlatformError("accountState");
      await repo.siteUser.update(to.id, { role: "owner" });
      await repo.siteUser.update(from.id, { role: "admin" });
      for (const { id } of [from, to]) await revokeSessions(repo, id);
      await audit(context, "staff.owner_transferred", to.id, { from: from.id });
    }),
  };
}
export type SiteAccount = NonNullable<Awaited<ReturnType<ReturnType<typeof platformSiteUsers>["list"]>>>["users"][number];
