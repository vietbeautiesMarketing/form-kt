import { z } from 'zod';

export const DEPARTMENTS = ['Phòng KD1', 'Phòng KD2', 'Phòng KDM'] as const;
export type Department = (typeof DEPARTMENTS)[number];

export const REQUEST_STATUSES = ['pending', 'packing', 'shipped', 'cancelled'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const STATUS_LABELS: Record<RequestStatus, string> = {
  pending: 'Mới tiếp nhận',
  packing: 'Đang đóng gói',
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
  itemsText: z
    .string()
    .trim()
    .min(1, 'Vui lòng nhập Tên hàng hóa')
    .max(5000),
  desiredDeliveryDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Vui lòng chọn Ngày mong muốn giao hợp lệ'),
  noteText: z.string().trim().max(2000).optional().default(''),
  attachments: z
    .array(attachmentInputSchema)
    .max(MAX_ATTACHMENTS, `Tối đa ${MAX_ATTACHMENTS} file đính kèm`)
    .optional()
    .default([]),
});

const requiredAddressSchema = z
  .string({ required_error: 'Vui lòng nhập Địa chỉ giao hàng' })
  .trim()
  .min(1, 'Vui lòng nhập Địa chỉ giao hàng')
  .max(500);

const directRequestSchema = commonRequestSchema.extend({
  salesChannel: z.literal(DEFAULT_SALES_CHANNEL),
  trackingCode: ignored(''),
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
    .refine(
      (val) => {
        const digits = val.replace(/[\s.\-+()]/g, '');
        return /^\d{9,11}$/.test(digits);
      },
      { message: 'Số điện thoại không hợp lệ (cần 9–11 chữ số)' }
    ),
  shippingAddress: requiredAddressSchema,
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
    }),
    marketplaceRequestSchema.extend({
      salesChannel: z.literal('Shopee'),
      shippingAddress: requiredAddressSchema,
    }),
    marketplaceRequestSchema.extend({
      salesChannel: z.literal('Sàn khác'),
      shippingAddress: z.string().trim().max(500).optional().default(''),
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
  cod_amount: number;
  desired_delivery_date: string;
  note_text: string;
  status: RequestStatus;
  shipping_carrier: string;
  tracking_code: string;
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
  created_at: string;
}

export interface RequestStats {
  totalCount: number;
  pendingCount: number;
  packingCount: number;
  shippedCount: number;
  cancelledCount: number;
  /** Không tính đơn đã hủy */
  totalCod: number;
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
