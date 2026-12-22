import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  FileText,
  FolderKanban,
  Image as ImageIcon,
  Loader2,
  LogOut,
  RotateCcw,
  Send,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import {
  createRequestSchema,
  DEFAULT_SALES_CHANNEL,
  DEPARTMENTS,
  formatDateTimeVn,
  formatFileSize,
  getLockedDepartment,
  getNoteError,
  isAllowedMimeType,
  isPdfLabelRequired,
  isMarketplaceChannel,
  MAX_ATTACHMENTS,
  MAX_FILE_SIZE_BYTES,
  NO_NOTE_TEXT,
  PDF_LABEL_REQUIRED_MESSAGE,
  PDF_MIME_TYPE,
  SALES_CHANNELS,
  type AttachmentInput,
  type AuthUser,
  type SalesChannel,
} from '../../shared/schema';
import { BrandHeader } from '../components/BrandHeader';
import { GoogleLoginCard } from '../components/GoogleLoginCard';
import { EMPTY_ITEM_ROW, ItemRowsInput, type ItemRow } from '../components/ItemRowsInput';
import { compressImageIfNeeded } from '../utils/imageCompress';
import { formatDigitsWithDots } from '../utils/number';

interface UploadedFileItem extends AttachmentInput {
  previewUrl?: string;
}

type NoteMode = 'none' | 'text' | 'file';

const NOTE_MODE_OPTIONS: { mode: NoteMode; label: string }[] = [
  { mode: 'none', label: 'Không có' },
  { mode: 'text', label: 'Chỉ ghi chú' },
  { mode: 'file', label: 'Có file đính kèm' },
];

interface FormState {
  salesChannel: SalesChannel;
  trackingCode: string;
  requestCode: string;
  requesterName: string;
  department: string;
  customerName: string;
  customerPhone: string;
  shippingAddress: string;
  items: ItemRow[];
  codRaw: string;
  desiredDeliveryDate: string;
  noteMode: '' | NoteMode;
  noteText: string;
}

const INITIAL_FORM: FormState = {
  salesChannel: DEFAULT_SALES_CHANNEL,
  trackingCode: '',
  requestCode: '',
  requesterName: '',
  department: '',
  customerName: '',
  customerPhone: '',
  shippingAddress: '',
  items: [EMPTY_ITEM_ROW],
  codRaw: '',
  desiredDeliveryDate: '',
  noteMode: '',
  noteText: '',
};

/** Điền sẵn tên & phòng ban theo tài khoản; phòng ban đã phân quyền luôn được ưu tiên. */
function withUserDefaults(form: FormState, user: AuthUser): FormState {
  return {
    ...form,
    requesterName: form.requesterName || user.name,
    department: getLockedDepartment(user) ?? form.department,
  };
}

async function uploadFileToServer(original: File, uploadFile: File): Promise<UploadedFileItem> {
  const contentType = uploadFile.type || original.type || 'application/octet-stream';
  if (!isAllowedMimeType(contentType)) {
    throw new Error(
      `Tệp "${original.name}" không đúng định dạng hỗ trợ (ảnh, PDF, Word, Excel, TXT/CSV).`
    );
  }
  if (uploadFile.size === 0 || uploadFile.size > MAX_FILE_SIZE_BYTES) {
    throw new Error(`Tệp "${uploadFile.name}" phải có dung lượng từ 1 B đến 25 MB.`);
  }

  const res = await fetch('/api/uploads', {
    method: 'POST',
    headers: {
      'Content-Type': contentType,
      'X-File-Name': encodeURIComponent(uploadFile.name),
    },
    body: uploadFile,
  });
  const payload = (await res.json()) as Partial<AttachmentInput> & { error?: string };
  if (!res.ok || !payload.r2Key) {
    throw new Error(payload.error || `Không thể tải lên tệp "${uploadFile.name}"`);
  }

  return {
    r2Key: payload.r2Key,
    fileName: payload.fileName || uploadFile.name,
    contentType: payload.contentType || contentType,
    fileSize: payload.fileSize || uploadFile.size,
    previewUrl: contentType.startsWith('image/') ? URL.createObjectURL(uploadFile) : undefined,
  };
}

function toAttachmentInput({ r2Key, fileName, contentType, fileSize }: UploadedFileItem): AttachmentInput {
  return { r2Key, fileName, contentType, fileSize };
}

