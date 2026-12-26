import { requireSession } from "@/lib/session";
import { getRuntime } from "@/lib/runtime";
import { changeAdmin, createAdmin } from "../actions";
import { Shell } from "../shell";

function Confirm({ id, email, lock }: { id: string; email: string; lock?: boolean }) {
  return <details className="inline-block align-top">
    <summary className="quiet">{lock ? "Khóa" : "Đặt lại 2FA"}</summary>
    <form action={changeAdmin} className="mb-3 space-y-3 rounded-button bg-bg-sun p-3">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="operation" value={lock ? "lock" : "resetTotp"} />
      <p className="break-all">{lock ? "Khóa tài khoản" : "Yêu cầu thiết lập lại 2FA cho"} {email}? Mọi phiên sẽ kết thúc.</p>
      <button className="action">Xác nhận</button>
    </form>
  </details>;
}

export default async function Admins({ searchParams }: { searchParams: Promise<{ loi?: string; ok?: string }> }) {
  const { session } = await requireSession();
  const rows = await getRuntime().repo.platformAdmin.findMany({
    select: { id: true, email: true, name: true, status: true }, orderBy: { email: "asc" },
  });
  const { loi, ok } = await searchParams;
  return <Shell current="Super admin" email={rows.find(row => row.id === session.accountId)!.email}>
    <h1>Super admin</h1>
    {loi && <p role="alert" className="notice">{loi === "mat-khau" ? "Hãy chọn mật khẩu mạnh từ 10 đến 128 ký tự." :
      loi === "them" ? "Không thể thêm tài khoản. Kiểm tra họ tên và email chưa sử dụng." : "Không thể cập nhật. Hãy tải lại danh sách."}</p>}
    {ok && <p role="status" className="mb-4 rounded-button bg-bg-tint p-3 text-primary">Đã cập nhật danh sách super admin.</p>}
    <section className="panel">
      <h2>Tạo tài khoản</h2>
      <form action={createAdmin} className="grid gap-4 sm:grid-cols-2">
        <label className="field">Họ tên<input name="name" autoComplete="off" required maxLength={120} /></label>
        <label className="field">Email<input type="email" name="email" autoComplete="off" required maxLength={254} /></label>
        <label className="field">Mật khẩu<input type="password" name="password" autoComplete="new-password" minLength={10} maxLength={128} required /></label>
        <button className="action self-end">Thêm super admin</button>
      </form>
      <p className="mt-3 text-sm text-fg-muted">Mật khẩu cần ít nhất 10 ký tự. Người dùng sẽ thiết lập 2FA khi đăng nhập lần đầu.</p>
    </section>
    <table className="mt-8 w-full table-fixed text-left text-sm">
      <caption className="mb-3 text-left text-lg font-semibold">Danh sách tài khoản</caption>
      <thead className="sr-only sm:not-sr-only"><tr><th className="w-1/2">Tài khoản</th><th className="w-1/5">Trạng thái</th><th>Thao tác</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id} className="block border-t border-line/15 py-4 sm:table-row">
        <th scope="row" className="block break-all sm:table-cell sm:py-4 sm:pr-4">{row.name}
          <span className="block font-normal text-fg-muted">{row.email}</span>
        </th>
        <td className="block py-2 sm:table-cell">{row.status === "active" ? "Hoạt động" : row.status === "locked" ? "Đã khóa" : "Đã vô hiệu hóa"}</td>
        <td className="block sm:table-cell">{row.id === session.accountId ? "Bạn" : row.status === "active" &&
          <div className="flex flex-wrap gap-x-4" key={ok}>
            <Confirm id={row.id} email={row.email} /><Confirm id={row.id} email={row.email} lock />
          </div>}</td>
      </tr>)}</tbody>
    </table>
  </Shell>;
}
