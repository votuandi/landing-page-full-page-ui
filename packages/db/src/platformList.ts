export const PAGE_SIZE = 25;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === "string" && uuid.test(value);

/** Prisma passes LIKE metacharacters through, so user text has to be escaped to match literally. */
export const likeText = (value: string) => value.replace(/[\\%_]/g, "\\$&");

/** Clamps any requested page to one that exists. */
export function pageOf(requested: number | undefined, total: number) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Math.trunc(requested || 1)));
  return { page, pages, total, skip: (page - 1) * PAGE_SIZE };
}
