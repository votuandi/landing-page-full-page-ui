import { checkConnection } from "@solar/db";
import { healthResponse } from "../../../lib/health.ts";
import { getRuntime } from "../../../lib/runtime.ts";

export const dynamic = "force-dynamic";

// Docker probes the loopback address directly. Never serve status on the public console host.
export function GET(request: Request) {
  if (!/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(request.headers.get("host") ?? "")) {
    return new Response(null, { status: 403 });
  }
  return healthResponse({
    db: () => checkConnection(getRuntime().db, { fresh: true }),
    redis: process.env.REDIS_URL ? () => getRuntime().redis!.ping() : undefined,
  });
}
