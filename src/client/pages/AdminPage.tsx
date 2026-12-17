import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FilterX,
  Loader2,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Truck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  canViewShippingFee,
  canViewShippingFeeTotal,
  DEPARTMENTS,
  formatDateTimeVn,
  formatDateVn,
  formatFileSize,
  formatVnd,
  getDefaultCarrierByDepartment,
  getTotalQuantity,
  isMarketplaceChannel,
  isMissingTrackingCode,
  isShippingFeeBlocked,
  isShippingFeeMissing,
  isTrackingCodeRequired,
  parseStoredItems,
  REQUEST_STATUSES,
  ROLE_LABELS,
  SALES_CHANNELS,
  SHIPPING_CARRIERS,
  SHIPPING_FEE_REQUIRED_MESSAGE,
  SHIPPING_LABEL_KIND,
  STATUS_LABELS,
  TRACKING_CODE_REQUIRED_MESSAGE,
  type AttachmentRecord,
  type AuthUser,
  type DepartmentStaffSummary,
  type PackingRequestRecord,
  type RequestStats,
  type RequestStatus,
} from '../../shared/schema';
import { GoogleLoginCard } from '../components/GoogleLoginCard';
import { RoleManagerModal } from '../components/RoleManagerModal';
import { SettingsMenu } from '../components/SettingsMenu';
import { useLivePolling } from '../utils/livePolling';
import { formatDigitsWithDots } from '../utils/number';

const NEW_ORDER_HIGHLIGHT_MS = 20_000;

const STATUS_BADGE_CLASSES: Record<RequestStatus, string> = {
  pending: 'bg-amber-100 text-amber-800 border-amber-200',
  packing: 'bg-blue-100 text-blue-800 border-blue-200',
  shipped: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  cancelled: 'bg-slate-100 text-slate-600 border-slate-200',
};

/** Nhãn kênh bán; đơn sàn màu tím để kho nhận ra ngay. */
function SalesChannelBadge({ channel, className = '' }: { channel: string; className?: string }) {
  return (
    <span
      className={`inline-flex rounded border px-1.5 py-0.5 text-[11px] font-semibold ${
        isMarketplaceChannel(channel)
          ? 'border-violet-200 bg-violet-50 text-violet-800'
          : 'border-slate-200 bg-slate-100 text-slate-600'
      } ${className}`}
    >
      {channel}
    </span>
  );
}

function NewOrderBadge() {
  return (
    <span className="ml-2 inline-flex rounded bg-[#E86F33] px-1.5 py-0.5 text-[11px] font-semibold text-white">
      Mới
    </span>
  );
}

/** Phí cước trong danh sách; server không trả trường này cho Nhân viên nên sẽ không hiện. */
function ShippingFeeText({ item }: { item: PackingRequestRecord }) {
  if (item.shipping_fee === undefined) return null;
  if (item.shipping_fee !== null) {
    return (
      <span className="text-xs font-medium text-slate-500">
        Cước: {formatVnd(item.shipping_fee)}
      </span>
    );
  }
  return isShippingFeeMissing(item) ? (
    <span className="text-xs font-medium text-amber-700">Chưa nhập cước</span>
  ) : null;
}

