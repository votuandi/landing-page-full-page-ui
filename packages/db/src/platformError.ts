const messages = {
  missing: "Không tìm thấy dữ liệu. Hãy tải lại danh sách.",
  stale: "Dữ liệu vừa được người khác thay đổi. Hãy kiểm tra lại rồi lưu.",
  reason: "Hãy nhập lý do, tối đa 500 ký tự.",
  expired: "Gói đã quá hạn hơn 7 ngày. Hãy gia hạn trước khi kích hoạt lại.",
  invalid: "Subdomain cần 3–63 ký tự gồm chữ thường không dấu, số, dấu gạch ngang và không thuộc danh sách dành riêng.",
  duplicate: "Subdomain đã được sử dụng hoặc đang chuyển hướng cho một site khác.",
  unchanged: "Subdomain mới trùng với subdomain hiện tại.",
  plan: "Kiểm tra lại gói, tính năng thêm và ngày hết hạn.",
  override: "Kiểm tra lại lý do (bắt buộc, tối đa 500 ký tự), mức cộng thêm và ngày hết hạn từ hôm nay trở đi.",
  permission: "Danh sách quyền không hợp lệ. Hãy tải lại trang.",
  profile: "Kiểm tra lại tên công ty, người liên hệ, email, số điện thoại và mã số thuế.",
  hasSites: "Customer vẫn còn site. Hãy gỡ hoặc chuyển hết site trước khi xóa.",
  account: "Kiểm tra lại họ tên, email hoặc số điện thoại Việt Nam và vai trò.",
  accountDuplicate: "Email hoặc số điện thoại này đã có tài khoản trong site.",
  accountClient: "Email hoặc số điện thoại này là tài khoản khách hàng của site. Chủ site có thể chuyển thành nhân viên trong CMS.",
  accountLimit: "Site đã dùng hết số tài khoản của gói. Hãy nâng gói trước khi tạo thêm.",
  accountState: "Trạng thái tài khoản không phù hợp với thao tác này. Hãy tải lại danh sách.",
  lastOwner: "Site phải còn ít nhất một chủ sở hữu đang hoạt động. Hãy tạo hoặc chuyển quyền chủ sở hữu trước.",
  siteInactive: "Site đang tạm ngưng nên chưa cấp được link hay mật khẩu. Hãy kích hoạt lại site trước.",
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
