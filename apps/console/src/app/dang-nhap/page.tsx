import { requireSession } from "@/lib/session";
import { login } from "../actions";
import { AuthPanel, CodeField } from "../shell";

export default async function Login({ searchParams }: { searchParams: Promise<{ loi?: string }> }) {
  await requireSession("anonymous");
  return <AuthPanel title="Đăng nhập">
    {(await searchParams).loi && <p role="alert" className="notice">Thông tin đăng nhập không đúng. Kiểm tra mật khẩu và mã xác thực hoặc thử lại sau.</p>}
    <form action={login} className="space-y-5">
      <label className="field">Email<input required name="email" type="email" autoComplete="username" maxLength={254} /></label>
      <label className="field">Mật khẩu<input required name="password" type="password" autoComplete="current-password" maxLength={128} /></label>
      <div><CodeField /><p className="mt-2 text-sm text-fg-muted">Nhập 6 chữ số từ ứng dụng xác thực. Để trống nếu chưa thiết lập 2FA.</p></div>
      <button className="action w-full">Đăng nhập</button>
    </form>
  </AuthPanel>;
}