/** Hàng hóa kèm số lượng; đơn cũ chưa tách số lượng thì hiện nguyên văn từng dòng. */
function RequestItems({ request }: { request: PackingRequestRecord }) {
  const items = parseStoredItems(request.items_json);
  if (!items) {
    return (
      <ol className="mt-2 list-decimal space-y-1 rounded-xl border border-orange-100 bg-orange-50/40 py-3 pl-8 pr-4 text-sm text-slate-900">
        {request.items_text
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line, idx) => (
            <li key={idx}>{line}</li>
          ))}
      </ol>
    );
  }
  return (
    <table className="mt-2 w-full overflow-hidden rounded-xl bg-orange-50/40 text-sm text-slate-900">
      <thead className="text-left text-xs text-slate-500">
        <tr>
          <th className="px-4 py-2 font-medium">Tên hàng</th>
          <th className="w-24 px-4 py-2 text-right font-medium">Số lượng</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-orange-100 border-y border-orange-100">
        {items.map((item, idx) => (
          <tr key={idx}>
            <td className="break-words px-4 py-2">
              {idx + 1}. {item.name}
            </td>
            <td className="px-4 py-2 text-right font-semibold">{item.quantity}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="font-bold">
          <td className="px-4 py-2">Tổng số lượng</td>
          <td className="px-4 py-2 text-right">{getTotalQuantity(items)}</td>
        </tr>
      </tfoot>
    </table>
  );
}

export function AdminPage() {
  const [searchParams, setSearchParams] = useSearchParams();

  const [authState, setAuthState] = useState<'checking' | 'unauthenticated' | 'authenticated'>('checking');
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);

  // Role Manager modal (Admin) & Department Staff modal (Manager)
  const [showRoleModal, setShowRoleModal] = useState(false);
  const [showStaffModal, setShowStaffModal] = useState(false);
  const [deptStaff, setDeptStaff] = useState<DepartmentStaffSummary[]>([]);
  const [deptStaffLoading, setDeptStaffLoading] = useState(false);
  const [deptStaffError, setDeptStaffError] = useState<string | null>(null);
  const [deptStaffSuccess, setDeptStaffSuccess] = useState<string | null>(null);
  const [newStaffEmail, setNewStaffEmail] = useState('');
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffDept, setNewStaffDept] = useState<string>(DEPARTMENTS[0]);
  const [savingStaff, setSavingStaff] = useState(false);

  const [testingTelegram, setTestingTelegram] = useState(false);
  const [telegramAlert, setTelegramAlert] = useState<{ ok: boolean; text: string } | null>(null);
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [department, setDepartment] = useState('');
  const [salesChannel, setSalesChannel] = useState('');
  const [status, setStatus] = useState('');
  const [createdByEmailFilter, setCreatedByEmailFilter] = useState('');
  const [dateField, setDateField] = useState<'created_at' | 'desired_delivery_date'>('created_at');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [staffPage, setStaffPage] = useState(1);
  const STAFF_PAGE_SIZE = 8;

  const [items, setItems] = useState<PackingRequestRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<RequestStats>({
    totalCount: 0,
    pendingCount: 0,
    packingCount: 0,
    shippedCount: 0,
    cancelledCount: 0,
    totalCod: 0,
  });
  const [loading, setLoading] = useState(true);
  const [newOrderIds, setNewOrderIds] = useState<ReadonlySet<string>>(new Set());
  const listVersionRef = useRef('');
  const fetchSeqRef = useRef(0);
  const [error, setError] = useState<string | null>(null);

  // Detail modal state
  const [selectedId, setSelectedId] = useState<string | null>(() => searchParams.get('id'));
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailRequest, setDetailRequest] = useState<PackingRequestRecord | null>(null);
  const [detailAttachments, setDetailAttachments] = useState<AttachmentRecord[]>([]);
  const [editStatus, setEditStatus] = useState<RequestStatus>('pending');
  const [editShippingCarrier, setEditShippingCarrier] = useState('');
  const [editTrackingCode, setEditTrackingCode] = useState('');
  const [editShippingFee, setEditShippingFee] = useState('');
  const [shippingFeeError, setShippingFeeError] = useState(false);
  const [editAdminNote, setEditAdminNote] = useState('');
  const [copiedTracking, setCopiedTracking] = useState(false);
  const [savingDetail, setSavingDetail] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [trackingCodeError, setTrackingCodeError] = useState(false);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQ(q);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/admin/me')
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 401) {
          setAuthState('unauthenticated');
          return;
        }
        const data = (await res.json().catch(() => null)) as {
          user?: AuthUser;
          email?: string;
          error?: string;
        } | null;
        if (res.ok && data?.user) {
          setAuthUser(data.user);
          setAuthState('authenticated');
        } else {
          setError(data?.error || 'Không thể kiểm tra trạng thái đăng nhập');
          setAuthState('unauthenticated');
        }
      })
      .catch(() => {
        if (!cancelled) setAuthState('unauthenticated');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const buildFilterQuery = useCallback(() => {
    const params = new URLSearchParams();
    if (debouncedQ) params.set('q', debouncedQ);
    if (department) params.set('department', department);
    if (status) params.set('status', status);
    if (salesChannel) params.set('salesChannel', salesChannel);
    if (createdByEmailFilter) params.set('createdByEmail', createdByEmailFilter);
    if (dateFrom) params.set('dateFrom', dateFrom);
    if (dateTo) params.set('dateTo', dateTo);
    params.set('dateField', dateField);
    return params;
  }, [debouncedQ, department, status, salesChannel, createdByEmailFilter, dateFrom, dateTo, dateField]);

  /** silent: cập nhật ngầm, không hiện vòng xoay và đánh dấu các đơn vừa có thêm. */
  const fetchRequests = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    if (authState !== 'authenticated') return;
    const seq = ++fetchSeqRef.current;
    // Đã có lượt tải mới hơn (vd. vừa đổi bộ lọc) thì bỏ kết quả cũ
    const isStale = () => seq !== fetchSeqRef.current;
    if (!silent) setLoading(true);
    setError(null);
    try {
      const params = buildFilterQuery();
      params.set('page', String(page));
      params.set('pageSize', String(pageSize));
      const res = await fetch(`/api/admin/requests?${params.toString()}`);
      if (res.status === 401) {
        setAuthState('unauthenticated');
        return;
      }
      const data = (await res.json()) as {
        version?: string;
        items?: PackingRequestRecord[];
        total?: number;
        stats?: RequestStats;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Không thể tải danh sách yêu cầu');
      }
      if (isStale()) return;
      const previousVersion = listVersionRef.current;
      if (silent && previousVersion) {
        const added = (data.items ?? []).filter((i) => i.created_at > previousVersion);
        if (added.length > 0) {
          setNewOrderIds((prev) => new Set([...prev, ...added.map((i) => i.id)]));
        }
      }
      listVersionRef.current = data.version ?? '';
      setItems(data.items ?? []);
      setTotal(data.total ?? 0);
      if (data.stats) setStats(data.stats);
    } catch (err) {
      if (!isStale()) setError(err instanceof Error ? err.message : 'Lỗi kết nối máy chủ');
    } finally {
      if (!isStale()) setLoading(false);
    }
  }, [authState, buildFilterQuery, page, pageSize]);

  useLivePolling(authState === 'authenticated', async () => {
    const res = await fetch('/api/admin/requests-version');
    if (res.status === 401) {
      setAuthState('unauthenticated');
      return;
    }
    if (!res.ok) return;
    const { version } = (await res.json()) as { version: string };
    if (version !== listVersionRef.current) await fetchRequests({ silent: true });
  });

  useEffect(() => {
    if (newOrderIds.size === 0) return;
    const timer = setTimeout(() => setNewOrderIds(new Set()), NEW_ORDER_HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [newOrderIds]);

  useEffect(() => {
    if (authState === 'authenticated') {
      fetchRequests();
    }
  }, [authState, fetchRequests]);

  const openDetail = useCallback(
    async (id: string) => {
      setSelectedId(id);
      setSaveMessage(null);
      setDetailLoading(true);
      setDetailRequest(null);
      setDetailAttachments([]);

      const nextParams = new URLSearchParams(searchParams);
      nextParams.set('id', id);
      setSearchParams(nextParams, { replace: true });

      try {
        const res = await fetch(`/api/admin/requests/${encodeURIComponent(id)}`);
        const data = (await res.json()) as {
          request?: PackingRequestRecord;
          attachments?: AttachmentRecord[];
          error?: string;
        };
        if (!res.ok || !data.request) {
          throw new Error(data.error || 'Không tìm thấy phiếu');
        }
        setDetailRequest(data.request);
        setDetailAttachments(data.attachments ?? []);
        setEditStatus(data.request.status);
        setEditShippingCarrier(
          data.request.shipping_carrier || getDefaultCarrierByDepartment(data.request.department)
        );
        setEditTrackingCode(data.request.tracking_code || '');
        setEditShippingFee(data.request.shipping_fee == null ? '' : String(data.request.shipping_fee));
        setEditAdminNote(data.request.admin_note || '');
        setCopiedTracking(false);
        setTrackingCodeError(false);
        setShippingFeeError(false);
      } catch (err) {
        setSaveMessage(err instanceof Error ? err.message : 'Lỗi tải chi tiết phiếu');
      } finally {
        setDetailLoading(false);
      }
    },
    [searchParams, setSearchParams]
  );

  useEffect(() => {
    if (authState !== 'authenticated') return;
    const initialId = searchParams.get('id');
    if (initialId && !detailRequest && !detailLoading) {
      openDetail(initialId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authState]);

  function closeDetail() {
    setSelectedId(null);
    setDetailRequest(null);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('id');
    setSearchParams(nextParams, { replace: true });
  }

  async function handleSaveDetail() {
    if (!detailRequest) return;
    const shippingFee = editShippingFee === '' ? null : Number(editShippingFee);
    const missingTrackingCode = isMissingTrackingCode(detailRequest, {
      status: editStatus,
      shipping_carrier: editShippingCarrier,
      tracking_code: editTrackingCode,
    });
    const missingShippingFee = isShippingFeeBlocked(detailRequest, {
      status: editStatus,
      sales_channel: detailRequest.sales_channel,
      shipping_fee: shippingFee,
    });
    setTrackingCodeError(missingTrackingCode);
    setShippingFeeError(missingShippingFee);
    if (missingTrackingCode || missingShippingFee) {
      setSaveFailed(true);
      setSaveMessage(
        [
          missingTrackingCode && TRACKING_CODE_REQUIRED_MESSAGE,
          missingShippingFee && SHIPPING_FEE_REQUIRED_MESSAGE,
        ]
          .filter(Boolean)
          .join('. ')
      );
      return;
    }
    setSavingDetail(true);
    setSaveFailed(false);
    setSaveMessage(null);
    try {
      const res = await fetch(`/api/admin/requests/${encodeURIComponent(detailRequest.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: editStatus,
          shippingCarrier: editShippingCarrier,
          trackingCode: editTrackingCode,
          shippingFee,
          adminNote: editAdminNote,
        }),
      });
      const updated = (await res.json()) as PackingRequestRecord & { error?: string };
      if (!res.ok) {
        throw new Error(updated.error || 'Không thể lưu cập nhật');
      }
      setDetailRequest(updated);
      setSaveMessage('Đã lưu cập nhật!');
      fetchRequests({ silent: true });
    } catch (err) {
      setSaveFailed(true);
      setSaveMessage(err instanceof Error ? err.message : 'Lỗi cập nhật');
    } finally {
      setSavingDetail(false);
    }
  }

  function resetFilters() {
    setQ('');
    setDebouncedQ('');
    setDepartment('');
    setSalesChannel('');
    setStatus('');
    setCreatedByEmailFilter('');
    setDateFrom('');
    setDateTo('');
    setDateField('created_at');
    setPage(1);
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setAuthUser(null);
    setItems([]);
    setAuthState('unauthenticated');
  }

  async function loadDepartmentStaff() {
    setDeptStaffLoading(true);
    setDeptStaffError(null);
    try {
      const res = await fetch('/api/admin/department-staff');
      const data = (await res.json()) as {
        staff?: DepartmentStaffSummary[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Không tải được danh sách nhân viên');
      setDeptStaff(data.staff ?? []);
      setStaffPage(1);
    } catch (err) {
      setDeptStaffError(err instanceof Error ? err.message : 'Lỗi tải danh sách nhân viên');
    } finally {
      setDeptStaffLoading(false);
    }
  }

  async function handleAddDepartmentStaff(e: FormEvent) {
    e.preventDefault();
    if (!newStaffEmail.trim()) return;
    setSavingStaff(true);
    setDeptStaffError(null);
    setDeptStaffSuccess(null);
    try {
      const targetDept = isManager ? authUser?.department || '' : newStaffDept;
      const res = await fetch('/api/admin/department-staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: newStaffEmail.trim().toLowerCase(),
          displayName: newStaffName.trim(),
          department: targetDept,
        }),
      });
      const data = (await res.json()) as { error?: string; department?: string };
      if (!res.ok) throw new Error(data.error || 'Không thể thêm nhân viên');
      setDeptStaffSuccess(`Đã thêm ${newStaffEmail.trim().toLowerCase()} vào ${data.department || targetDept}`);
      setNewStaffEmail('');
      setNewStaffName('');
      await loadDepartmentStaff();
    } catch (err) {
      setDeptStaffError(err instanceof Error ? err.message : 'Lỗi thêm nhân viên');
    } finally {
      setSavingStaff(false);
    }
  }

  async function handleRemoveDepartmentStaff(email: string) {
    setDeptStaffError(null);
    setDeptStaffSuccess(null);
    try {
      const res = await fetch(`/api/admin/department-staff/${encodeURIComponent(email)}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Không thể gỡ nhân viên');
      setDeptStaffSuccess(`Đã gỡ ${email} khỏi danh sách nhân viên phòng`);
      await loadDepartmentStaff();
    } catch (err) {
      setDeptStaffError(err instanceof Error ? err.message : 'Lỗi gỡ nhân viên');
    }
  }

  async function handleTestTelegram() {
    setTestingTelegram(true);
    setTelegramAlert(null);
    try {
      const res = await fetch('/api/admin/test-telegram', { method: 'POST' });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        results?: Array<{ chatId: string; migratedTo?: string }>;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Gửi thử Telegram thất bại');
      }
      const migrated = data.results?.find((r) => r.migratedTo)?.migratedTo;
      setTelegramAlert({
        ok: true,
        text: migrated
          ? `Đã gửi tin nhắn test! Lưu ý: nhóm Telegram đã nâng cấp sang ID mới (${migrated}), bạn nên cập nhật TELEGRAM_CHAT_ID trong wrangler.jsonc.`
          : 'Đã gửi tin nhắn test thành công vào nhóm Telegram!',
      });
    } catch (err) {
      setTelegramAlert({
        ok: false,
        text: err instanceof Error ? err.message : 'Lỗi kết nối Telegram',
      });
    } finally {
      setTestingTelegram(false);
    }
  }

  const exportUrl = `/api/admin/export.csv?${buildFilterQuery().toString()}`;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const startIdx = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const endIdx = Math.min(total, page * pageSize);

  const pageNumbers: Array<number | 'ellipsis'> = [];
  for (let p = 1; p <= totalPages; p++) {
    if (p === 1 || p === totalPages || Math.abs(p - page) <= 1) {
      pageNumbers.push(p);
    } else if (pageNumbers[pageNumbers.length - 1] !== 'ellipsis') {
      pageNumbers.push('ellipsis');
    }
  }

  const staffTotalPages = Math.max(1, Math.ceil(deptStaff.length / STAFF_PAGE_SIZE));
  const safeStaffPage = Math.min(staffPage, staffTotalPages);
  const pagedDeptStaff = deptStaff.slice(
    (safeStaffPage - 1) * STAFF_PAGE_SIZE,
    safeStaffPage * STAFF_PAGE_SIZE
  );

  const isAdmin = authUser?.role === 'admin';
  const isWarehouse = authUser?.role === 'warehouse';
  const isManager = authUser?.role === 'manager';
  const canUpdateOrders = isAdmin || isWarehouse;

  if (authState === 'checking') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FDF4EF]">
        <div className="text-center text-slate-600">
          <Loader2 className="mx-auto h-8 w-8 animate-spin text-[#E86F33]" />
          <p className="mt-2 text-sm">Đang kiểm tra tài khoản Google...</p>
        </div>
      </div>
    );
  }

  if (authState === 'unauthenticated') {
    return (
      <GoogleLoginCard
        title="Quản lý Yêu cầu Đóng gói"
        subtitle="Đăng nhập bằng tài khoản Google. Tài khoản Admin xem được toàn bộ đơn; tài khoản thường xem được các đơn do chính mình tạo."
        onLoggedIn={(user) => {
          setAuthUser(user);
          setAuthState('authenticated');
        }}
        footerLink={{ label: '← Quay lại trang điền Form Sales', href: '/' }}
      />
    );
  }

  return (
    <div className="min-h-screen overflow-x-hidden bg-slate-50 text-slate-800">
      {/* Header */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-3.5 py-3.5 sm:px-6 sm:py-4">
          <div className="min-w-0 basis-full sm:flex-1 sm:basis-0">
            <div className="flex items-center gap-2">
              <span className="inline-block h-3 w-3 shrink-0 rounded-full bg-[#E86F33]" />
              <h1 className="text-base font-bold leading-snug text-slate-900 sm:text-xl">
                Miyako Home —{' '}
                {isAdmin || isWarehouse
                  ? 'Quản lý Yêu cầu Đóng gói'
                  : isManager
                    ? `Đơn ${authUser?.department || 'Phòng ban'}`
                    : 'Đơn Yêu cầu của tôi'}
              </h1>
            </div>
            {authUser && (
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <UserCheck className="h-3.5 w-3.5 text-emerald-600" />
                  <span className="font-medium text-slate-700">{authUser.email}</span>
                </span>
                {isAdmin && (
                  <span className="inline-flex rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-semibold text-[#D4581F]">
                    Admin
                  </span>
                )}
                {isWarehouse && (
                  <span className="inline-flex rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-800">
                    Kho
                  </span>
                )}
                {isManager && (
                  <span className="inline-flex rounded-full bg-purple-100 px-2 py-0.5 text-[11px] font-semibold text-purple-800">
                    Trưởng phòng · {authUser.department}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            {isAdmin && (
              <button
                type="button"
                onClick={() => setShowRoleModal(true)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-orange-200 bg-orange-50 px-3 py-2 text-xs font-semibold text-[#D4581F] transition hover:bg-orange-100 sm:text-sm"
              >
                <ShieldCheck className="h-4 w-4" />
                Phân quyền
              </button>
            )}
            {isManager && (
              <button
                type="button"
                onClick={() => {
                  setShowStaffModal(true);
                  loadDepartmentStaff();
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-purple-200 bg-purple-50 px-3 py-2 text-xs font-semibold text-purple-800 transition hover:bg-purple-100 sm:text-sm"
              >
                <Users className="h-4 w-4" />
                Nhân viên phòng tôi
              </button>
            )}
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 sm:text-sm"
            >
              <ExternalLink className="h-4 w-4" />
              Mở Form Sales
            </Link>
            <a
              href={exportUrl}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#E86F33] px-3.5 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#D4581F] sm:text-sm"
            >
              <Download className="h-4 w-4" />
              Xuất CSV
            </a>
            <SettingsMenu
              onTestTelegram={isAdmin ? handleTestTelegram : undefined}
              testingTelegram={testingTelegram}
              onLogout={handleLogout}
            />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-4 px-3.5 py-4 sm:space-y-5 sm:px-6 sm:py-6">
        {telegramAlert && (
          <div
            className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
              telegramAlert.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-red-200 bg-red-50 text-red-700'
            }`}
          >
            <span>{telegramAlert.text}</span>
            <button
              type="button"
              onClick={() => setTelegramAlert(null)}
              className="cursor-pointer rounded p-1 hover:bg-black/5"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        {/* 6 thẻ thống kê */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-4 lg:grid-cols-6">
          <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs sm:p-4">
            <div className="text-xs font-medium text-slate-500">Tổng số phiếu</div>
            <div className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl">{stats.totalCount}</div>
          </div>
          <div className="min-w-0 rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 shadow-2xs sm:p-4">
            <div className="text-xs font-medium text-amber-700">Mới tiếp nhận</div>
            <div className="mt-1 text-xl font-bold text-amber-800 sm:text-2xl">{stats.pendingCount}</div>
          </div>
          <div className="min-w-0 rounded-xl border border-blue-200 bg-blue-50/50 p-3.5 shadow-2xs sm:p-4">
            <div className="text-xs font-medium text-blue-700">Đang đóng gói</div>
            <div className="mt-1 text-xl font-bold text-blue-800 sm:text-2xl">{stats.packingCount}</div>
          </div>
          <div className="min-w-0 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 shadow-2xs sm:p-4">
            <div className="text-xs font-medium text-emerald-700">Đã giao hàng</div>
            <div className="mt-1 text-xl font-bold text-emerald-800 sm:text-2xl">{stats.shippedCount}</div>
          </div>
          <div className="min-w-0 rounded-xl border border-red-200 bg-red-50/50 p-3.5 shadow-2xs sm:p-4">
            <div className="text-xs font-medium text-red-700">Đã hủy</div>
            <div className="mt-1 text-xl font-bold text-red-800 sm:text-2xl">{stats.cancelledCount}</div>
          </div>
          <div
            className="min-w-0 rounded-xl border border-orange-200 bg-orange-50/60 p-3.5 shadow-2xs sm:p-4"
            title="Không tính đơn đã hủy"
          >
            <div className="text-xs font-medium text-[#D4581F]">Tổng tiền COD</div>
            <div className="mt-1 truncate text-base font-bold text-[#D4581F] sm:text-xl lg:text-lg xl:text-xl">
              {formatVnd(stats.totalCod)}
            </div>
          </div>
        </div>

        {/* Tổng phí cước (Admin: mọi phòng, Trưởng phòng: phòng mình) */}
        {authUser && canViewShippingFeeTotal(authUser.role) && stats.shippingFeeByDepartment && (
          <div className="flex flex-wrap items-center gap-x-8 gap-y-3 rounded-xl border border-sky-200 bg-sky-50/50 p-3.5 shadow-2xs sm:p-4">
            <div>
              <div className="text-xs font-medium text-sky-800">
                Tổng phí cước{isManager ? ` ${authUser.department}` : ''}
              </div>
              <div className="mt-1 text-xl font-bold text-sky-900">
                {formatVnd(stats.shippingFeeByDepartment.reduce((sum, d) => sum + d.total, 0))}
              </div>
            </div>
            {isAdmin &&
              DEPARTMENTS.filter((d) => !department || d === department).map((d) => (
                <div key={d}>
                  <div className="text-xs text-slate-500">{d}</div>
                  <div className="mt-1 text-sm font-bold text-slate-800">
                    {formatVnd(stats.shippingFeeByDepartment?.find((f) => f.department === d)?.total ?? 0)}
                  </div>
                </div>
              ))}
          </div>
        )}

        {/* Bộ lọc tìm kiếm */}
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs sm:p-4">
          <div className="grid grid-cols-1 gap-2.5 sm:gap-3 md:grid-cols-12">
            <div className="relative min-w-0 md:col-span-4 lg:col-span-3">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Tìm mã phiếu, mã vận đơn, SĐT, tên KH..."
                className="w-full min-w-0 rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm focus:border-[#E86F33] focus:outline-none"
              />
            </div>

            <div
              className={`grid grid-cols-2 gap-2.5 md:col-span-8 lg:col-span-5 ${
                isManager ? '' : 'md:grid-cols-3'
              }`}
            >
              {!isManager && (
                <select
                  value={department}
                  onChange={(e) => {
                    setDepartment(e.target.value);
                    setPage(1);
                  }}
                  className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm focus:border-[#E86F33] focus:outline-none"
                >
                  <option value="">Tất cả phòng ban</option>
                  {DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              )}

              <select
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setPage(1);
                }}
                className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm focus:border-[#E86F33] focus:outline-none"
              >
                <option value="">Tất cả trạng thái</option>
                {REQUEST_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABELS[s]}
                  </option>
                ))}
              </select>

              <select
                value={salesChannel}
                onChange={(e) => {
                  setSalesChannel(e.target.value);
                  setPage(1);
                }}
                className={`w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm focus:border-[#E86F33] focus:outline-none ${
                  isManager ? '' : 'col-span-2 md:col-span-1'
                }`}
              >
                <option value="">Tất cả kênh bán</option>
                {SALES_CHANNELS.map((channel) => (
                  <option key={channel} value={channel}>
                    {channel}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-0 space-y-2 sm:flex sm:items-center sm:gap-2 sm:space-y-0 md:col-span-12 lg:col-span-4">
              <select
                value={dateField}
                onChange={(e) => {
                  setDateField(e.target.value as 'created_at' | 'desired_delivery_date');
                  setPage(1);
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 focus:border-[#E86F33] focus:outline-none sm:w-auto sm:shrink-0"
              >
                <option value="created_at">Ngày tạo</option>
                <option value="desired_delivery_date">Ngày giao</option>
              </select>
              <div className="grid min-w-0 flex-1 grid-cols-2 gap-2">
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => {
                    setDateFrom(e.target.value);
                    setPage(1);
                  }}
                  className="w-full min-w-0 rounded-lg border border-slate-300 px-2 py-2 text-xs focus:border-[#E86F33] focus:outline-none"
                  title="Từ ngày"
                />
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => {
                    setDateTo(e.target.value);
                    setPage(1);
                  }}
                  className="w-full min-w-0 rounded-lg border border-slate-300 px-2 py-2 text-xs focus:border-[#E86F33] focus:outline-none"
                  title="Đến ngày"
                />
              </div>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500">
            <div className="flex flex-wrap items-center gap-2">
              <span>Hiển thị {items.length} / {total} phiếu</span>
              {createdByEmailFilter && (
                <span className="inline-flex items-center gap-1 rounded-full bg-purple-100 px-2.5 py-0.5 text-[11px] font-semibold text-purple-800">
                  Nhân viên: {createdByEmailFilter}
                  <button
                    type="button"
                    onClick={() => {
                      setCreatedByEmailFilter('');
                      setPage(1);
                    }}
                    className="cursor-pointer rounded-full hover:bg-purple-200"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              )}
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex cursor-pointer items-center gap-1 font-medium text-slate-600 hover:text-slate-900"
              >
                <FilterX className="h-3.5 w-3.5" />
                Xóa bộ lọc
              </button>
              <button
                type="button"
                onClick={() => fetchRequests()}
                className="inline-flex cursor-pointer items-center gap-1 font-medium text-[#E86F33] hover:text-[#D4581F]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Làm mới
              </button>
            </div>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        {/* Danh sách: dạng Thẻ trên điện thoại, dạng Bảng trên máy tính */}
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
          {/* Mobile Card List */}
          <div className="divide-y divide-slate-100 md:hidden">
            {loading ? (
              <div className="px-4 py-12 text-center text-slate-500">
                <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#E86F33]" />
                <div className="mt-2 text-xs">Đang tải dữ liệu...</div>
              </div>
            ) : items.length === 0 ? (
              <div className="px-4 py-12 text-center text-sm text-slate-500">
                Chưa có phiếu yêu cầu nào phù hợp với bộ lọc.
              </div>
            ) : (
              items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => openDetail(item.id)}
                  className={`block w-full cursor-pointer px-4 py-3.5 text-left transition active:bg-orange-50/60 ${
                    newOrderIds.has(item.id) ? 'bg-amber-50' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="font-bold text-[#D4581F]">{item.request_code}</span>
                      <SalesChannelBadge channel={item.sales_channel} className="ml-2" />
                      {newOrderIds.has(item.id) && <NewOrderBadge />}
                      {(() => {
                        const carrier =
                          item.shipping_carrier || getDefaultCarrierByDepartment(item.department);
                        return (
                          (carrier || item.tracking_code) && (
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                              {carrier && (
                                <span className="inline-flex items-center gap-1 rounded bg-sky-50 px-1.5 py-0.5 font-semibold text-sky-800 border border-sky-200">
                                  <Truck className="h-3 w-3" />
                                  {carrier}
                                </span>
                              )}
                              {item.tracking_code && (
                                <span className="font-semibold text-slate-700">
                                  {item.tracking_code}
                                </span>
                              )}
                            </div>
                          )
                        );
                      })()}
                    </div>
                    <span
                      className={`inline-flex shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                        STATUS_BADGE_CLASSES[item.status]
                      }`}
                    >
                      {STATUS_LABELS[item.status]}
                    </span>
                  </div>
                  <div className="mt-1.5 text-sm font-semibold text-slate-900">
                    {item.customer_name}
                    {item.customer_phone && (
                      <span className="font-medium text-slate-600"> • {item.customer_phone}</span>
                    )}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    {item.requester_name} ({item.department})
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900">{formatVnd(item.cod_amount)}</span>
                      <span className="text-slate-400">•</span>
                      <span className="text-slate-600">Giao {formatDateVn(item.desired_delivery_date)}</span>
                      <ShippingFeeText item={item} />
                    </div>
                    <div className="flex items-center gap-2">
                      {(item.attachment_count ?? 0) > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                          <Paperclip className="h-3 w-3" />
                          {item.attachment_count}
                        </span>
                      )}
                      <span className="text-[11px] text-slate-400">
                        {formatDateTimeVn(item.created_at)}
                      </span>
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>

          {/* Desktop Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Mã phiếu</th>
                  <th className="px-4 py-3">ĐVVC / Mã vận đơn</th>
                  <th className="px-4 py-3">Người yêu cầu</th>
                  <th className="px-4 py-3">Khách hàng / SĐT</th>
                  <th className="px-4 py-3">COD</th>
                  <th className="px-4 py-3">Ngày giao</th>
                  <th className="px-4 py-3">Tệp</th>
                  <th className="px-4 py-3">Trạng thái</th>
                  <th className="px-4 py-3">Ngày tạo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-12 text-center text-slate-500">
                      <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#E86F33]" />
                      <div className="mt-2 text-xs">Đang tải dữ liệu...</div>
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-12 text-center text-sm text-slate-500">
                      Chưa có phiếu yêu cầu nào phù hợp với bộ lọc.
                    </td>
                  </tr>
                ) : (
                  items.map((item) => {
                    const carrier =
                      item.shipping_carrier || getDefaultCarrierByDepartment(item.department);
                    return (
                    <tr
                      key={item.id}
                      onClick={() => openDetail(item.id)}
                      className={`cursor-pointer transition hover:bg-orange-50/40 ${
                        newOrderIds.has(item.id) ? 'bg-amber-50' : ''
                      }`}
                    >
                      <td className="whitespace-nowrap px-4 py-3 font-semibold text-[#D4581F]">
                        <div>{item.request_code}</div>
                        <SalesChannelBadge channel={item.sales_channel} className="mt-1" />
                        {newOrderIds.has(item.id) && <NewOrderBadge />}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {carrier && (
                          <span className="inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-800">
                            <Truck className="h-3 w-3" />
                            {carrier}
                          </span>
                        )}
                        <div className="mt-1 text-xs font-medium text-slate-700">
                          {item.tracking_code || (
                            <span className="text-slate-400">Chưa có mã</span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{item.requester_name}</div>
                        <div className="text-xs text-slate-500">{item.department}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{item.customer_name}</div>
                        <div className="text-xs text-slate-500">{item.customer_phone}</div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-semibold text-slate-900">
                        <div>{formatVnd(item.cod_amount)}</div>
                        <ShippingFeeText item={item} />
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-700">
                        {formatDateVn(item.desired_delivery_date)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {(item.attachment_count ?? 0) > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                            <Paperclip className="h-3 w-3" />
                            {item.attachment_count}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                            STATUS_BADGE_CLASSES[item.status]
                          }`}
                        >
                          {STATUS_LABELS[item.status]}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">
                        {formatDateTimeVn(item.created_at)}
                      </td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Phân trang */}
          {total > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
              <div className="flex flex-wrap items-center gap-2">
                <span>
                  Hiển thị <strong>{startIdx}–{endIdx}</strong> / <strong>{total}</strong> phiếu
                </span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPage(1);
                  }}
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs focus:border-[#E86F33] focus:outline-none"
                >
                  <option value={10}>10 / trang</option>
                  <option value={20}>20 / trang</option>
                  <option value={50}>50 / trang</option>
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="cursor-pointer rounded-md border border-slate-300 px-2.5 py-1.5 font-medium hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Trước
                </button>
                {pageNumbers.map((pn, idx) =>
                  pn === 'ellipsis' ? (
                    <span key={`e-${idx}`} className="px-1.5 text-slate-400">
                      ...
                    </span>
                  ) : (
                    <button
                      key={pn}
                      type="button"
                      onClick={() => setPage(pn)}
                      className={`min-w-[30px] cursor-pointer rounded-md border px-2 py-1.5 font-semibold transition ${
                        pn === page
                          ? 'border-[#E86F33] bg-[#E86F33] text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {pn}
                    </button>
                  )
                )}
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="cursor-pointer rounded-md border border-slate-300 px-2.5 py-1.5 font-medium hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Sau
                </button>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Modal chi tiết phiếu */}
      {selectedId && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={closeDetail}
        >
          <div
            className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  Chi tiết phiếu {detailRequest?.request_code || ''}
                </h2>
                {detailRequest && (
                  <p className="text-xs text-slate-500">
                    Tạo lúc {formatDateTimeVn(detailRequest.created_at)}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={closeDetail}
                className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-6">
              {detailLoading ? (
                <div className="py-12 text-center text-slate-500">
                  <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#E86F33]" />
                </div>
              ) : detailRequest ? (
                <div className="space-y-6">
                  {/* Thông tin chính */}
                  <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-sm sm:grid-cols-2">
                    <div>
                      <div className="text-xs text-slate-500">Mã phiếu yêu cầu (Misa eShop)</div>
                      <div className="font-bold text-[#D4581F]">{detailRequest.request_code}</div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Phòng ban / Người yêu cầu</div>
                      <div className="font-semibold text-slate-900">
                        {detailRequest.department} — {detailRequest.requester_name}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Kênh bán</div>
                      <div className="font-semibold text-slate-900">{detailRequest.sales_channel}</div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">
                        {isMarketplaceChannel(detailRequest.sales_channel)
                          ? 'Tên tài khoản'
                          : 'Khách hàng / Người nhận'}
                      </div>
                      <div className="font-semibold text-slate-900">{detailRequest.customer_name}</div>
                    </div>
                    {detailRequest.customer_phone && (
                      <div>
                        <div className="text-xs text-slate-500">SĐT nhận hàng</div>
                        <div className="font-semibold text-slate-900">{detailRequest.customer_phone}</div>
                      </div>
                    )}
                    {detailRequest.shipping_address && (
                      <div className="sm:col-span-2">
                        <div className="text-xs text-slate-500">Địa chỉ giao hàng</div>
                        <div className="font-medium text-slate-900">{detailRequest.shipping_address}</div>
                      </div>
                    )}
                    {!isMarketplaceChannel(detailRequest.sales_channel) && (
                      <div>
                        <div className="text-xs text-slate-500">Số tiền thu COD</div>
                        <div className="text-base font-bold text-[#D4581F]">
                          {formatVnd(detailRequest.cod_amount)}
                        </div>
                      </div>
                    )}
                    <div>
                      <div className="text-xs text-slate-500">Ngày mong muốn giao</div>
                      <div className="font-semibold text-slate-900">
                        {formatDateVn(detailRequest.desired_delivery_date)}
                      </div>
                    </div>
                    {detailRequest.created_by_email && (
                      <div className="sm:col-span-2">
                        <div className="text-xs text-slate-500">Email Google tạo đơn</div>
                        <div className="font-medium text-slate-800">
                          {detailRequest.created_by_email}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Danh sách hàng hóa */}
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                      Tên hàng hóa
                    </h3>
                    <RequestItems request={detailRequest} />
                  </div>

                  {detailRequest.note_text && (
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                        Ghi chú của Sales
                      </h3>
                      <p className="mt-1.5 whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-800">
                        {detailRequest.note_text}
                      </p>
                    </div>
                  )}

                  {/* File đính kèm */}
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                      Hình ảnh & Hồ sơ đính kèm ({detailAttachments.length})
                    </h3>
                    {detailAttachments.length === 0 ? (
                      <p className="mt-2 text-sm text-slate-400">Không có tệp đính kèm.</p>
                    ) : (
                      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {detailAttachments.map((att) => {
                          const isImage = att.content_type.startsWith('image/');
                          const fileUrl = `/api/admin/files/${encodeURIComponent(att.id)}`;
                          return (
                            <div
                              key={att.id}
                              className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-2.5"
                            >
                              <div className="flex min-w-0 items-center gap-3">
                                {isImage ? (
                                  <button
                                    type="button"
                                    onClick={() => setPreviewImageUrl(fileUrl)}
                                    className="cursor-pointer overflow-hidden rounded-lg border border-slate-200"
                                    title="Bấm để phóng to"
                                  >
                                    <img
                                      src={fileUrl}
                                      alt={att.file_name}
                                      className="h-12 w-12 object-cover"
                                    />
                                  </button>
                                ) : (
                                  <FileText className="h-8 w-8 shrink-0 text-slate-500" />
                                )}
                                <div className="min-w-0">
                                  {att.kind === SHIPPING_LABEL_KIND && (
                                    <span className="inline-flex rounded bg-violet-100 px-1.5 py-0.5 text-[11px] font-semibold text-violet-800">
                                      Phiếu giao hàng
                                    </span>
                                  )}
                                  <div className="truncate text-sm font-medium text-slate-800">
                                    {att.file_name}
                                  </div>
                                  <div className="text-xs text-slate-500">
                                    {formatFileSize(att.file_size)}
                                  </div>
                                </div>
                              </div>
                              <a
                                href={`${fileUrl}?download=1`}
                                className="shrink-0 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                              >
                                Tải về
                              </a>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Cập nhật trạng thái xử lý & mã vận đơn (Admin / Kho chỉnh sửa; Trưởng phòng / Nhân viên chỉ xem) */}
                  {canUpdateOrders ? (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                      <h3 className="text-sm font-bold text-slate-900">Xử lý nội bộ / Kho</h3>
                      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block text-xs font-medium text-slate-600">
                            Trạng thái phiếu
                          </label>
                          <select
                            value={editStatus}
                            onChange={(e) => {
                              setEditStatus(e.target.value as RequestStatus);
                              setTrackingCodeError(false);
                              setShippingFeeError(false);
                              setSaveMessage(null);
                            }}
                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#E86F33] focus:outline-none"
                          >
                            {REQUEST_STATUSES.map((s) => (
                              <option key={s} value={s}>
                                {STATUS_LABELS[s]}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600">
                            Đơn vị vận chuyển
                          </label>
                          <select
                            value={editShippingCarrier}
                            onChange={(e) => {
                              setEditShippingCarrier(e.target.value);
                              setTrackingCodeError(false);
                              setSaveMessage(null);
                            }}
                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#E86F33] focus:outline-none"
                          >
                            {SHIPPING_CARRIERS.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-xs font-medium text-slate-600">
                            Mã vận đơn
                            {isTrackingCodeRequired(editStatus, editShippingCarrier) && (
                              <span className="text-red-600"> *</span>
                            )}
                          </label>
                          <input
                            type="text"
                            value={editTrackingCode}
                            onChange={(e) => {
                              setEditTrackingCode(e.target.value);
                              setTrackingCodeError(false);
                              setSaveMessage(null);
                            }}
                            aria-invalid={trackingCodeError}
                            placeholder="Nhập mã vận đơn J&T / ViettelPost..."
                            className={`mt-1 w-full rounded-lg border bg-white px-3 py-2 text-sm focus:outline-none ${
                              trackingCodeError
                                ? 'border-red-500 focus:border-red-500'
                                : 'border-slate-300 focus:border-[#E86F33]'
                            }`}
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label
                            htmlFor="editShippingFee"
                            className="block text-xs font-medium text-slate-600"
                          >
                            Phí cước (VNĐ)
                            {editStatus === 'shipped' &&
                              !isMarketplaceChannel(detailRequest.sales_channel) && (
                                <span className="text-red-600"> *</span>
                              )}
                          </label>
                          <input
                            id="editShippingFee"
                            type="text"
                            inputMode="numeric"
                            value={formatDigitsWithDots(editShippingFee)}
                            onChange={(e) => {
                              setEditShippingFee(e.target.value.replace(/\D/g, '').slice(0, 9));
                              setShippingFeeError(false);
                              setSaveMessage(null);
                            }}
                            disabled={isMarketplaceChannel(detailRequest.sales_channel)}
                            aria-invalid={shippingFeeError}
                            placeholder="Không tốn phí thì điền 0"
                            className={`mt-1 w-full rounded-lg border bg-white px-3 py-2 text-sm focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 ${
                              shippingFeeError
                                ? 'border-red-500 focus:border-red-500'
                                : 'border-slate-300 focus:border-[#E86F33]'
                            }`}
                          />
                          {isMarketplaceChannel(detailRequest.sales_channel) && (
                            <p className="mt-1 text-xs text-slate-500">Đơn sàn mặc định cước 0đ.</p>
                          )}
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-xs font-medium text-slate-600">
                            Ghi chú nội bộ
                          </label>
                          <textarea
                            rows={2}
                            value={editAdminNote}
                            onChange={(e) => setEditAdminNote(e.target.value)}
                            placeholder="Ghi chú đóng gói / giao nhận..."
                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#E86F33] focus:outline-none"
                          />
                        </div>
                      </div>
                      <div className="mt-3 flex items-center justify-between gap-3">
                        <span
                          className={`text-xs font-medium ${saveFailed ? 'text-red-600' : 'text-emerald-700'}`}
                        >
                          {saveMessage}
                        </span>
                        <button
                          type="button"
                          onClick={handleSaveDetail}
                          disabled={savingDetail}
                          className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-lg bg-[#E86F33] px-4 py-2 text-sm font-semibold text-white hover:bg-[#D4581F] disabled:opacity-60"
                        >
                          {savingDetail && <Loader2 className="h-4 w-4 animate-spin" />}
                          Lưu cập nhật
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
                      <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                        Trạng thái xử lý từ Kho
                      </h3>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                            STATUS_BADGE_CLASSES[detailRequest.status]
                          }`}
                        >
                          {STATUS_LABELS[detailRequest.status]}
                        </span>
                        {(detailRequest.shipping_carrier ||
                          getDefaultCarrierByDepartment(detailRequest.department)) && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                            <Truck className="h-3.5 w-3.5 text-sky-600" />
                            {detailRequest.shipping_carrier ||
                              getDefaultCarrierByDepartment(detailRequest.department)}
                          </span>
                        )}
                        {detailRequest.tracking_code && (
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(detailRequest.tracking_code).catch(() => {});
                              setCopiedTracking(true);
                              setTimeout(() => setCopiedTracking(false), 1500);
                            }}
                            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-xs font-semibold text-sky-800 hover:bg-sky-100"
                            title="Bấm để sao chép mã vận đơn"
                          >
                            <Truck className="h-3.5 w-3.5" />
                            Mã vận đơn: {detailRequest.tracking_code}
                            {copiedTracking ? (
                              <Check className="h-3 w-3 text-emerald-600" />
                            ) : (
                              <Copy className="h-3 w-3 opacity-60" />
                            )}
                          </button>
                        )}
                      </div>
                      {authUser && canViewShippingFee(authUser.role) && (
                        <p className="mt-2 text-sm text-slate-700">
                          <strong>Phí cước:</strong>{' '}
                          {detailRequest.shipping_fee == null
                            ? 'Chưa nhập'
                            : formatVnd(detailRequest.shipping_fee)}
                        </p>
                      )}
                      {detailRequest.admin_note && (
                        <p className="mt-2 text-sm text-slate-700">
                          <strong>Ghi chú kho:</strong> {detailRequest.admin_note}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="py-8 text-center text-sm text-red-600">
                  {saveMessage || 'Không thể tải thông tin phiếu.'}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal Phân quyền 4 cấp (Admin) */}
      {isAdmin && (
        <RoleManagerModal open={showRoleModal} onClose={() => setShowRoleModal(false)} />
      )}

      {/* Modal Danh sách nhân viên thuộc phòng ban (chỉ Trưởng phòng) */}
      {showStaffModal && isManager && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-2.5 sm:p-4"
          onClick={() => setShowStaffModal(false)}
        >
          <div
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3.5 sm:px-6 sm:py-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  Nhân viên {isManager ? authUser?.department : 'các phòng ban'}
                </h2>
                <p className="text-xs text-slate-500">
                  Bấm "Xem đơn" để lọc danh sách đơn theo nhân viên tương ứng
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowStaffModal(false)}
                className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-4 p-4 sm:p-6">
              {/* Form thêm nhân viên vào phòng ban */}
              <form
                onSubmit={handleAddDepartmentStaff}
                className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5"
              >
                <div className="text-xs font-bold text-slate-800">
                  Thêm nhân viên vào {isManager ? authUser?.department : 'phòng ban'}
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <input
                    type="email"
                    required
                    value={newStaffEmail}
                    onChange={(e) => setNewStaffEmail(e.target.value)}
                    placeholder="Gmail nhân viên..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#E86F33] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={newStaffName}
                    onChange={(e) => setNewStaffName(e.target.value)}
                    placeholder="Tên nhân viên (tùy chọn)"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#E86F33] focus:outline-none"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {isAdmin ? (
                    <select
                      value={newStaffDept}
                      onChange={(e) => setNewStaffDept(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#E86F33] focus:outline-none"
                    >
                      {DEPARTMENTS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-xs text-slate-500">
                      Phòng ban: <strong>{authUser?.department}</strong>
                    </span>
                  )}
                  <button
                    type="submit"
                    disabled={savingStaff}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#E86F33] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#D4581F] disabled:opacity-60 sm:text-sm"
                  >
                    {savingStaff ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Plus className="h-4 w-4" />
                    )}
                    Thêm nhân viên
                  </button>
                </div>
              </form>

              {deptStaffError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {deptStaffError}
                </div>
              )}
              {deptStaffSuccess && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
                  {deptStaffSuccess}
                </div>
              )}
              {deptStaffLoading ? (
                <div className="py-8 text-center">
                  <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#E86F33]" />
                </div>
              ) : deptStaff.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  Chưa có nhân viên nào trong phòng ban này.
                </p>
              ) : (
                <div className="space-y-2">
                  {pagedDeptStaff.map((s) => (
                    <div
                      key={`${s.email}-${s.department}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-slate-900">
                          {s.displayName !== s.email ? `${s.displayName} (${s.email})` : s.email}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span>{ROLE_LABELS[s.role]}</span>
                          {s.department && <span>• {s.department}</span>}
                          <span>• {s.requestCount} đơn</span>
                          <span>• {formatVnd(s.totalCod)}</span>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setCreatedByEmailFilter(s.email);
                            setPage(1);
                            setShowStaffModal(false);
                          }}
                          className="cursor-pointer rounded-lg border border-purple-200 bg-purple-50 px-3 py-1.5 text-xs font-semibold text-purple-800 hover:bg-purple-100"
                        >
                          Xem đơn
                        </button>
                        {s.role === 'staff' && (
                          <button
                            type="button"
                            onClick={() => handleRemoveDepartmentStaff(s.email)}
                            className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            title="Gỡ khỏi phòng"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  {staffTotalPages > 1 && (
                    <div className="flex items-center justify-between border-t border-slate-200 pt-3 text-xs text-slate-600">
                      <span>
                        Trang {safeStaffPage} / {staffTotalPages} ({deptStaff.length} nhân viên)
                      </span>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          disabled={safeStaffPage <= 1}
                          onClick={() => setStaffPage((p) => Math.max(1, p - 1))}
                          className="cursor-pointer rounded-md border border-slate-300 px-2.5 py-1 font-medium hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          Trước
                        </button>
                        <button
                          type="button"
                          disabled={safeStaffPage >= staffTotalPages}
                          onClick={() => setStaffPage((p) => Math.min(staffTotalPages, p + 1))}
                          className="cursor-pointer rounded-md border border-slate-300 px-2.5 py-1 font-medium hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          Sau
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Lightbox phóng to ảnh */}
      {previewImageUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setPreviewImageUrl(null)}
        >
          <button
            type="button"
            onClick={() => setPreviewImageUrl(null)}
            className="absolute right-4 top-4 cursor-pointer rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
          >
            <X className="h-6 w-6" />
          </button>
          <img
            src={previewImageUrl}
            alt="Preview"
            className="max-h-[90vh] max-w-full rounded-lg object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
