const messages = {
  missing: "Không tìm thấy dữ liệu. Hãy tải lại danh sách.",
  stale: "Dữ liệu vừa được người khác thay đổi. Hãy kiểm tra lại rồi lưu.",
  reason: "Hãy nhập lý do, tối đa 500 ký tự.",
  expired: "Gói đã quá hạn hơn 7 ngày. Hãy gia hạn trước khi kích hoạt lại.",
  invalid: "Subdomain cần 3–63 ký tự gồm chữ thường không dấu, số, dấu gạch ngang và không thuộc danh sách dành riêng.",
  duplicate: "Subdomain đã được sử dụng hoặc đang chuyển hướng cho một site khác.",
  unchanged: "Subdomain mới trùng với subdomain hiện tại.",
  plan: "Kiểm tra lại gói, tính năng thêm và ngày hết hạn.",
  profile: "Kiểm tra lại tên công ty, người liên hệ, email, số điện thoại và mã số thuế.",
  hasSites: "Customer vẫn còn site. Hãy gỡ hoặc chuyển hết site trước khi xóa.",
};
export type PlatformErrorCode = keyof typeof messages;

/** Expected console failures; `code` is safe in a URL and `message` is safe to show. */
export class PlatformError extends Error {
  override name = "PlatformError";
  constructor(readonly code: PlatformErrorCode) { super(messages[code]); }
}
/** Next bundles this module more than once while the console keeps one repository on globalThis, so instanceof can miss. */
export const platformErrorCode = (error: unknown) =>
  error instanceof Error && error.name === "PlatformError" ? (error as PlatformError).code : undefined;
/** Text for a code read back from a URL. */
export const platformErrorText = (code: unknown) =>
  typeof code === "string" && Object.hasOwn(messages, code) ? messages[code as PlatformErrorCode] : undefined;
