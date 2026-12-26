import { FEATURES, isFeature, PLAN_IDS, TRIAL_DAYS } from "@solar/plans";
import { z } from "zod";

const offer = z.strictObject({
  monthlyPrice: z.number().int().min(0).max(10_000_000).nullable(),
  affiliateUrl: z.url({ protocol: /^https$/, error: "Đường dẫn phải bắt đầu bằng https://" }).max(500).optional(),
});

/** Every platform setting (D19). Keys missing here are ignored when read and refused when written. */
export const SETTINGS = {
  "features.disabled": {
    schema: z.array(z.enum(FEATURES)).max(FEATURES.length).transform(names => [...new Set(names)].sort()),
    default: [],
  },
  "cms.maintenance": {
    schema: z.strictObject({ enabled: z.boolean(), message: z.string().trim().min(1).max(300).optional() }),
    default: { enabled: false },
  },
  "site.defaults": {
    schema: z.strictObject({ trialDays: z.number().int().min(1).max(90), planId: z.enum(PLAN_IDS) }),
    default: { trialDays: TRIAL_DAYS, planId: "basic" },
  },
  "email.offers": {
    schema: z.strictObject({ zoho: offer, google: offer, setupFee: z.number().int().min(0).max(100_000_000).nullable() }),
    default: { zoho: { monthlyPrice: null }, google: { monthlyPrice: null }, setupFee: null },
  },
  "ops.alerts": {
    schema: z.strictObject({
      emails: z.array(z.string().trim().toLowerCase().max(254).pipe(z.email("Email không hợp lệ"))).max(10),
      telegramChatId: z.string().trim().max(33)
        .regex(/^(-?\d{5,20}|@[A-Za-z0-9_]{5,32})$/, "Nhập ID dạng số (nhóm bắt đầu bằng dấu -) hoặc @tên_kênh").optional(),
    }),
    default: { emails: [] },
  },
} as const satisfies Record<string, { schema: z.ZodType; default: unknown }>;

export type SettingKey = keyof typeof SETTINGS;
export type PlatformSettings = { [K in SettingKey]: z.output<typeof SETTINGS[K]["schema"]> };
export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];
export const isSettingKey = (key: unknown): key is SettingKey => typeof key === "string" && Object.hasOwn(SETTINGS, key);

export const MAINTENANCE_MESSAGE = "CMS đang bảo trì nên tạm thời chỉ xem được. Vui lòng thử lại sau.";

export type ParsedSetting<K extends SettingKey = SettingKey> =
  { ok: true; value: PlatformSettings[K] } | { ok: false; errors: Record<string, string> };

/** Validates one setting before it is written; `errors` maps a dotted field path ("" = whole value) to a message. */
export function parseSetting<K extends SettingKey>(key: K, raw: unknown): ParsedSetting<K> {
  const parsed = SETTINGS[key].schema.safeParse(raw, { error: z.locales.vi().localeError });
  if (parsed.success) return { ok: true, value: parsed.data as PlatformSettings[K] };
  const errors: Record<string, string> = {};
  for (const issue of parsed.error.issues) errors[issue.path.join(".")] ??= issue.message;
  return { ok: false, errors };
}

/** Stored rows → every known setting. A bad row falls back to its default instead of breaking the page that reads it. */
export function readSettings(rows: readonly { key: string; value: unknown }[]): PlatformSettings {
  const settings: Record<string, unknown> = {};
  for (const key of SETTING_KEYS) settings[key] = structuredClone(SETTINGS[key].default);
  const unknown: string[] = [];
  for (const { key, value } of rows) {
    if (!isSettingKey(key)) { unknown.push(key); continue; }
    // A feature removed from the code must not re-enable the other features switched off next to it.
    const raw = key === "features.disabled" && Array.isArray(value) ? value.filter(name => typeof name === "string" && isFeature(name)) : value;
    const parsed = SETTINGS[key].schema.safeParse(raw);
    if (parsed.success) settings[key] = parsed.data;
    else console.error("[platform] cấu hình lưu không hợp lệ, dùng mặc định", { key });
  }
  if (unknown.length) console.warn("[platform] bỏ qua cấu hình không có trong code", { keys: unknown });
  return settings as PlatformSettings;
}
