import { z } from 'zod';

export const DEPARTMENTS = ['Phòng KD1', 'Phòng KD2', 'Phòng KDM'] as const;
export type Department = (typeof DEPARTMENTS)[number];

export const REQUEST_STATUSES = [
  'pending',
  'packing',
  'awaiting_pickup',
  'shipped',
  'cancelled',
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const STATUS_LABELS: Record<RequestStatus, string> = {
  pending: 'Mới tiếp nhận',
  packing: 'Đang đóng gói',
  awaiting_pickup: 'Chờ vận chuyển',
  shipped: 'Đã giao hàng',
  cancelled: 'Đã hủy',
};

export const MAX_ATTACHMENTS = 5;
export const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25MB per file

export const ALLOWED_MIME_TYPES = new Set<string>([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
  'text/csv',
]);

export function isAllowedMimeType(mime: string): boolean {
  const clean = mime.split(';')[0].trim().toLowerCase();
  return ALLOWED_MIME_TYPES.has(clean);
}

export const attachmentInputSchema = z.object({
  r2Key: z
    .string()
    .min(1)
    .max(500)
    .refine((val) => val.startsWith('uploads/') && !val.includes('..'), {
      message: 'Đường dẫn file đính kèm không hợp lệ',
    }),
  fileName: z.string().trim().min(1).max(255),
  contentType: z.string().trim().min(1).max(120),
  fileSize: z.number().int().positive().max(MAX_FILE_SIZE_BYTES),
});

export type AttachmentInput = z.infer<typeof attachmentInputSchema>;

export const SHIPPING_LABEL_KIND = 'shipping_label';

export const MAX_ITEMS = 50;

export const requestItemSchema = z.object({
  name: z
    .string()
    .transform((val) => val.replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(1, 'Vui lòng nhập Tên hàng hóa').max(300, 'Tên hàng hóa tối đa 300 ký tự')),
  quantity: z
    .number({ invalid_type_error: 'Vui lòng nhập Số lượng' })
    .int('Số lượng phải là số nguyên')
    .min(1, 'Số lượng phải từ 1 trở lên')
    .max(100_000, 'Số lượng vượt quá giới hạn'),
});

export type RequestItem = z.infer<typeof requestItemSchema>;

export const requestItemsSchema = z
  .array(requestItemSchema, {
    required_error: 'Form đã có bản mới, vui lòng tải lại trang rồi gửi lại',
  })
  .min(1, 'Vui lòng nhập ít nhất 1 hàng hóa')
  .max(MAX_ITEMS, `Tối đa ${MAX_ITEMS} dòng hàng hóa`);

export const updateItemsSchema = z.object({ items: requestItemsSchema });

export function formatItemsText(items: RequestItem[]): string {
  return items.map((item) => `${item.name} x${item.quantity}`).join('\n');
}

export function getTotalQuantity(items: RequestItem[]): number {
  return items.reduce((sum, item) => sum + item.quantity, 0);
}

/** Đơn cũ chỉ có items_text (không tách số lượng) -> trả về null. */
export function parseStoredItems(itemsJson: string | null | undefined): RequestItem[] | null {
  if (!itemsJson) return null;
  try {
    const parsed = z.array(requestItemSchema).min(1).safeParse(JSON.parse(itemsJson));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export const NO_NOTE_TEXT = 'Không';

/** Có file đính kèm thêm thì ghi chú phải nêu rõ gồm những file gì. */
export function getNoteError(noteText: string, attachments: unknown[]): string | null {
  const isNoNote = noteText.trim().toLowerCase() === NO_NOTE_TEXT.toLowerCase();
  return attachments.length > 0 && isNoNote
    ? 'Đơn có file đính kèm, vui lòng ghi chú gồm những file gì'
    : null;
}

export const DEFAULT_SALES_CHANNEL = 'Đơn thường';
export const SALES_CHANNELS = [DEFAULT_SALES_CHANNEL, 'TikTok', 'Shopee', 'Sàn khác'] as const;
export type SalesChannel = (typeof SALES_CHANNELS)[number];

/** Đơn sàn: shipper của sàn tự đến lấy, sàn không cho xem đủ thông tin khách. */
export function isMarketplaceChannel(channel: string): boolean {
  return channel !== DEFAULT_SALES_CHANNEL && (SALES_CHANNELS as readonly string[]).includes(channel);
}

/** Trường không dùng cho kênh bán này: bỏ qua giá trị gửi lên, luôn lưu giá trị cố định. */
const ignored = <T extends string | number>(value: T) => z.unknown().transform(() => value);

const commonRequestSchema = z.object({
  requestCode: z
    .string()
    .trim()
    .min(1, 'Vui lòng nhập Mã phiếu yêu cầu')
    .max(100, 'Mã phiếu yêu cầu tối đa 100 ký tự'),
  requesterName: z
    .string()
    .trim()
    .min(1, 'Vui lòng nhập Họ và tên người yêu cầu')
    .max(150),
  department: z.enum(DEPARTMENTS, {
    errorMap: () => ({ message: 'Vui lòng chọn Phòng ban' }),
  }),
  items: requestItemsSchema,
  desiredDeliveryDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Vui lòng chọn Ngày mong muốn giao hợp lệ'),
  noteText: z
    .string({ required_error: 'Vui lòng điền Ghi chú hoặc chọn "Không có"' })
    .trim()
    .min(1, 'Vui lòng điền Ghi chú hoặc chọn "Không có"')
    .max(2000),
  attachments: z
    .array(attachmentInputSchema)
    .max(MAX_ATTACHMENTS, `Tối đa ${MAX_ATTACHMENTS} file đính kèm`)
    .optional()
    .default([]),
});

export const PDF_MIME_TYPE = 'application/pdf';
export const PDF_LABEL_REQUIRED_MESSAGE = 'Phiếu giao hàng phải là file PDF';

/** TikTok và Shopee: bắt buộc có phiếu giao hàng của sàn, chỉ nhận PDF để kho in rõ mã vạch. */
export function isPdfLabelRequired(channel: string): boolean {
  return channel === 'TikTok' || channel === 'Shopee';
}

const requiredShippingLabelSchema = z
  .object(attachmentInputSchema.shape, {
    required_error: 'Vui lòng đính kèm Phiếu giao hàng của sàn',
  })
  .refine((label) => label.contentType === PDF_MIME_TYPE, {
    message: PDF_LABEL_REQUIRED_MESSAGE,
  });

const directRequestSchema = commonRequestSchema.extend({
  salesChannel: z.literal(DEFAULT_SALES_CHANNEL),
  trackingCode: ignored(''),
  shippingLabel: z.unknown().transform(() => undefined),
  customerName: z
    .string()
    .trim()
    .min(1, 'Vui lòng nhập Họ và tên khách hàng / người nhận')
    .max(150),
  customerPhone: z
    .string()
    .trim()
    .min(1, 'Vui lòng nhập SĐT khách hàng / người nhận')
    .max(30)
    // Bỏ dấu ngăn cách, đổi đầu +84 thành 0 để luôn lưu cùng một dạng
    .transform((val) => val.replace(/[\s.\-()]/g, '').replace(/^\+840?/, '0'))
    .refine((val) => /^0\d{9}$/.test(val), {
      message: 'Số điện thoại phải đủ 10 số, bắt đầu bằng 0',
    }),
  shippingAddress: z.string().trim().min(1, 'Vui lòng nhập Địa chỉ giao hàng').max(500),
  codAmount: z
    .number({ invalid_type_error: 'Số tiền thu COD phải là số' })
    .int('Số tiền thu COD phải là số nguyên')
    .min(0, 'Số tiền thu COD không được âm')
    .max(2_000_000_000, 'Số tiền thu COD vượt quá giới hạn'),
});

const marketplaceRequestSchema = commonRequestSchema.extend({
  trackingCode: z
    .string({ required_error: 'Vui lòng nhập Mã vận đơn' })
    .trim()
    .min(1, 'Vui lòng nhập Mã vận đơn')
    .max(120, 'Mã vận đơn tối đa 120 ký tự'),
  customerName: z
    .string({ required_error: 'Vui lòng nhập Tên tài khoản' })
    .trim()
    .min(1, 'Vui lòng nhập Tên tài khoản')
    .max(150),
  customerPhone: ignored(''),
  codAmount: ignored(0),
});

export const createRequestSchema = z.discriminatedUnion(
  'salesChannel',
  [
    directRequestSchema,
    marketplaceRequestSchema.extend({
      salesChannel: z.literal('TikTok'),
      shippingAddress: ignored(''),
      shippingLabel: requiredShippingLabelSchema,
    }),
    marketplaceRequestSchema.extend({
      salesChannel: z.literal('Shopee'),
      shippingAddress: ignored(''),
      shippingLabel: requiredShippingLabelSchema,
    }),
    marketplaceRequestSchema.extend({
      salesChannel: z.literal('Sàn khác'),
      shippingAddress: z.string().trim().max(500).optional().default(''),
      shippingLabel: attachmentInputSchema.optional(),
    }),
  ],
  {
    errorMap: (issue, ctx) => ({
      message:
        issue.code === z.ZodIssueCode.invalid_union_discriminator
          ? 'Vui lòng chọn Kênh bán hợp lệ'
          : ctx.defaultError,
    }),
  }
);

export type CreateRequestInput = z.infer<typeof createRequestSchema>;

export const DIRECT_DELIVERY_CARRIER = 'Giao hàng trực tiếp';
export const MARKETPLACE_CARRIER = 'ĐVVC của sàn';
export const SHIPPING_CARRIERS = [
  'J&T',
  'ViettelPost',
  DIRECT_DELIVERY_CARRIER,
  MARKETPLACE_CARRIER,
  'Khác',
] as const;
export type ShippingCarrier = (typeof SHIPPING_CARRIERS)[number];

export const TRACKING_CODE_REQUIRED_MESSAGE =
  'Vui lòng nhập Mã vận đơn trước khi chuyển sang "Đã giao hàng"';

/** Đơn "Đã giao hàng" bắt buộc có mã vận đơn, trừ khi giao hàng trực tiếp. */
export function isTrackingCodeRequired(status: RequestStatus, carrier: string): boolean {
  return status === 'shipped' && carrier !== DIRECT_DELIVERY_CARRIER;
}

type ShippingState = Pick<PackingRequestRecord, 'status' | 'shipping_carrier' | 'tracking_code'>;

/**
 * Kiểm tra cập nhật có thiếu mã vận đơn không.
 * Đơn cũ đã giao từ trước mà chưa có mã vẫn được sửa các trường khác (vd. ghi chú).
 */
export function isMissingTrackingCode(existing: ShippingState, next: ShippingState): boolean {
  if (next.tracking_code.trim()) return false;
  if (!isTrackingCodeRequired(next.status, next.shipping_carrier)) return false;
  const alreadyMissing =
    isTrackingCodeRequired(existing.status, existing.shipping_carrier) &&
    !(existing.tracking_code ?? '').trim();
  return !alreadyMissing;
}

export const SHIPPING_FEE_REQUIRED_MESSAGE =
  'Vui lòng nhập Phí cước trước khi chuyển sang "Đã giao hàng" (không tốn phí thì điền 0)';

type ShippingFeeState = Pick<PackingRequestRecord, 'status' | 'sales_channel' | 'shipping_fee'>;

/** Đơn thường đã giao mà kho chưa nhập cước (0 là hợp lệ); đơn sàn luôn tính cước 0đ. */
export function isShippingFeeMissing(record: ShippingFeeState): boolean {
  return (
    record.status === 'shipped' &&
    record.shipping_fee == null &&
    !isMarketplaceChannel(record.sales_channel)
  );
}

/** Chặn lưu khi thiếu cước; đơn đã giao từ trước mà chưa có cước vẫn được sửa các trường khác. */
export function isShippingFeeBlocked(existing: ShippingFeeState, next: ShippingFeeState): boolean {
  return isShippingFeeMissing(next) && !isShippingFeeMissing(existing);
}

export function getDefaultCarrierByDepartment(department: string): string {
  if (department === 'Phòng KD2') return 'ViettelPost';
  if (department === 'Phòng KD1' || department === 'Phòng KDM') return 'J&T';
  return '';
}

export function getDefaultCarrier(channel: string, department: string): string {
  return isMarketplaceChannel(channel)
    ? MARKETPLACE_CARRIER
    : getDefaultCarrierByDepartment(department);
}

export const updateRequestSchema = z.object({
  status: z.enum(REQUEST_STATUSES).optional(),
  shippingCarrier: z.string().trim().max(60, 'Đơn vị vận chuyển tối đa 60 ký tự').optional(),
  trackingCode: z.string().trim().max(120, 'Mã vận đơn tối đa 120 ký tự').optional(),
  shippingFee: z
    .number({ invalid_type_error: 'Phí cước phải là số' })
    .int('Phí cước phải là số nguyên')
    .min(0, 'Phí cước không được âm')
    .max(100_000_000, 'Phí cước vượt quá giới hạn')
    .nullable()
    .optional(),
  adminNote: z.string().trim().max(2000).optional(),
});

export type UpdateRequestInput = z.infer<typeof updateRequestSchema>;

export const USER_ROLES = ['admin', 'warehouse', 'manager', 'staff'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Admin',
  warehouse: 'Kho',
  manager: 'Trưởng phòng',
  staff: 'Nhân viên',
};

/** Nhân viên không được xem phí cước. */
export function canViewShippingFee(role: UserRole): boolean {
  return role !== 'staff';
}

/** Tổng phí cước: Admin xem mọi phòng, Trưởng phòng chỉ xem phòng mình. */
export function canViewShippingFeeTotal(role: UserRole): boolean {
  return role === 'admin' || role === 'manager';
}

export const telegramGroupSchema = z.object({
  department: z.enum(DEPARTMENTS, { message: 'Phòng ban không hợp lệ' }),
  /** Mã nhóm Telegram luôn là số âm; để trống là gỡ nhóm */
  chatId: z
    .string()
    .trim()
    .regex(/^(-\d{5,20})?$/, 'Mã nhóm Telegram phải là số âm, ví dụ -1001234567890'),
});

export const telegramBotSchema = z.object({
  token: z
    .string()
    .trim()
    .regex(
      /^\d{5,20}:[\w-]{30,}$/,
      'Token bot không đúng định dạng, hãy chép nguyên dòng token từ @BotFather'
    ),
});

export interface TelegramBotInfo {
  name?: string;
  username?: string;
  error?: string;
}

export interface TelegramChatOption {
  id: string;
  title: string;
}

export const upsertUserRoleSchema = z
  .object({
    email: z.string().trim().email('Email không hợp lệ'),
    role: z.enum(USER_ROLES),
    department: z.string().trim().optional().default(''),
    displayName: z.string().trim().max(120).optional().default(''),
  })
  .superRefine((val, ctx) => {
    if (val.role === 'manager') {
      if (!(DEPARTMENTS as readonly string[]).includes(val.department)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['department'],
          message: 'Trưởng phòng bắt buộc phải chọn Phòng ban',
        });
      }
    } else if (val.role === 'staff' && val.department) {
      if (!(DEPARTMENTS as readonly string[]).includes(val.department)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['department'],
          message: 'Phòng ban không hợp lệ',
        });
      }
    }
  });

