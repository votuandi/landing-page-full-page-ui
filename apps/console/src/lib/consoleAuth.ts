import { createHmac, timingSafeEqual } from "node:crypto";
import { base32Encode, createRealm, UnauthenticatedError, type LoginLimiter, type Session, type SessionStore } from "@solar/auth";

const ttl = 8 * 3600_000;
const setupTtl = 10 * 60_000;

export function consoleAuth(store: SessionStore, secret: string, limiter: LoginLimiter, now = Date.now) {
  const secure = process.env.NODE_ENV === "production";
  const realm = createRealm({ name: "platform", store, secret, sessionTtl: ttl, idleTtl: 1800_000, secure, limiter, now });
  const setupExpired = (session: Session) => session.expiresAt.getTime() - ttl + setupTtl <= now();
  const sid = realm.cookieOptions().name;
  const pendingName = sid.replace(/_sid$/, "_pending");

  // The unmodified realm cookie only grants enrollment. A separate MAC proves
  // that this particular token was issued after verification of a TOTP.
  const proof = (token: string) => createHmac("sha256", secret).update("verified:" + token).digest("base64url");
  const verified = (cookie: ReturnType<typeof realm.cookieOptions> & { value: string }) =>
    ({ ...cookie, value: cookie.value + "." + proof(cookie.value) });
  const setupKey = (session: Session) =>
    base32Encode(createHmac("sha256", secret).update("enroll:" + session.id).digest().subarray(0, 20));

  async function login(input: Parameters<typeof realm.login>[0]) {
    // The account snapshot used by realm.login must already have TOTP when
    // a code is submitted. Otherwise an arbitrary code could promote a new user.
    const withCode = !!input.totp;
    if (withCode && !/^\d{6}$/.test(input.totp!)) return null;
    const auth = withCode ? createRealm({ name: "platform", secret, sessionTtl: ttl, idleTtl: 1800_000, secure, limiter, now,
      store: { ...store, async findAccount(id) {
        const account = await store.findAccount(id);
        return account?.totpSecret ? account : null;
      } },
    }) : realm;
    const result = await auth.login(input);
    if (!result.ok) return null;
    return { pending: !withCode, cookie: withCode ? verified(result.cookie) :
      { ...result.cookie, name: pendingName, maxAge: setupTtl / 1000 } };
  }

  async function requireSession(value: string | undefined, pending: boolean) {
    if (!value) return null;
    const token = pending ? value : value.slice(0, -44);
    if (!pending && (!/\.[\w-]{43}$/.test(value) || !timingSafeEqual(Buffer.from(value.slice(-43)), Buffer.from(proof(token))))) return null;
    try {
      const session = await realm.requireSession(token);
      if (!session.accountId || (pending && setupExpired(session))) return null;
      const account = await store.getAccount(session.accountId);
      return account?.status === "active" && !!account.totpSecret !== pending ? session : null;
    } catch (error) {
      if (error instanceof UnauthenticatedError) return null;
      throw error;
    }
  }
  async function enroll(session: Session, code: string) {
    if (setupExpired(session)) throw new UnauthenticatedError();
    const result = await realm.enableTotp(session, setupKey(session), code);
    return verified(result.cookie);
  }
  return { sid, pendingName, login, requireSession, setupKey, enroll,
    logout: (value: string, pending = false) => realm.logout(pending ? value : value.slice(0, -44)) };
}
