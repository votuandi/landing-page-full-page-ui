export function config() {
  return { platformDomain: process.env.PLATFORM_DOMAIN!, provider: process.env.DOMAIN_PROVIDER === "cloudflare" ? "cloudflare" as const : "caddy" as const };
}
