export const siteStatus = { trial: "Dùng thử", active: "Hoạt động", suspended: "Tạm ngưng" } as const;
/** `active` means DNS points here and TLS answers (D21 §4), so the domain status is the SSL status. */
export const sslStatus = { pending: "Chờ xác minh", verified: "Đang cấp SSL", active: "SSL hoạt động", error: "Lỗi tên miền hoặc SSL", removed: "Đã gỡ" } as const;
