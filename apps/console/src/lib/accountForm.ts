import { randomBytes } from "node:crypto";
import { parseLoginId } from "@solar/auth";

/** Null when a value is not allowed. Usernames are only created together with a site (D21). */
export function accountInput(form: FormData) {
  const field = (name: string) => { const value = form.get(name); return typeof value === "string" ? value.trim() : ""; };
  const name = field("name"), role = field("role");
  if (!name || name.length > 100 || role !== "owner" && role !== "admin") return null;
  try {
    const { kind, value } = parseLoginId(field("identifier"));
    return kind === "username" ? null : { name, role, loginId: { kind, value } } as const;
  } catch { return null; }
}

// 32 symbols without l, o, 0 and 1: people retype this from a chat message, and 5 bits per byte keeps it unbiased.
const ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";
export const temporaryPassword = () => Array.from(randomBytes(16), byte => ALPHABET[byte & 31]).join("");

export const cmsOrigin = (platformDomain: string, { production = process.env.NODE_ENV === "production", port = process.env.ADMIN_PUBLIC_PORT }:
  { production?: boolean; port?: string } = {}) => (slug: string) =>
  production ? `https://${slug}.admin.${platformDomain}` : `http://${slug}.admin.${platformDomain}${port ? ":" + port : ""}`;
