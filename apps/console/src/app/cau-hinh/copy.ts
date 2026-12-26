import type { SettingKey } from "@solar/platform";

const offer = { monthlyPrice: "Giá tham khảo (đ/người/tháng)", affiliateUrl: "Link đối tác" };

type Copy = { title: string; help: string; labels?: Record<string, string> };
export const settingCopy: Record<SettingKey, Copy> = {
  "features.disabled": {
    title: "Tắt khẩn cấp tính năng",
    help: "Gạt công tắc để tắt tính năng trên mọi site, kể cả site đang trả phí hoặc được bật riêng. Dùng khi tính năng gặp lỗi. Dữ liệu của site được giữ nguyên.",
  },
  "cms.maintenance": {
    title: "Bảo trì CMS",
    help: "Khi bật, người dùng CMS vẫn đăng nhập và xem được nhưng không lưu được thay đổi. Website của khách và trang quản trị này vẫn chạy bình thường.",
    labels: { enabled: "Bật chế độ bảo trì", message: "Thông báo cho người dùng" },
  },
  "site.defaults": {
    title: "Mặc định khi tạo site",
    help: "Số ngày dùng thử áp dụng cho mọi site đang dùng thử, tính từ ngày tạo. Giảm số ngày có thể làm một số site hết hạn dùng thử ngay. Gói mặc định chưa có hiệu lực cho tới khi có màn hình tạo site.",
    labels: { trialDays: "Số ngày dùng thử", planId: "Gói mặc định" },
  },
  "email.offers": {
    title: "Email theo tên miền",
    help: "Giá tham khảo và link đăng ký qua đối tác để giới thiệu cho khách cần email theo tên miền riêng. Các giá trị này được lưu trước, CMS chưa hiển thị cho khách.",
    labels: {
      zoho: "Zoho Mail", google: "Google Workspace", setupFee: "Phí cài đặt hộ (đ)",
      "*.monthlyPrice": offer.monthlyPrice, "*.affiliateUrl": offer.affiliateUrl,
    },
  },
  "ops.alerts": {
    title: "Kênh cảnh báo vận hành",
    help: "Email nhận cảnh báo khi tên miền của khách gặp lỗi. Nếu để trống, cảnh báo được gửi tới mọi super admin đang hoạt động. Telegram chat ID được lưu để dùng khi có kênh Telegram.",
    labels: { emails: "Email nhận cảnh báo", "emails.*": "Email", telegramChatId: "Telegram chat ID" },
  },
};

/** Names the field of a server error: "zoho.affiliateUrl" → "Zoho Mail, Link đối tác". */
export function fieldName(key: SettingKey, path: string) {
  const { labels = {} } = settingCopy[key], parts = path.split(".");
  return parts.map((part, i) => labels[parts.slice(0, i + 1).join(".")] ?? labels["*." + part] ?? (/^\d+$/.test(part) ? "mục " + (Number(part) + 1) : undefined))
    .filter(Boolean).join(", ");
}
