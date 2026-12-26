import { SETTING_KEYS } from "@solar/platform";
import { actorEmail } from "@/lib/actor";
import { getRuntime } from "@/lib/runtime";
import { requireSession } from "@/lib/session";
import { Shell } from "../shell";
import { SettingForm } from "./form";
import { settingCopy } from "./copy";

export default async function PlatformSettingsPage() {
  const { session } = await requireSession();
  const [email, { values, versions }] = await Promise.all([actorEmail(session.accountId!), getRuntime().repo.settings.load()]);
  return <Shell current="Cấu hình nền tảng" email={email}>
    <h1>Cấu hình nền tảng</h1>
    <p className="text-fg-muted">Áp dụng cho mọi site. Mỗi nhóm lưu riêng và được ghi vào nhật ký.</p>
    <noscript><p className="notice mt-4">Trang này cần JavaScript để chỉnh sửa.</p></noscript>
    <div className="mt-8 space-y-6">
      {SETTING_KEYS.map(key => <section key={key} data-setting={key} aria-labelledby={"cau-hinh-" + key} className="panel">
        <h2 id={"cau-hinh-" + key}>{settingCopy[key].title}</h2>
        <p className="mb-5 max-w-prose text-sm text-fg-muted">{settingCopy[key].help}</p>
        <SettingForm settingKey={key} initial={values[key]} initialVersion={versions[key]} />
      </section>)}
    </div>
  </Shell>;
}
