import { requireSession } from "@/lib/session";
import { getRuntime } from "@/lib/runtime";
import { enroll, logout } from "../actions";
import { AuthPanel, CodeField } from "../shell";

export default async function Setup({ searchParams }: { searchParams: Promise<{ loi?: string }> }) {
  const { session } = await requireSession("pending");
  return <AuthPanel title="Thiết lập xác thực hai bước">
    <p className="mb-5 text-sm text-fg-muted">Thêm tài khoản bằng khóa dưới đây trong ứng dụng xác thực. Nhập mã 6 chữ số để hoàn tất trong vòng 10 phút.</p>
    <label className="field">Khóa thiết lập<input readOnly className="select-all" value={getRuntime().auth.setupKey(session)} /></label>
    <form action={enroll} className="mt-5 space-y-5">
      <CodeField required />
      {(await searchParams).loi && <p role="alert" className="notice">Mã không hợp lệ. Hãy thử lại với mã mới.</p>}
      <button className="action w-full">Xác nhận</button>
    </form>
    <form action={logout} className="mt-2 text-center"><button className="quiet">Đăng xuất</button></form>
  </AuthPanel>;
}
