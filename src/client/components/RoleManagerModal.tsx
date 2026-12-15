import { useEffect, useState, type FormEvent } from 'react';
import {
  Briefcase,
  Loader2,
  PackageCheck,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {
  DEPARTMENTS,
  ROLE_LABELS,
  USER_ROLES,
  type UserRole,
  type UserRoleRecord,
} from '../../shared/schema';

const ROLE_META: Record<
  UserRole,
  {
    label: string;
    desc: string;
    badgeClass: string;
    activeCardClass: string;
    icon: typeof ShieldCheck;
  }
> = {
  admin: {
    label: 'Admin',
    desc: 'Quyền cao nhất: xem tất cả đơn, cập nhật trạng thái/mã vận đơn và phân quyền.',
    badgeClass: 'bg-orange-100 text-[#D4581F] border-orange-200',
    activeCardClass: 'border-[#E86F33] bg-orange-50/70 text-[#D4581F]',
    icon: ShieldCheck,
  },
  warehouse: {
    label: 'Kho',
    desc: 'Xem tất cả đơn, cập nhật trạng thái xử lý, mã vận đơn và ghi chú kho.',
    badgeClass: 'bg-sky-100 text-sky-800 border-sky-200',
    activeCardClass: 'border-sky-500 bg-sky-50 text-sky-800',
    icon: PackageCheck,
  },
  manager: {
    label: 'Trưởng phòng',
    desc: 'Xem toàn bộ đơn và danh sách nhân viên thuộc phòng ban được gán (không chỉnh sửa).',
    badgeClass: 'bg-purple-100 text-purple-800 border-purple-200',
    activeCardClass: 'border-purple-500 bg-purple-50 text-purple-800',
    icon: Briefcase,
  },
  staff: {
    label: 'Nhân viên',
    desc: 'Chỉ xem được các đơn do chính email đó tạo.',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    activeCardClass: 'border-slate-500 bg-slate-100 text-slate-800',
    icon: User,
  },
};

interface RoleManagerModalProps {
  open: boolean;
  onClose: () => void;
}

export function RoleManagerModal({ open, onClose }: RoleManagerModalProps) {
  const [superAdmins, setSuperAdmins] = useState<string[]>([]);
  const [users, setUsers] = useState<UserRoleRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<UserRole>('warehouse');
  const [department, setDepartment] = useState<string>(DEPARTMENTS[0]);
  const [saving, setSaving] = useState(false);

  const [filterTab, setFilterTab] = useState<'all' | UserRole>('all');
  const [rolePage, setRolePage] = useState(1);
  const ROLE_PAGE_SIZE = 8;

  async function loadUsers() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/users');
      const data = (await res.json()) as {
        superAdmins?: string[];
        users?: UserRoleRecord[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Không tải được danh sách phân quyền');
      setSuperAdmins(data.superAdmins ?? []);
      setUsers(data.users ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi tải danh sách phân quyền');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (open) {
      setSuccessMsg(null);
      loadUsers();
    }
  }, [open]);

  if (!open) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) return;

    const sendDepartment =
      role === 'manager' || role === 'staff' ? department : '';

    setSaving(true);
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: cleanEmail,
          displayName: displayName.trim(),
          role,
          department: sendDepartment,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Không thể lưu phân quyền');

      setSuccessMsg(`Đã cấp quyền "${ROLE_LABELS[role]}" cho ${cleanEmail}`);
      setEmail('');
      setDisplayName('');
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi lưu phân quyền');
    } finally {
      setSaving(false);
    }
  }

  function handleStartEdit(u: UserRoleRecord) {
    setEmail(u.email);
    setDisplayName(u.display_name || '');
    setRole(u.role);
    setDepartment(u.department || DEPARTMENTS[0]);
    setError(null);
    setSuccessMsg(null);
  }

  async function handleDelete(targetEmail: string) {
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(targetEmail)}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Không thể xóa phân quyền');
      setSuccessMsg(`Đã thu hồi quyền của ${targetEmail} (tài khoản này sẽ không đăng nhập được nữa).`);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi xóa phân quyền');
    }
  }

  const filteredUsers =
    filterTab === 'all' ? users : users.filter((u) => u.role === filterTab);

  const visibleSuperAdmins =
    filterTab === 'all' || filterTab === 'admin' ? superAdmins : [];

  type CombinedItem =
    | { kind: 'super'; email: string }
    | { kind: 'user'; user: UserRoleRecord };

  const combinedList: CombinedItem[] = [
    ...visibleSuperAdmins.map((sa) => ({ kind: 'super' as const, email: sa })),
    ...filteredUsers.map((u) => ({ kind: 'user' as const, user: u })),
  ];
  const roleTotalPages = Math.max(1, Math.ceil(combinedList.length / ROLE_PAGE_SIZE));
  const safeRolePage = Math.min(rolePage, roleTotalPages);
  const pagedRoleItems = combinedList.slice(
    (safeRolePage - 1) * ROLE_PAGE_SIZE,
    safeRolePage * ROLE_PAGE_SIZE
  );

  const countsByRole: Record<UserRole, number> = {
    admin: superAdmins.length + users.filter((u) => u.role === 'admin').length,
    warehouse: users.filter((u) => u.role === 'warehouse').length,
    manager: users.filter((u) => u.role === 'manager').length,
    staff: users.filter((u) => u.role === 'staff').length,
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-2.5 sm:p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3.5 sm:px-6 sm:py-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Phân quyền tài khoản</h2>
            <p className="text-xs text-slate-500">
              Gán vai trò Admin, Kho, Trưởng phòng hoặc Nhân viên theo từng Gmail
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5 p-4 sm:p-6">
          {/* Form thêm / cập nhật quyền */}
          <form
            onSubmit={handleSubmit}
            className="space-y-3.5 rounded-xl border border-slate-200 bg-slate-50/70 p-4"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Email Google <span className="text-red-500">*</span>
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="tennhanvien@gmail.com"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#E86F33] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Tên hiển thị (tùy chọn)
                </label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Ví dụ: Anh Minh - Kho"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#E86F33] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">Chọn vai trò</label>
              <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {USER_ROLES.map((r) => {
                  const meta = ROLE_META[r];
                  const Icon = meta.icon;
                  const active = role === r;
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setRole(r)}
                      className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                        active
                          ? meta.activeCardClass
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      {meta.label}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-xs text-slate-500">{ROLE_META[role].desc}</p>
            </div>

            {(role === 'manager' || role === 'staff') && (
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Phòng ban {role === 'manager' ? <span className="text-red-500">*</span> : '(tùy chọn)'}
                </label>
                <select
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#E86F33] focus:outline-none sm:max-w-xs"
                >
                  {role === 'staff' && <option value="">-- Không gán phòng cụ thể --</option>}
                  {DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#E86F33] px-4 py-2 text-sm font-semibold text-white shadow-2xs transition hover:bg-[#D4581F] disabled:opacity-60"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                Lưu phân quyền
              </button>
            </div>
          </form>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}
          {successMsg && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
              {successMsg}
            </div>
          )}

          {/* Tab lọc danh sách tài khoản */}
          <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2.5">
            <button
              type="button"
              onClick={() => {
                setFilterTab('all');
                setRolePage(1);
              }}
              className={`cursor-pointer rounded-full px-3 py-1 text-xs font-semibold transition ${
                filterTab === 'all'
                  ? 'bg-slate-800 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Tất cả ({superAdmins.length + users.length})
            </button>
            {USER_ROLES.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  setFilterTab(r);
                  setRolePage(1);
                }}
                className={`cursor-pointer rounded-full px-3 py-1 text-xs font-semibold transition ${
                  filterTab === r
                    ? 'bg-[#E86F33] text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {ROLE_LABELS[r]} ({countsByRole[r]})
              </button>
            ))}
          </div>

          {/* Danh sách tài khoản đã phân quyền */}
          {loading ? (
            <div className="py-8 text-center">
              <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#E86F33]" />
            </div>
          ) : (
            <>
              <div className="space-y-2">
                {pagedRoleItems.map((entry) => {
                  if (entry.kind === 'super') {
                    return (
                      <div
                        key={entry.email}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-orange-200 bg-orange-50/60 px-3.5 py-2.5 text-sm"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-slate-900">{entry.email}</div>
                          <div className="text-[11px] text-slate-500">Cấu hình mặc định hệ thống</div>
                        </div>
                        <span className="shrink-0 rounded-full border border-orange-200 bg-orange-100 px-2.5 py-0.5 text-xs font-semibold text-[#D4581F]">
                          Admin mặc định
                        </span>
                      </div>
                    );
                  }
                  const u = entry.user;
                  const meta = ROLE_META[u.role];
                  return (
                    <div
                      key={u.email}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-semibold text-slate-900">
                            {u.display_name ? `${u.display_name} (${u.email})` : u.email}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                          >
                            {meta.label}
                          </span>
                          {u.department && (
                            <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                              {u.department}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleStartEdit(u)}
                          className="cursor-pointer rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                          title="Sửa quyền"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(u.email)}
                          className="cursor-pointer rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          title="Xóa phân quyền"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}

                {combinedList.length === 0 && (
                  <p className="py-6 text-center text-xs text-slate-500">
                    Chưa có tài khoản nào trong nhóm này. (Chỉ các Gmail được Admin hoặc Trưởng phòng thêm mới được phép đăng nhập.)
                  </p>
                )}
              </div>

              {roleTotalPages > 1 && (
                <div className="flex items-center justify-between border-t border-slate-200 pt-3 text-xs text-slate-600">
                  <span>
                    Trang {safeRolePage} / {roleTotalPages} ({combinedList.length} tài khoản)
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      disabled={safeRolePage <= 1}
                      onClick={() => setRolePage((p) => Math.max(1, p - 1))}
                      className="cursor-pointer rounded-md border border-slate-300 px-2.5 py-1 font-medium hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Trước
                    </button>
                    <button
                      type="button"
                      disabled={safeRolePage >= roleTotalPages}
                      onClick={() => setRolePage((p) => Math.min(roleTotalPages, p + 1))}
                      className="cursor-pointer rounded-md border border-slate-300 px-2.5 py-1 font-medium hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Sau
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