export type UpsertUserRoleInput = z.infer<typeof upsertUserRoleSchema>;

export interface AuthUser {
  email: string;
  name: string;
  picture?: string;
  role: UserRole;
  department: string;
  isSuperAdmin: boolean;
}

/** Phòng ban cố định theo phân quyền (Nhân viên / Trưởng phòng đã gán phòng); null nếu được tự chọn. */
export function getLockedDepartment(user: Pick<AuthUser, 'role' | 'department'>): Department | null {
  if (user.role !== 'staff' && user.role !== 'manager') return null;
  return DEPARTMENTS.find((d) => d === user.department) ?? null;
}

export interface UserRoleRecord {
  email: string;
  role: UserRole;
  department: string;
  display_name: string;
  added_by: string;
  created_at: string;
  updated_at: string;
}

export interface DepartmentStaffSummary {
  email: string;
  displayName: string;
  department: string;
  role: UserRole;
  requestCount: number;
  totalCod: number;
}

export interface PackingRequestRecord {
  id: string;
  request_code: string;
  requester_name: string;
  department: Department;
  sales_channel: SalesChannel;
  customer_name: string;
  customer_phone: string;
  shipping_address: string;
  items_text: string;
  items_json: string;
  cod_amount: number;
  desired_delivery_date: string;
  note_text: string;
  status: RequestStatus;
  shipping_carrier: string;
  tracking_code: string;
  /** null: chưa nhập; không có trường này nếu tài khoản không được xem */
  shipping_fee?: number | null;
  admin_note: string;
  created_by_email: string;
  created_at: string;
  updated_at: string;
  attachment_count?: number;
}

export interface AttachmentRecord {
  id: string;
  request_id: string;
  r2_key: string;
  file_name: string;
  content_type: string;
  file_size: number;
  kind: string;
  created_at: string;
}

export interface RequestStats {
  totalCount: number;
  pendingCount: number;
  packingCount: number;
  awaitingPickupCount: number;
  shippedCount: number;
  cancelledCount: number;
  /** Không tính đơn đã hủy */
  totalCod: number;
  /** Chỉ trả về cho Admin / Trưởng phòng; tính cả đơn hủy đã nhập cước */
  shippingFeeByDepartment?: { department: string; total: number }[];
}

export function formatVnd(amount: number): string {
  return `${new Intl.NumberFormat('vi-VN').format(amount)} đ`;
}

export function formatDateVn(isoDate: string): string {
  if (!isoDate) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function formatDateTimeVn(isoDatetime: string): string {
  if (!isoDatetime) return '';
  const d = new Date(isoDatetime);
  if (Number.isNaN(d.getTime())) return isoDatetime;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
