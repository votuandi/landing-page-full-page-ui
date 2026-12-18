import { NextResponse, type NextRequest } from "next/server";
import { allowed, clientIp, validHost } from "./lib/access.ts";

export function proxy(request: NextRequest) {
  const h = new Headers(request.headers);
  const host = h.get("host");
  if (!host || !validHost(host, process.env.PLATFORM_DOMAIN) || !allowed(clientIp(h), process.env.CONSOLE_ALLOWED_IPS)) {
    return new NextResponse(null, { status: 403 });
  }
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const dev = process.env.NODE_ENV !== "production";
  const csp = [
    "default-src 'self'",
    "script-src 'self' 'nonce-" + nonce + "' 'strict-dynamic'" + (dev ? " 'unsafe-eval'" : ""),
    "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "connect-src 'self'" + (dev ? " ws:" : ""),
    "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'",
  ].join("; ");
  h.set("x-forwarded-host", host);
  h.set("Content-Security-Policy", csp);
  h.set("x-nonce", nonce);
  const response = NextResponse.next({ request: { headers: h } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = { matcher: ["/((?!api/health/?$).*)"] };