export function FormPage() {
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [attachments, setAttachments] = useState<UploadedFileItem[]>([]);
  const [shippingLabel, setShippingLabel] = useState<UploadedFileItem | null>(null);
  const [labelUploading, setLabelUploading] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittedResult, setSubmittedResult] = useState<{
    id: string;
    requestCode: string;
    createdAt: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const labelInputRef = useRef<HTMLInputElement>(null);
  const attachmentsRef = useRef<UploadedFileItem[]>([]);
  attachmentsRef.current = attachments;

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/me')
      .then(async (res) => {
        if (cancelled) return;
        if (res.ok) {
          const data = (await res.json()) as { user?: AuthUser };
          if (data.user) {
            const user = data.user;
            setAuthUser(user);
            setForm((prev) => withUserDefaults(prev, user));
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setAuthChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return () => {
      for (const att of attachmentsRef.current) {
        if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
      }
    };
  }, []);

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setAuthUser(null);
    // Không giữ tên & phòng ban của tài khoản cũ khi đăng nhập tài khoản khác
    setForm((prev) => ({ ...prev, requesterName: '', department: '' }));
  }

  /** Xóa lỗi của một trường, gồm cả lỗi con dạng "items.0.name" */
  function clearFieldErrors(field: string) {
    setFieldErrors((prev) =>
      Object.fromEntries(
        Object.entries(prev).filter(([key]) => key !== field && !key.startsWith(`${field}.`))
      )
    );
  }

  function handleNoteModeChange(noteMode: NoteMode) {
    setForm((prev) => ({ ...prev, noteMode }));
    clearFieldErrors('attachments');
    setUploadError(null);
    clearFieldErrors('noteText');
  }

  async function handleLabelSelected(file: File | undefined) {
    if (!file) return;
    if (labelRequired && file.type !== PDF_MIME_TYPE) {
      setFieldErrors((prev) => ({ ...prev, shippingLabel: PDF_LABEL_REQUIRED_MESSAGE }));
      if (labelInputRef.current) labelInputRef.current.value = '';
      return;
    }
    setLabelUploading(true);
    clearFieldErrors('shippingLabel');
    try {
      // Không nén để mã vạch trên phiếu in ra vẫn nét
      setShippingLabel(await uploadFileToServer(file, file));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Lỗi tải phiếu lên máy chủ';
      setFieldErrors((prev) => ({ ...prev, shippingLabel: message }));
    } finally {
      setLabelUploading(false);
      if (labelInputRef.current) labelInputRef.current.value = '';
    }
  }

  function clearShippingLabel() {
    if (shippingLabel?.previewUrl) URL.revokeObjectURL(shippingLabel.previewUrl);
    setShippingLabel(null);
  }

  function updateField<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function handleChannelChange(channel: SalesChannel) {
    setForm((prev) => ({ ...prev, salesChannel: channel }));
    // Mỗi kênh có bộ ô bắt buộc riêng nên bỏ lỗi của kênh trước
    setFieldErrors({});
    setSubmitError(null);
    // "Sàn khác" nhận phiếu dạng hình, TikTok/Shopee chỉ nhận PDF
    if (isPdfLabelRequired(channel) && shippingLabel && shippingLabel.contentType !== PDF_MIME_TYPE) {
      clearShippingLabel();
    }
  }

  function handleCodChange(e: ChangeEvent<HTMLInputElement>) {
    const digits = e.target.value.replace(/\D/g, '');
    setForm((prev) => ({ ...prev, codRaw: digits }));
    setFieldErrors((prev) => {
      if (!prev.codAmount) return prev;
      const next = { ...prev };
      delete next.codAmount;
      return next;
    });
  }

  async function handleFilesSelected(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setUploadError(null);

    const remainingSlots = MAX_ATTACHMENTS - attachments.length;
    if (remainingSlots <= 0) {
      setUploadError(`Chỉ được đính kèm tối đa ${MAX_ATTACHMENTS} tệp.`);
      return;
    }

    const files = Array.from(fileList).slice(0, remainingSlots);
    if (fileList.length > remainingSlots) {
      setUploadError(`Chỉ nhận thêm ${remainingSlots} tệp (tối đa ${MAX_ATTACHMENTS} tệp).`);
    }

    for (const file of files) {
      setUploadingCount((c) => c + 1);
      try {
        const uploaded = await uploadFileToServer(file, await compressImageIfNeeded(file));
        setAttachments((prev) => [...prev, uploaded]);
        clearFieldErrors('attachments');
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : 'Lỗi tải tệp lên máy chủ');
      } finally {
        setUploadingCount((c) => Math.max(0, c - 1));
      }
    }

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }

  function removeAttachment(r2Key: string) {
    setAttachments((prev) => {
      const target = prev.find((a) => a.r2Key === r2Key);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((a) => a.r2Key !== r2Key);
    });
  }

  function handleReset() {
    for (const att of attachments) {
      if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
    }
    setForm(authUser ? withUserDefaults(INITIAL_FORM, authUser) : INITIAL_FORM);
    setAttachments([]);
    clearShippingLabel();
    setFieldErrors({});
    setUploadError(null);
    setSubmitError(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitError(null);

    if (uploadingCount > 0 || labelUploading) {
      setSubmitError('Vui lòng đợi các tệp đính kèm tải lên hoàn tất.');
      return;
    }

    const codAmount = form.codRaw === '' ? Number.NaN : Number(form.codRaw);
    const noteText =
      form.noteMode === 'none' ? NO_NOTE_TEXT : form.noteMode === '' ? '' : form.noteText;
    const payload = {
      salesChannel: form.salesChannel,
      trackingCode: form.trackingCode,
      requestCode: form.requestCode,
      requesterName: form.requesterName,
      department: form.department,
      customerName: form.customerName,
      customerPhone: form.customerPhone,
      shippingAddress: form.shippingAddress,
      items: form.items.map((row) => ({
        name: row.name,
        quantity: row.quantity === '' ? Number.NaN : Number(row.quantity),
      })),
      codAmount,
      desiredDeliveryDate: form.desiredDeliveryDate,
      noteText,
      shippingLabel: shippingLabel ? toAttachmentInput(shippingLabel) : undefined,
      attachments: attachments.map(toAttachmentInput),
    };

    const parsed = createRequestSchema.safeParse(payload);
    const noteError = getNoteError(noteText, attachments);
    const missingFile = form.noteMode === 'file' && attachments.length === 0;
    if (!parsed.success || noteError || missingFile) {
      const errors: Record<string, string> = {};
      if (noteError) errors.noteText = noteError;
      if (missingFile) errors.attachments = 'Vui lòng đính kèm ít nhất 1 file';
      for (const issue of parsed.error?.issues ?? []) {
        const key = issue.path[0] === 'items' ? issue.path.join('.') : String(issue.path[0] || '');
        if (key && !errors[key]) {
          errors[key] = issue.message;
        }
      }
      setFieldErrors(errors);
      setSubmitError('Vui lòng kiểm tra lại các thông tin bắt buộc còn thiếu hoặc chưa hợp lệ.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed.data),
      });
      const data = (await res.json()) as {
        id?: string;
        requestCode?: string;
        createdAt?: string;
        error?: string;
      };
      if (!res.ok || !data.id) {
        throw new Error(data.error || 'Không thể gửi yêu cầu. Vui lòng thử lại.');
      }

      handleReset();
      setForm((prev) => ({
        ...prev,
        requesterName: parsed.data.requesterName,
        salesChannel: parsed.data.salesChannel,
      }));
      setSubmittedResult({
        id: data.id,
        requestCode: data.requestCode || parsed.data.requestCode,
        createdAt: data.createdAt || new Date().toISOString(),
      });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Lỗi kết nối máy chủ');
    } finally {
      setSubmitting(false);
    }
  }

  if (authChecking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FDF4EF]">
        <div className="text-center text-slate-600">
          <Loader2 className="mx-auto h-8 w-8 animate-spin text-[#E86F33]" />
          <p className="mt-2 text-sm">Đang kiểm tra tài khoản Google...</p>
        </div>
      </div>
    );
  }

  if (!authUser) {
    return (
      <GoogleLoginCard
        title="SALES - TẠO YÊU CẦU ĐÓNG GÓI"
        subtitle="Vui lòng đăng nhập bằng tài khoản Google để tạo yêu cầu đóng gói và theo dõi các đơn đã gửi."
        onLoggedIn={(user) => {
          setAuthUser(user);
          setForm((prev) => withUserDefaults(prev, user));
        }}
        footerLink={{ label: 'Vào trang Quản lý / Xem đơn (/admin) →', href: '/admin' }}
      />
    );
  }

  if (submittedResult) {
    return (
      <div className="min-h-screen bg-[#FDF4EF] px-4 py-8">
        <div className="mx-auto max-w-2xl space-y-4">
          <BrandHeader />
          <div className="overflow-hidden rounded-xl border border-[#F2D6C8] bg-white shadow-xs">
            <div className="h-2.5 bg-[#E86F33]" />
            <div className="p-8 text-center">
              <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-600" />
              <h1 className="mt-4 text-2xl font-bold text-slate-900">
                Đã gửi yêu cầu đóng gói thành công!
              </h1>
              <p className="mt-2 text-sm text-slate-600">
                Thông tin phiếu yêu cầu đã được lưu vào hệ thống và gửi thông báo tới bộ phận xử lý.
              </p>
              <div className="mx-auto mt-6 max-w-sm rounded-lg border border-orange-100 bg-orange-50/70 p-4 text-sm">
                <div className="flex justify-between py-1">
                  <span className="text-slate-500">Mã phiếu:</span>
                  <span className="font-bold text-slate-900">{submittedResult.requestCode}</span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-slate-500">Thời gian gửi:</span>
                  <span className="font-medium text-slate-700">
                    {formatDateTimeVn(submittedResult.createdAt)}
                  </span>
                </div>
              </div>
              <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setSubmittedResult(null)}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[#E86F33] px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#D4581F]"
                >
                  Tạo yêu cầu mới
                </button>
                <Link
                  to="/admin"
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  <FolderKanban className="h-4 w-4" />
                  Xem đơn đã tạo
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const lockedDepartment = getLockedDepartment(authUser);
  const isMarketplace = isMarketplaceChannel(form.salesChannel);
  // TikTok và Shopee: không cần địa chỉ, bắt buộc có phiếu giao hàng của sàn
  const labelRequired = isPdfLabelRequired(form.salesChannel);
  const showAddress = !labelRequired;
  const addressRequired = !isMarketplace;
  const hasItemErrors = Object.keys(fieldErrors).some((key) => key.startsWith('items'));

  return (
    <div className="min-h-screen bg-[#FDF4EF] px-4 py-6 sm:py-10">
      <div className="mx-auto max-w-2xl space-y-4">
        <BrandHeader />

        {/* Tiêu đề Form */}
        <div className="overflow-hidden rounded-xl border border-[#F2D6C8] bg-white shadow-xs">
          <div className="h-2.5 bg-[#E86F33]" />
          <div className="px-6 py-5">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              SALES - TẠO YÊU CẦU ĐÓNG GÓI
            </h1>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-y border-slate-100 py-2.5 text-xs">
              <div className="text-slate-600">
                Đang đăng nhập: <span className="font-semibold text-slate-900">{authUser.email}</span>
              </div>
              <div className="flex items-center gap-3">
                <Link
                  to="/admin"
                  className="inline-flex items-center gap-1 font-semibold text-[#E86F33] hover:underline"
                >
                  <FolderKanban className="h-3.5 w-3.5" />
                  {authUser.role === 'admin' || authUser.role === 'warehouse'
                    ? 'Trang Quản lý'
                    : authUser.role === 'manager'
                      ? 'Đơn phòng tôi'
                      : 'Đơn của tôi'}
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex cursor-pointer items-center gap-1 font-medium text-slate-500 hover:text-red-600"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Đổi tài khoản
                </button>
              </div>
            </div>
            <p className="mt-2.5 text-xs font-medium text-red-600">* Biểu thị câu hỏi bắt buộc</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {/* KÊNH BÁN: quyết định các ô cần điền bên dưới */}
          <fieldset className="rounded-xl border border-[#F2D6C8] bg-white p-6 shadow-xs">
            <legend className="float-left mb-3 w-full text-sm font-bold text-slate-900">
              KÊNH BÁN <span className="text-red-600">*</span>
            </legend>
            <div className="clear-both grid grid-cols-2 gap-2 sm:grid-cols-4">
              {SALES_CHANNELS.map((channel) => (
                <label
                  key={channel}
                  className={`flex cursor-pointer items-center justify-center rounded-lg border px-3 py-2.5 text-sm font-semibold transition focus-within:ring-2 focus-within:ring-[#E86F33]/40 ${
                    form.salesChannel === channel
                      ? 'border-[#E86F33] bg-orange-50 text-[#D4581F]'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="salesChannel"
                    value={channel}
                    checked={form.salesChannel === channel}
                    onChange={() => handleChannelChange(channel)}
                    className="sr-only"
                  />
                  {channel}
                </label>
              ))}
            </div>
            {isMarketplace && (
              <p className="mt-3 text-xs text-slate-500">
                Đơn sàn: không cần điền SĐT và tiền COD, đơn vị vận chuyển của sàn sẽ đến lấy hàng.
              </p>
            )}
          </fieldset>

          {/* 1. MÃ PHIẾU YÊU CẦU */}
          <div
            className={`rounded-xl border bg-white p-6 shadow-xs ${
              fieldErrors.requestCode ? 'border-red-400' : 'border-[#F2D6C8]'
            }`}
          >
            <label htmlFor="requestCode" className="block text-sm font-bold text-slate-900">
              MÃ PHIẾU YÊU CẦU <span className="text-red-600">*</span>
            </label>
            <p className="mt-0.5 text-xs italic text-slate-500">
              (mã yêu cầu điều chuyển từ Misa eShop)
            </p>
            <input
              id="requestCode"
              type="text"
              value={form.requestCode}
              onChange={(e) => updateField('requestCode', e.target.value)}
              placeholder="Ví dụ: YCDC000001"
              className="mt-3 w-full border-b border-slate-300 bg-transparent py-2 text-sm text-slate-900 placeholder-slate-400 transition focus:border-[#E86F33] focus:outline-none"
            />
            {fieldErrors.requestCode && (
              <p className="mt-2 text-xs text-red-600">{fieldErrors.requestCode}</p>
            )}
          </div>

          {/* 2. HỌ VÀ TÊN NGƯỜI YÊU CẦU */}
          <div
            className={`rounded-xl border bg-white p-6 shadow-xs ${
              fieldErrors.requesterName ? 'border-red-400' : 'border-[#F2D6C8]'
            }`}
          >
            <label htmlFor="requesterName" className="block text-sm font-bold text-slate-900">
              HỌ VÀ TÊN NGƯỜI YÊU CẦU <span className="text-red-600">*</span>
            </label>
            <input
              id="requesterName"
              type="text"
              value={form.requesterName}
              onChange={(e) => updateField('requesterName', e.target.value)}
              placeholder="Nhập họ và tên nhân viên Sales"
              className="mt-3 w-full border-b border-slate-300 bg-transparent py-2 text-sm text-slate-900 placeholder-slate-400 transition focus:border-[#E86F33] focus:outline-none"
            />
            {fieldErrors.requesterName && (
              <p className="mt-2 text-xs text-red-600">{fieldErrors.requesterName}</p>
            )}
          </div>

          {/* 3. PHÒNG BAN */}
          <div
            className={`rounded-xl border bg-white p-6 shadow-xs ${
              fieldErrors.department ? 'border-red-400' : 'border-[#F2D6C8]'
            }`}
          >
            <label htmlFor="department" className="block text-sm font-bold text-slate-900">
              PHÒNG BAN <span className="text-red-600">*</span>
            </label>
            {lockedDepartment ? (
              <>
                <input
                  id="department"
                  type="text"
                  value={lockedDepartment}
                  readOnly
                  className="mt-3 w-full max-w-xs cursor-not-allowed rounded-lg border border-slate-200 bg-slate-100 px-3 py-2.5 text-sm font-semibold text-slate-700 focus:outline-none"
                />
                <p className="mt-2 text-xs text-slate-500">
                  Phòng ban được gán theo tài khoản của bạn.
                </p>
              </>
            ) : (
              <select
                id="department"
                value={form.department}
                onChange={(e) => updateField('department', e.target.value)}
                className="mt-3 w-full max-w-xs rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 transition focus:border-[#E86F33] focus:ring-2 focus:ring-[#E86F33]/20 focus:outline-none"
              >
                <option value="">-- Chọn phòng ban --</option>
                {DEPARTMENTS.map((dept) => (
                  <option key={dept} value={dept}>
                    {dept}
                  </option>
                ))}
              </select>
            )}
            {fieldErrors.department && (
              <p className="mt-2 text-xs text-red-600">{fieldErrors.department}</p>
            )}
          </div>

          {/* MÃ VẬN ĐƠN (đơn sàn) */}
          {isMarketplace && (
            <div
              className={`rounded-xl border bg-white p-6 shadow-xs ${
                fieldErrors.trackingCode ? 'border-red-400' : 'border-[#F2D6C8]'
              }`}
            >
              <label htmlFor="trackingCode" className="block text-sm font-bold text-slate-900">
                MÃ VẬN ĐƠN <span className="text-red-600">*</span>
              </label>
              <p className="mt-0.5 text-xs italic text-slate-500">
                (mã trên phiếu giao hàng của sàn)
              </p>
              <input
                id="trackingCode"
                type="text"
                value={form.trackingCode}
                onChange={(e) => updateField('trackingCode', e.target.value)}
                placeholder="Nhập mã vận đơn"
                className="mt-3 w-full border-b border-slate-300 bg-transparent py-2 text-sm text-slate-900 placeholder-slate-400 transition focus:border-[#E86F33] focus:outline-none"
              />
              {fieldErrors.trackingCode && (
                <p className="mt-2 text-xs text-red-600">{fieldErrors.trackingCode}</p>
              )}
            </div>
          )}

          {/* 4. HỌ VÀ TÊN KHÁCH HÀNG/ NGƯỜI NHẬN (đơn sàn: tên tài khoản) */}
          <div
            className={`rounded-xl border bg-white p-6 shadow-xs ${
              fieldErrors.customerName ? 'border-red-400' : 'border-[#F2D6C8]'
            }`}
          >
            <label htmlFor="customerName" className="block text-sm font-bold text-slate-900">
              {isMarketplace ? 'TÊN TÀI KHOẢN' : 'HỌ VÀ TÊN KHÁCH HÀNG/ NGƯỜI NHẬN'}{' '}
              <span className="text-red-600">*</span>
            </label>
            <input
              id="customerName"
              type="text"
              value={form.customerName}
              onChange={(e) => updateField('customerName', e.target.value)}
              placeholder={
                isMarketplace
                  ? 'Nhập tên tài khoản của khách trên sàn'
                  : 'Nhập tên khách hàng hoặc người nhận hàng'
              }
              className="mt-3 w-full border-b border-slate-300 bg-transparent py-2 text-sm text-slate-900 placeholder-slate-400 transition focus:border-[#E86F33] focus:outline-none"
            />
            {fieldErrors.customerName && (
              <p className="mt-2 text-xs text-red-600">{fieldErrors.customerName}</p>
            )}
          </div>

          {/* 5. SĐT KHÁCH HÀNG/ NGƯỜI NHẬN */}
          {!isMarketplace && (
            <div
              className={`rounded-xl border bg-white p-6 shadow-xs ${
                fieldErrors.customerPhone ? 'border-red-400' : 'border-[#F2D6C8]'
              }`}
            >
              <label htmlFor="customerPhone" className="block text-sm font-bold text-slate-900">
                SĐT KHÁCH HÀNG/ NGƯỜI NHẬN <span className="text-red-600">*</span>
              </label>
              <input
                id="customerPhone"
                type="tel"
                inputMode="tel"
                value={form.customerPhone}
                onChange={(e) => updateField('customerPhone', e.target.value)}
                placeholder="Ví dụ: 0901234567"
                className="mt-3 w-full border-b border-slate-300 bg-transparent py-2 text-sm text-slate-900 placeholder-slate-400 transition focus:border-[#E86F33] focus:outline-none"
              />
              {fieldErrors.customerPhone && (
                <p className="mt-2 text-xs text-red-600">{fieldErrors.customerPhone}</p>
              )}
            </div>
          )}

          {/* 6. ĐỊA CHỈ GIAO HÀNG */}
          {showAddress && (
            <div
              className={`rounded-xl border bg-white p-6 shadow-xs ${
                fieldErrors.shippingAddress ? 'border-red-400' : 'border-[#F2D6C8]'
              }`}
            >
              <label htmlFor="shippingAddress" className="block text-sm font-bold text-slate-900">
                ĐỊA CHỈ GIAO HÀNG{' '}
                {addressRequired ? (
                  <span className="text-red-600">*</span>
                ) : (
                  <span className="font-normal text-slate-500">(nếu có)</span>
                )}
              </label>
              <textarea
                id="shippingAddress"
                rows={2}
                value={form.shippingAddress}
                onChange={(e) => updateField('shippingAddress', e.target.value)}
                placeholder="Số nhà, đường, phường/xã, quận/huyện, tỉnh/thành phố"
                className="mt-3 w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm text-slate-900 placeholder-slate-400 transition focus:border-[#E86F33] focus:ring-2 focus:ring-[#E86F33]/20 focus:outline-none"
              />
              {fieldErrors.shippingAddress && (
                <p className="mt-2 text-xs text-red-600">{fieldErrors.shippingAddress}</p>
              )}
            </div>
          )}

          {/* 7. TÊN HÀNG HÓA */}
          <div
            className={`rounded-xl border bg-white p-6 shadow-xs ${
              hasItemErrors ? 'border-red-400' : 'border-[#F2D6C8]'
            }`}
          >
            <div className="text-sm font-bold text-slate-900">
              TÊN HÀNG HÓA <span className="text-red-600">*</span>
            </div>
            <ItemRowsInput
              rows={form.items}
              onChange={(items) => {
                setForm((prev) => ({ ...prev, items }));
                clearFieldErrors('items');
              }}
              errors={fieldErrors}
            />
            {fieldErrors.items && <p className="mt-2 text-xs text-red-600">{fieldErrors.items}</p>}
          </div>

          {/* 8. SỐ TIỀN THU COD */}
          {!isMarketplace && (
            <div
              className={`rounded-xl border bg-white p-6 shadow-xs ${
                fieldErrors.codAmount ? 'border-red-400' : 'border-[#F2D6C8]'
              }`}
            >
              <label htmlFor="codAmount" className="block text-sm font-bold text-slate-900">
                SỐ TIỀN THU COD <span className="text-red-600">*</span>
              </label>
              <div className="relative mt-3 max-w-xs">
                <input
                  id="codAmount"
                  type="text"
                  inputMode="numeric"
                  value={formatDigitsWithDots(form.codRaw)}
                  onChange={handleCodChange}
                  placeholder="0"
                  className="w-full border-b border-slate-300 bg-transparent py-2 pr-12 text-sm font-semibold text-slate-900 placeholder-slate-400 transition focus:border-[#E86F33] focus:outline-none"
                />
                <span className="pointer-events-none absolute right-0 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-500">
                  VNĐ
                </span>
              </div>
              {fieldErrors.codAmount && (
                <p className="mt-2 text-xs text-red-600">{fieldErrors.codAmount}</p>
              )}
            </div>
          )}

          {/* 9. NGÀY MONG MUỐN GIAO */}
          <div
            className={`rounded-xl border bg-white p-6 shadow-xs ${
              fieldErrors.desiredDeliveryDate ? 'border-red-400' : 'border-[#F2D6C8]'
            }`}
          >
            <label htmlFor="desiredDeliveryDate" className="block text-sm font-bold text-slate-900">
              NGÀY MONG MUỐN GIAO <span className="text-red-600">*</span>
            </label>
            <input
              id="desiredDeliveryDate"
              type="date"
              value={form.desiredDeliveryDate}
              onChange={(e) => updateField('desiredDeliveryDate', e.target.value)}
              className="mt-3 w-full max-w-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 transition focus:border-[#E86F33] focus:ring-2 focus:ring-[#E86F33]/20 focus:outline-none"
            />
            {fieldErrors.desiredDeliveryDate && (
              <p className="mt-2 text-xs text-red-600">{fieldErrors.desiredDeliveryDate}</p>
            )}
          </div>

          {/* PHIẾU GIAO HÀNG CỦA SÀN */}
          {isMarketplace && (
            <div
              className={`rounded-xl border bg-white p-6 shadow-xs ${
                fieldErrors.shippingLabel ? 'border-red-400' : 'border-[#F2D6C8]'
              }`}
            >
              <div className="text-sm font-bold text-slate-900">
                PHIẾU GIAO HÀNG CỦA SÀN{' '}
                {labelRequired ? (
                  <span className="text-red-600">*</span>
                ) : (
                  <span className="font-normal text-slate-500">(nếu có)</span>
                )}
              </div>
              <p className="mt-0.5 text-xs italic text-slate-500">
                {labelRequired
                  ? '(chỉ nhận file PDF tải từ sàn, để kho in và dán lên kiện)'
                  : '(file PDF hoặc ảnh phiếu tải từ sàn, để kho in và dán lên kiện)'}
              </p>
              <input
                ref={labelInputRef}
                type="file"
                accept={labelRequired ? '.pdf,application/pdf' : 'image/*,.pdf'}
                onChange={(e) => handleLabelSelected(e.target.files?.[0])}
                className="hidden"
              />
              {shippingLabel ? (
                <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <div className="flex min-w-0 items-center gap-3">
                    {shippingLabel.previewUrl ? (
                      <img
                        src={shippingLabel.previewUrl}
                        alt={shippingLabel.fileName}
                        className="h-10 w-10 shrink-0 rounded-md border border-slate-200 object-cover"
                      />
                    ) : (
                      <FileText className="h-6 w-6 shrink-0 text-slate-500" />
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-800">
                        {shippingLabel.fileName}
                      </p>
                      <p className="text-xs text-slate-500">
                        {formatFileSize(shippingLabel.fileSize)}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={clearShippingLabel}
                    className="cursor-pointer rounded-md p-1.5 text-slate-400 transition hover:bg-red-50 hover:text-red-600"
                    title="Xóa phiếu này"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={labelUploading}
                  onClick={() => labelInputRef.current?.click()}
                  className="mt-3 inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-[#1A73E8] shadow-2xs transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {labelUploading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <UploadCloud className="h-4 w-4" />
                  )}
                  {labelUploading ? 'Đang tải phiếu lên...' : 'Tải phiếu giao hàng'}
                </button>
              )}
              {fieldErrors.shippingLabel && (
                <p className="mt-2 text-xs text-red-600">{fieldErrors.shippingLabel}</p>
              )}
            </div>
          )}

          {/* 10. GHI CHÚ (hình ảnh, hồ sơ đính kèm) */}
          <div
            className={`rounded-xl border bg-white p-6 shadow-xs ${
              fieldErrors.noteText || fieldErrors.attachments ? 'border-red-400' : 'border-[#F2D6C8]'
            }`}
          >
            <div className="block text-sm font-bold text-slate-900">
              GHI CHÚ <span className="text-red-600">*</span>
            </div>
            <p className="mt-0.5 text-xs italic text-slate-500">
              (có đính kèm file thì ghi rõ gồm những file gì)
            </p>

            <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-800">
              {NOTE_MODE_OPTIONS.map(({ mode, label }) => {
                // Còn file thì phải xóa file trước khi đổi sang lựa chọn khác
                const locked = mode !== 'file' && (attachments.length > 0 || uploadingCount > 0);
                return (
                  <label
                    key={mode}
                    className={`inline-flex items-center gap-2 ${
                      locked ? 'cursor-not-allowed text-slate-400' : 'cursor-pointer'
                    }`}
                  >
                    <input
                      type="radio"
                      name="noteMode"
                      value={mode}
                      checked={form.noteMode === mode}
                      disabled={locked}
                      onChange={() => handleNoteModeChange(mode)}
                      className="h-4 w-4 accent-[#E86F33]"
                    />
                    {label}
                  </label>
                );
              })}
            </div>

            {(form.noteMode === 'text' || form.noteMode === 'file') && (
              <textarea
                id="noteText"
                aria-label="Nội dung ghi chú"
                rows={2}
                value={form.noteText}
                onChange={(e) => updateField('noteText', e.target.value)}
                placeholder={
                  form.noteMode === 'file'
                    ? 'Ghi rõ các file đính kèm, ví dụ: 2 ảnh mẫu gói quà, 1 hóa đơn VAT'
                    : 'Ghi chú thêm cho bộ phận đóng gói...'
                }
                className="mt-3 w-full rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2 text-sm text-slate-900 placeholder-slate-400 transition focus:border-[#E86F33] focus:bg-white focus:outline-none"
              />
            )}
            {fieldErrors.noteText && (
              <p className="mt-2 text-xs text-red-600">{fieldErrors.noteText}</p>
            )}

            {form.noteMode === 'file' && (
              <div className="mt-4">
                <p className="mb-2 text-xs text-slate-500">
                  Tải lên tối đa {MAX_ATTACHMENTS} tệp (ảnh, PDF, Word, Excel). Tối đa 25 MB / tệp.
                </p>

                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv"
                  onChange={(e) => handleFilesSelected(e.target.files)}
                  className="hidden"
                />

                <button
                  type="button"
                  disabled={attachments.length >= MAX_ATTACHMENTS || uploadingCount > 0}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-[#1A73E8] shadow-2xs transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {uploadingCount > 0 ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <UploadCloud className="h-4 w-4" />
                  )}
                  {uploadingCount > 0 ? 'Đang tải tệp lên...' : 'Thêm tệp đính kèm'}
                </button>

                {fieldErrors.attachments && (
                  <p className="mt-2 text-xs text-red-600">{fieldErrors.attachments}</p>
                )}
                {uploadError && <p className="mt-2 text-xs text-red-600">{uploadError}</p>}

                {attachments.length > 0 && (
                  <ul className="mt-3 space-y-2">
                    {attachments.map((att) => (
                      <li
                        key={att.r2Key}
                        className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          {att.previewUrl ? (
                            <img
                              src={att.previewUrl}
                              alt={att.fileName}
                              className="h-10 w-10 shrink-0 rounded-md object-cover border border-slate-200"
                            />
                          ) : att.contentType.startsWith('image/') ? (
                            <ImageIcon className="h-6 w-6 shrink-0 text-[#E86F33]" />
                          ) : (
                            <FileText className="h-6 w-6 shrink-0 text-slate-500" />
                          )}
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-slate-800">
                              {att.fileName}
                            </p>
                            <p className="text-xs text-slate-500">{formatFileSize(att.fileSize)}</p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeAttachment(att.r2Key)}
                          className="cursor-pointer rounded-md p-1.5 text-slate-400 transition hover:bg-red-50 hover:text-red-600"
                          title="Xóa tệp này"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {submitError && (
            <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
              {submitError}
            </div>
          )}

          {/* Thanh nút bấm cuối form */}
          <div className="flex items-center justify-between pt-2">
            <button
              type="submit"
              disabled={submitting || uploadingCount > 0 || labelUploading}
              className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[#E86F33] px-6 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#D4581F] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              {submitting ? 'Đang gửi...' : 'Gửi yêu cầu'}
            </button>

            <button
              type="button"
              onClick={handleReset}
              disabled={submitting}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-[#E86F33] transition hover:bg-orange-100/60"
            >
              <RotateCcw className="h-4 w-4" />
              Xóa biểu mẫu
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
