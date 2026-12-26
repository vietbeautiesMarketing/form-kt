import { Hono } from 'hono';
import { z } from 'zod';
import {
  canViewShippingFee,
  canViewShippingFeeTotal,
  createRequestSchema,
  DEFAULT_SALES_CHANNEL,
  DEPARTMENTS,
  formatDateTimeVn,
  formatDateVn,
  formatItemsText,
  getDefaultCarrier,
  getDefaultCarrierByDepartment,
  getLockedDepartment,
  getNoteError,
  getTotalQuantity,
  isAllowedMimeType,
  isMarketplaceChannel,
  isMissingTrackingCode,
  isPdfLabelRequired,
  isShippingFeeBlocked,
  MAX_FILE_SIZE_BYTES,
  parseStoredItems,
  PDF_LABEL_REQUIRED_MESSAGE,
  PDF_MIME_TYPE,
  REQUEST_STATUSES,
  SALES_CHANNELS,
  SHIPPING_FEE_REQUIRED_MESSAGE,
  SHIPPING_LABEL_KIND,
  STATUS_LABELS,
  TRACKING_CODE_REQUIRED_MESSAGE,
  updateItemsSchema,
  updateRequestSchema,
  telegramBotSchema,
  telegramGroupSchema,
  upsertUserRoleSchema,
  type AttachmentRecord,
  type AuthUser,
  type Department,
  type DepartmentStaffSummary,
  type PackingRequestRecord,
  type RequestStatus,
  type UserRole,
  type UserRoleRecord,
} from '../shared/schema';
import {
  clearSessionCookie,
  createSessionCookie,
  getSuperAdminEmails,
  requireAdminRole,
  requireAuth,
  requireCanUpdateOrders,
  resolveUserRole,
  verifyGoogleIdToken,
} from './middleware/auth';
import { discoverTelegramChats, sendNewRequestTelegram, sendTestTelegram } from './services/telegram';
import { getBotInfo, saveCustomBot } from './services/telegramBot';
import type { AppVariables, Env } from './types';

const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

function sanitizeFileName(name: string): string {
  const base = name.split(/[/\\]/).pop() || 'file';
  const cleaned = base.replace(/[^\w.\-()\s\u00C0-\u024F\u1E00-\u1EFF]/g, '_').trim();
  return cleaned.slice(0, 120) || 'file';
}

/** Chặn hình đổi đuôi thành .pdf: chữ ký "%PDF-" phải nằm trong 1024 byte đầu. */
function hasPdfSignature(buffer: ArrayBuffer): boolean {
  const head = buffer.slice(0, 1024);
  return new TextDecoder('latin1').decode(head).includes('%PDF-');
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = String(value ?? '');
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function canAccessRequest(
  user: AuthUser,
  req: { department: string; created_by_email: string }
): boolean {
  if (user.role === 'admin' || user.role === 'warehouse') return true;
  if (user.role === 'manager') {
    return Boolean(user.department) && req.department === user.department;
  }
  return req.created_by_email.trim().toLowerCase() === user.email.toLowerCase();
}

/** Đơn sàn luôn tính cước 0đ. */
function getShippingFee(record: PackingRequestRecord): number | null {
  return isMarketplaceChannel(record.sales_channel) ? 0 : record.shipping_fee ?? null;
}

/** Bản ghi trả về client: bỏ phí cước nếu tài khoản không được xem. */
function toVisibleRecord(user: AuthUser, record: PackingRequestRecord): PackingRequestRecord {
  if (canViewShippingFee(user.role)) {
    return { ...record, shipping_fee: getShippingFee(record) };
  }
  const { shipping_fee: _hidden, ...rest } = record;
  return rest;
}

function buildFilterWhereClause(params: {
  q?: string;
  department?: string;
  status?: string;
  salesChannel?: string;
  dateFrom?: string;
  dateTo?: string;
  dateField?: string;
  forcedDepartment?: string;
  onlyEmail?: string;
  createdByEmail?: string;
}): { whereSql: string; bindings: unknown[] } {
  const conditions: string[] = [];
  const bindings: unknown[] = [];

  if (params.forcedDepartment) {
    conditions.push('department = ?');
    bindings.push(params.forcedDepartment);
  } else if (
    params.department &&
    (DEPARTMENTS as readonly string[]).includes(params.department)
  ) {
    conditions.push('department = ?');
    bindings.push(params.department);
  }

  if (params.onlyEmail) {
    conditions.push('LOWER(created_by_email) = ?');
    bindings.push(params.onlyEmail.toLowerCase());
  } else if (params.createdByEmail && params.createdByEmail.trim()) {
    conditions.push('LOWER(created_by_email) = ?');
    bindings.push(params.createdByEmail.trim().toLowerCase());
  }

  const q = (params.q ?? '').trim();
  if (q) {
    const like = `%${q}%`;
    conditions.push(
      '(request_code LIKE ? OR shipping_carrier LIKE ? OR tracking_code LIKE ? OR requester_name LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ? OR items_text LIKE ? OR shipping_address LIKE ? OR created_by_email LIKE ?)'
    );
    bindings.push(like, like, like, like, like, like, like, like, like);
  }

  if (params.status && (REQUEST_STATUSES as readonly string[]).includes(params.status)) {
    conditions.push('status = ?');
    bindings.push(params.status);
  }

  if (params.salesChannel && (SALES_CHANNELS as readonly string[]).includes(params.salesChannel)) {
    conditions.push('sales_channel = ?');
    bindings.push(params.salesChannel);
  }

  const useDeliveryDate = params.dateField === 'desired_delivery_date';
  const dateFrom = (params.dateFrom ?? '').trim();
  const dateTo = (params.dateTo ?? '').trim();

  if (/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
    if (useDeliveryDate) {
      conditions.push('desired_delivery_date >= ?');
      bindings.push(dateFrom);
    } else {
      const startUtc = new Date(`${dateFrom}T00:00:00+07:00`).toISOString();
      conditions.push('created_at >= ?');
      bindings.push(startUtc);
    }
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
    if (useDeliveryDate) {
      conditions.push('desired_delivery_date <= ?');
      bindings.push(dateTo);
    } else {
      const endUtc = new Date(`${dateTo}T23:59:59.999+07:00`).toISOString();
      conditions.push('created_at <= ?');
      bindings.push(endUtc);
    }
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { whereSql, bindings };
}

function getRoleFilterScope(
  user: AuthUser,
  queryDepartment?: string,
  queryCreatedByEmail?: string
): {
  emptyResult?: boolean;
  forcedDepartment?: string;
  department?: string;
  onlyEmail?: string;
  createdByEmail?: string;
} {
  if (user.role === 'admin' || user.role === 'warehouse') {
    return {
      department: queryDepartment,
      createdByEmail: queryCreatedByEmail,
    };
  }
  if (user.role === 'manager') {
    if (!user.department) {
      return { emptyResult: true };
    }
    return {
      forcedDepartment: user.department,
      createdByEmail: queryCreatedByEmail,
    };
  }
  return {
    onlyEmail: user.email,
  };
}

// ==========================================
// 1. Auth API (Google Sign-In & Session)
// ==========================================
app.get('/api/auth/config', (c) => {
  return c.json({
    googleClientId: (c.env.GOOGLE_CLIENT_ID ?? '').trim(),
  });
});

app.post('/api/auth/google', async (c) => {
  const googleClientId = (c.env.GOOGLE_CLIENT_ID ?? '').trim();
  if (!googleClientId) {
    return c.json({ error: 'Chưa cấu hình GOOGLE_CLIENT_ID trên máy chủ' }, 500);
  }

  let body: { credential?: string };
  try {
    body = (await c.req.json()) as { credential?: string };
  } catch {
    return c.json({ error: 'Dữ liệu gửi lên không hợp lệ' }, 400);
  }

  const credential = typeof body.credential === 'string' ? body.credential.trim() : '';
  if (!credential) {
    return c.json({ error: 'Thiếu Google ID token' }, 400);
  }

  try {
    const profile = await verifyGoogleIdToken(credential, googleClientId);
    const resolved = await resolveUserRole(c.env, profile.email);
    if (!resolved) {
      return c.json(
        {
          error: `Tài khoản ${profile.email} chưa được cấp quyền truy cập. Vui lòng liên hệ Admin hoặc Trưởng phòng.`,
        },
        403
      );
    }

    const isHttps = c.req.url.startsWith('https://');
    const cookie = await createSessionCookie(c.env, profile, isHttps);

    c.header('Set-Cookie', cookie);
    return c.json({
      user: {
        email: profile.email,
        name: profile.name,
        picture: profile.picture,
        role: resolved.role,
        department: resolved.department,
        isSuperAdmin: resolved.isSuperAdmin,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Xác thực Google thất bại';
    return c.json({ error: message }, 401);
  }
});

app.post('/api/auth/logout', (c) => {
  const isHttps = c.req.url.startsWith('https://');
  c.header('Set-Cookie', clearSessionCookie(isHttps));
  return c.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (c) => {
  return c.json({ user: c.get('user') });
});

// ==========================================
// 2. Form API
// ==========================================
app.post('/api/uploads', requireAuth, async (c) => {
  const encodedName = c.req.header('X-File-Name');
  if (!encodedName) {
    return c.json({ error: 'Thiếu header X-File-Name' }, 400);
  }

  let fileName = 'file';
  try {
    fileName = sanitizeFileName(decodeURIComponent(encodedName));
  } catch {
    fileName = sanitizeFileName(encodedName);
  }

  const rawContentType = (c.req.header('Content-Type') || 'application/octet-stream')
    .split(';')[0]
    .trim()
    .toLowerCase();

  if (!isAllowedMimeType(rawContentType)) {
    return c.json(
      { error: 'Định dạng file không được hỗ trợ. Vui lòng chọn ảnh, PDF, Word, Excel hoặc TXT/CSV.' },
      400
    );
  }

  const contentLengthHeader = c.req.header('Content-Length');
  if (contentLengthHeader) {
    const declaredSize = Number(contentLengthHeader);
    if (!Number.isFinite(declaredSize) || declaredSize <= 0 || declaredSize > MAX_FILE_SIZE_BYTES) {
      return c.json({ error: 'Dung lượng file vượt quá giới hạn 25 MB' }, 413);
    }
  }

  const buffer = await c.req.arrayBuffer();
  const fileSize = buffer.byteLength;
  if (fileSize === 0) {
    return c.json({ error: 'File rỗng' }, 400);
  }
  if (rawContentType === PDF_MIME_TYPE && !hasPdfSignature(buffer)) {
    return c.json({ error: `Tệp "${fileName}" không phải file PDF hợp lệ` }, 400);
  }
  if (fileSize > MAX_FILE_SIZE_BYTES) {
    return c.json({ error: 'Dung lượng file vượt quá giới hạn 25 MB' }, 413);
  }

  const datePrefix = new Date().toISOString().slice(0, 10);
  const r2Key = `uploads/${datePrefix}/${crypto.randomUUID()}-${fileName}`;

  await c.env.BUCKET.put(r2Key, buffer, {
    httpMetadata: {
      contentType: rawContentType,
    },
    customMetadata: {
      fileName,
    },
  });

  return c.json({
    r2Key,
    fileName,
    contentType: rawContentType,
    fileSize,
  });
});

app.post('/api/requests', requireAuth, async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Dữ liệu gửi lên không phải JSON hợp lệ' }, 400);
  }

  // Tab đang mở bản cũ chưa gửi kênh bán -> coi là đơn thường
  const parsed = createRequestSchema.safeParse(
    body && typeof body === 'object' ? { salesChannel: DEFAULT_SALES_CHANNEL, ...body } : body
  );
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return c.json(
      {
        error: firstIssue?.message || 'Dữ liệu không hợp lệ',
        issues: parsed.error.issues,
      },
      400
    );
  }

  const user = c.get('user');
  // Phòng ban lấy theo phân quyền, không tin giá trị trình duyệt gửi lên
  const data = {
    ...parsed.data,
    department: getLockedDepartment(user) ?? parsed.data.department,
  };

  const noteError = getNoteError(data.noteText, data.attachments);
  if (noteError) {
    return c.json({ error: noteError }, 400);
  }

  const files = [
    ...(data.shippingLabel ? [{ ...data.shippingLabel, kind: SHIPPING_LABEL_KIND }] : []),
    ...data.attachments.map((att) => ({ ...att, kind: '' })),
  ];

  for (const att of files) {
    const obj = await c.env.BUCKET.head(att.r2Key);
    if (!obj) {
      return c.json(
        { error: `File đính kèm "${att.fileName}" không tồn tại hoặc đã hết hạn, vui lòng tải lại.` },
        400
      );
    }
    // Lấy loại file đã lưu trên R2, không dựa vào khai báo của trình duyệt
    if (
      att.kind === SHIPPING_LABEL_KIND &&
      isPdfLabelRequired(data.salesChannel) &&
      obj.httpMetadata?.contentType !== PDF_MIME_TYPE
    ) {
      return c.json({ error: PDF_LABEL_REQUIRED_MESSAGE }, 400);
    }
  }

  const requestId = crypto.randomUUID();
  const now = new Date().toISOString();
  const defaultCarrier = getDefaultCarrier(data.salesChannel, data.department);

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO packing_requests (
        id, request_code, requester_name, department, sales_channel,
        customer_name, customer_phone, shipping_address,
        items_text, items_json, cod_amount, desired_delivery_date,
        note_text, status, shipping_carrier, tracking_code, admin_note, created_by_email, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, '', ?, ?, ?)`
    ).bind(
      requestId,
      data.requestCode,
      data.requesterName,
      data.department,
      data.salesChannel,
      data.customerName,
      data.customerPhone,
      data.shippingAddress,
      formatItemsText(data.items),
      JSON.stringify(data.items),
      data.codAmount,
      data.desiredDeliveryDate,
      data.noteText,
      defaultCarrier,
      data.trackingCode,
      user.email,
      now,
      now
    ),
  ];

  for (const att of files) {
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO request_attachments (
          id, request_id, r2_key, file_name, content_type, file_size, kind, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        crypto.randomUUID(),
        requestId,
        att.r2Key,
        att.fileName,
        att.contentType,
        att.fileSize,
        att.kind,
        now
      )
    );
  }

  await c.env.DB.batch(statements);

  c.executionCtx.waitUntil(
    sendNewRequestTelegram(c.env, {
      id: requestId,
      createdAt: now,
      createdByEmail: user.email,
      data,
      attachments: files,
    }).catch((err) => {
      console.error('Lỗi gửi thông báo Telegram:', err);
    })
  );

  return c.json(
    {
      id: requestId,
      requestCode: data.requestCode,
      createdAt: now,
    },
    201
  );
});

// ==========================================
// 3. Dashboard / Admin API (4 cấp quyền)
// ==========================================
app.use('/api/admin/*', requireAuth);

app.get('/api/admin/me', (c) => {
  const user = c.get('user');
  return c.json({ user, email: user.email });
});

app.get('/api/admin/requests', async (c) => {
  const user = c.get('user');
  const q = c.req.query('q');
  const status = c.req.query('status');
  const salesChannel = c.req.query('salesChannel');
  const dateFrom = c.req.query('dateFrom');
  const dateTo = c.req.query('dateTo');
  const dateField = c.req.query('dateField');

  const page = Math.max(1, Number(c.req.query('page') || 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(c.req.query('pageSize') || 20) || 20));
  const offset = (page - 1) * pageSize;

  const scope = getRoleFilterScope(
    user,
    c.req.query('department'),
    c.req.query('createdByEmail')
  );

  if (scope.emptyResult) {
    return c.json({
      items: [],
      total: 0,
      page,
      pageSize,
      stats: { totalCount: 0, pendingCount: 0, packingCount: 0, awaitingPickupCount: 0, shippedCount: 0, cancelledCount: 0, totalCod: 0 },
    });
  }

  const { whereSql, bindings } = buildFilterWhereClause({
    q,
    status,
    salesChannel,
    dateFrom,
    dateTo,
    dateField,
    department: scope.department,
    forcedDepartment: scope.forcedDepartment,
    onlyEmail: scope.onlyEmail,
    createdByEmail: scope.createdByEmail,
  });

  const statsRow = await c.env.DB.prepare(
    `SELECT
      COUNT(*) AS totalCount,
      COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pendingCount,
      COALESCE(SUM(CASE WHEN status = 'packing' THEN 1 ELSE 0 END), 0) AS packingCount,
      COALESCE(SUM(CASE WHEN status = 'awaiting_pickup' THEN 1 ELSE 0 END), 0) AS awaitingPickupCount,
      COALESCE(SUM(CASE WHEN status = 'shipped' THEN 1 ELSE 0 END), 0) AS shippedCount,
      COALESCE(SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END), 0) AS cancelledCount,
      COALESCE(SUM(CASE WHEN status != 'cancelled' THEN cod_amount ELSE 0 END), 0) AS totalCod
     FROM packing_requests
     ${whereSql}`
  )
    .bind(...bindings)
    .first<{
      totalCount: number;
      pendingCount: number;
      packingCount: number;
      awaitingPickupCount: number;
      shippedCount: number;
      cancelledCount: number;
      totalCod: number;
    }>();

  let shippingFeeByDepartment: { department: string; total: number }[] | undefined;
  if (canViewShippingFeeTotal(user.role)) {
    const feeRows = await c.env.DB.prepare(
      `SELECT department, COALESCE(SUM(CASE WHEN sales_channel = ? THEN shipping_fee END), 0) AS total
       FROM packing_requests
       ${whereSql}
       GROUP BY department
       ORDER BY department`
    )
      .bind(DEFAULT_SALES_CHANNEL, ...bindings)
      .all<{ department: string; total: number }>();
    shippingFeeByDepartment = feeRows.results ?? [];
  }

  const listResult = await c.env.DB.prepare(
    `SELECT
      r.*,
      (SELECT COUNT(*) FROM request_attachments a WHERE a.request_id = r.id) AS attachment_count
     FROM packing_requests r
     ${whereSql}
     ORDER BY r.created_at DESC
     LIMIT ? OFFSET ?`
  )
    .bind(...bindings, pageSize, offset)
    .all<PackingRequestRecord>();

  return c.json({
    items: (listResult.results ?? []).map((r) => toVisibleRecord(user, r)),
    total: statsRow?.totalCount ?? 0,
    page,
    pageSize,
    stats: {
      totalCount: statsRow?.totalCount ?? 0,
      pendingCount: statsRow?.pendingCount ?? 0,
      packingCount: statsRow?.packingCount ?? 0,
      awaitingPickupCount: statsRow?.awaitingPickupCount ?? 0,
      shippedCount: statsRow?.shippedCount ?? 0,
      cancelledCount: statsRow?.cancelledCount ?? 0,
      totalCod: statsRow?.totalCod ?? 0,
      shippingFeeByDepartment,
    },
  });
});

app.get('/api/admin/requests/:id', async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');
  const request = await c.env.DB.prepare('SELECT * FROM packing_requests WHERE id = ?')
    .bind(id)
    .first<PackingRequestRecord>();

  if (!request) {
    return c.json({ error: 'Không tìm thấy phiếu yêu cầu' }, 404);
  }

  if (!canAccessRequest(user, request)) {
    return c.json({ error: 'Bạn không có quyền xem phiếu yêu cầu này' }, 403);
  }

  const attachmentsResult = await c.env.DB.prepare(
    'SELECT * FROM request_attachments WHERE request_id = ? ORDER BY kind DESC, created_at ASC'
  )
    .bind(id)
    .all<AttachmentRecord>();

  return c.json({
    request: toVisibleRecord(user, request),
    attachments: attachmentsResult.results ?? [],
  });
});

app.post('/api/admin/requests/:id/resend-telegram', requireAdminRole, async (c) => {
  const id = c.req.param('id');
  const [request, attachments] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM packing_requests WHERE id = ?')
      .bind(id)
      .first<PackingRequestRecord>(),
    c.env.DB.prepare(
      'SELECT * FROM request_attachments WHERE request_id = ? ORDER BY kind DESC, created_at ASC'
    )
      .bind(id)
      .all<AttachmentRecord>(),
  ]);
  if (!request) {
    return c.json({ error: 'Không tìm thấy phiếu yêu cầu' }, 404);
  }
  const items = parseStoredItems(request.items_json);
  if (!items) {
    return c.json({ error: 'Đơn cũ chưa tách số lượng hàng nên không gửi lại được' }, 400);
  }

  const result = await sendNewRequestTelegram(c.env, {
    id: request.id,
    createdAt: request.created_at,
    createdByEmail: request.created_by_email,
    data: {
      requestCode: request.request_code,
      salesChannel: request.sales_channel,
      department: request.department as Department,
      trackingCode: request.tracking_code,
      requesterName: request.requester_name,
      customerName: request.customer_name,
      customerPhone: request.customer_phone,
      shippingAddress: request.shipping_address,
      codAmount: request.cod_amount,
      desiredDeliveryDate: request.desired_delivery_date,
      items,
      noteText: request.note_text,
    },
    attachments: (attachments.results ?? []).map((att) => ({
      r2Key: att.r2_key,
      fileName: att.file_name,
      contentType: att.content_type,
      fileSize: att.file_size,
    })),
    resend: { status: request.status, shippingCarrier: request.shipping_carrier ?? '' },
  });
  if (!result.ok) {
    return c.json({ error: `Gửi Telegram thất bại: ${result.error ?? 'không rõ lý do'}` }, 502);
  }
  return c.json({
    sentTo: result.sentToDepartment
      ? `nhóm ${request.department}`
      : `nhóm chung (nhóm ${request.department} chưa cài hoặc bị lỗi)`,
  });
});

// Tách khỏi PATCH bên dưới vì Kho cũng dùng PATCH, còn hàng hóa chỉ Admin được sửa
app.put('/api/admin/requests/:id/items', requireAdminRole, async (c) => {
  const id = c.req.param('id');
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Dữ liệu JSON không hợp lệ' }, 400);
  }
  const parsed = updateItemsSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || 'Hàng hóa không hợp lệ' }, 400);
  }

  const { items } = parsed.data;
  const updated = await c.env.DB.prepare(
    'UPDATE packing_requests SET items_text = ?, items_json = ?, updated_at = ? WHERE id = ? RETURNING *'
  )
    .bind(formatItemsText(items), JSON.stringify(items), new Date().toISOString(), id)
    .first<PackingRequestRecord>();
  if (!updated) {
    return c.json({ error: 'Không tìm thấy phiếu yêu cầu' }, 404);
  }
  return c.json(toVisibleRecord(c.get('user'), updated));
});

// Chỉ Admin hoặc Kho mới được cập nhật trạng thái & mã vận đơn
app.patch('/api/admin/requests/:id', requireCanUpdateOrders, async (c) => {
  const id = c.req.param('id');
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Dữ liệu JSON không hợp lệ' }, 400);
  }

  const parsed = updateRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message || 'Dữ liệu cập nhật không hợp lệ' },
      400
    );
  }

  const existing = await c.env.DB.prepare('SELECT * FROM packing_requests WHERE id = ?')
    .bind(id)
    .first<PackingRequestRecord>();

  if (!existing) {
    return c.json({ error: 'Không tìm thấy phiếu yêu cầu' }, 404);
  }

  const nextStatus = parsed.data.status ?? existing.status;
  const nextShippingCarrier =
    parsed.data.shippingCarrier !== undefined
      ? parsed.data.shippingCarrier
      : existing.shipping_carrier || getDefaultCarrierByDepartment(existing.department);
  const nextTrackingCode =
    parsed.data.trackingCode !== undefined
      ? parsed.data.trackingCode
      : existing.tracking_code ?? '';
  const nextShippingFee =
    parsed.data.shippingFee !== undefined && !isMarketplaceChannel(existing.sales_channel)
      ? parsed.data.shippingFee
      : existing.shipping_fee ?? null;
  const nextAdminNote =
    parsed.data.adminNote !== undefined ? parsed.data.adminNote : existing.admin_note;

  if (
    isMissingTrackingCode(existing, {
      status: nextStatus,
      shipping_carrier: nextShippingCarrier,
      tracking_code: nextTrackingCode,
    })
  ) {
    return c.json({ error: TRACKING_CODE_REQUIRED_MESSAGE }, 400);
  }

  if (
    isShippingFeeBlocked(existing, {
      status: nextStatus,
      sales_channel: existing.sales_channel,
      shipping_fee: nextShippingFee,
    })
  ) {
    return c.json({ error: SHIPPING_FEE_REQUIRED_MESSAGE }, 400);
  }

  const now = new Date().toISOString();

  await c.env.DB.prepare(
    'UPDATE packing_requests SET status = ?, shipping_carrier = ?, tracking_code = ?, shipping_fee = ?, admin_note = ?, updated_at = ? WHERE id = ?'
  )
    .bind(nextStatus, nextShippingCarrier, nextTrackingCode, nextShippingFee, nextAdminNote, now, id)
    .run();

  return c.json(
    toVisibleRecord(c.get('user'), {
      ...existing,
      status: nextStatus,
      shipping_carrier: nextShippingCarrier,
      tracking_code: nextTrackingCode,
      shipping_fee: nextShippingFee,
      admin_note: nextAdminNote,
      updated_at: now,
    })
  );
});

app.get('/api/admin/files/:id', async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');
  const att = await c.env.DB.prepare(
    `SELECT a.*, r.department, r.created_by_email
     FROM request_attachments a
     JOIN packing_requests r ON r.id = a.request_id
     WHERE a.id = ?`
  )
    .bind(id)
    .first<AttachmentRecord & { department: string; created_by_email: string }>();

  if (!att) {
    return c.json({ error: 'Không tìm thấy file đính kèm' }, 404);
  }

  if (!canAccessRequest(user, att)) {
    return c.json({ error: 'Bạn không có quyền truy cập file này' }, 403);
  }

  const object = await c.env.BUCKET.get(att.r2_key);
  if (!object) {
    return c.json({ error: 'File không tồn tại trên R2' }, 404);
  }

  const forceDownload = c.req.query('download') === '1';
  const isInlinePreviewable =
    att.content_type.startsWith('image/') || att.content_type === 'application/pdf';
  const dispositionType = !forceDownload && isInlinePreviewable ? 'inline' : 'attachment';

  const headers = new Headers();
  headers.set('Content-Type', att.content_type || 'application/octet-stream');
  headers.set(
    'Content-Disposition',
    `${dispositionType}; filename*=UTF-8''${encodeURIComponent(att.file_name)}`
  );
  headers.set('Cache-Control', 'private, max-age=300');

  return new Response(object.body, { headers });
});

app.get('/api/admin/export.csv', async (c) => {
  const user = c.get('user');
  const scope = getRoleFilterScope(
    user,
    c.req.query('department'),
    c.req.query('createdByEmail')
  );

  let rowsResults: PackingRequestRecord[] = [];
  if (!scope.emptyResult) {
    const { whereSql, bindings } = buildFilterWhereClause({
      q: c.req.query('q'),
      status: c.req.query('status'),
      salesChannel: c.req.query('salesChannel'),
      dateFrom: c.req.query('dateFrom'),
      dateTo: c.req.query('dateTo'),
      dateField: c.req.query('dateField'),
      department: scope.department,
      forcedDepartment: scope.forcedDepartment,
      onlyEmail: scope.onlyEmail,
      createdByEmail: scope.createdByEmail,
    });

    const rows = await c.env.DB.prepare(
      `SELECT * FROM packing_requests ${whereSql} ORDER BY created_at DESC LIMIT 5000`
    )
      .bind(...bindings)
      .all<PackingRequestRecord>();
    rowsResults = rows.results ?? [];
  }

  const showFee = canViewShippingFee(user.role);
  const headerRow = [
    'Mã phiếu yêu cầu',
    'Ngày tạo',
    'Email người tạo',
    'Trạng thái',
    'Kênh bán',
    'Đơn vị vận chuyển',
    'Mã vận đơn',
    ...(showFee ? ['Phí cước (VNĐ)'] : []),
    'Phòng ban',
    'Người yêu cầu',
    'Khách hàng / Tên tài khoản',
    'SĐT nhận hàng',
    'Địa chỉ giao hàng',
    'Tên hàng hóa',
    'Tổng số lượng',
    'Số tiền thu COD (VNĐ)',
    'Ngày mong muốn giao',
    'Ghi chú Sales',
    'Ghi chú nội bộ',
  ]
    .map(escapeCsvCell)
    .join(',');

  const dataRows = rowsResults.map((r) => {
    const items = parseStoredItems(r.items_json);
    return [
      r.request_code,
      formatDateTimeVn(r.created_at),
      r.created_by_email,
      STATUS_LABELS[r.status as RequestStatus] ?? r.status,
      r.sales_channel,
      r.shipping_carrier || getDefaultCarrierByDepartment(r.department),
      r.tracking_code ?? '',
      ...(showFee ? [getShippingFee(r) ?? ''] : []),
      r.department,
      r.requester_name,
      r.customer_name,
      r.customer_phone,
      r.shipping_address,
      r.items_text,
      items ? getTotalQuantity(items) : '',
      r.cod_amount,
      formatDateVn(r.desired_delivery_date),
      r.note_text,
      r.admin_note,
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  const csvContent = '\uFEFF' + [headerRow, ...dataRows].join('\r\n');
  const today = new Date().toISOString().slice(0, 10);

  return new Response(csvContent, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="miyako-yeu-cau-dong-goi-${today}.csv"`,
    },
  });
});

// Trưởng phòng xem danh sách nhân viên trong phòng của mình (Admin xem theo phòng tùy chọn)
app.get('/api/admin/department-staff', async (c) => {
  const user = c.get('user');
  if (user.role !== 'manager' && user.role !== 'admin') {
    return c.json({ error: 'Bạn không có quyền xem danh sách nhân viên phòng ban' }, 403);
  }

  const targetDept =
    user.role === 'manager' ? user.department : (c.req.query('department') ?? '').trim();

  if (user.role === 'manager' && !targetDept) {
    return c.json({ department: '', staff: [] });
  }

  const deptFilter = targetDept ? 'WHERE department = ?' : '';
  const deptBindings = targetDept ? [targetDept] : [];

  const [roleRows, reqRows] = await Promise.all([
    c.env.DB.prepare(
      `SELECT email, role, department, display_name FROM user_roles ${deptFilter}`
    )
      .bind(...deptBindings)
      .all<{ email: string; role: UserRole; department: string; display_name: string }>(),
    c.env.DB.prepare(
      `SELECT
        LOWER(created_by_email) AS email,
        MAX(requester_name) AS latest_name,
        department,
        COUNT(*) AS request_count,
        COALESCE(SUM(CASE WHEN status != 'cancelled' THEN cod_amount ELSE 0 END), 0) AS total_cod
       FROM packing_requests
       ${targetDept ? 'WHERE department = ? AND created_by_email != \'\'' : 'WHERE created_by_email != \'\''}
       GROUP BY LOWER(created_by_email), department`
    )
      .bind(...deptBindings)
      .all<{
        email: string;
        latest_name: string;
        department: string;
        request_count: number;
        total_cod: number;
      }>(),
  ]);

  const map = new Map<string, DepartmentStaffSummary>();

  for (const r of roleRows.results ?? []) {
    const key = r.email.trim().toLowerCase();
    map.set(key, {
      email: key,
      displayName: r.display_name || key,
      department: r.department,
      role: r.role,
      requestCount: 0,
      totalCod: 0,
    });
  }

  for (const r of reqRows.results ?? []) {
    const key = r.email.trim().toLowerCase();
    if (!key) continue;
    const existing = map.get(key);
    if (existing) {
      if (!existing.displayName || existing.displayName === key) {
        existing.displayName = r.latest_name || key;
      }
      existing.requestCount += r.request_count;
      existing.totalCod += r.total_cod;
    } else {
      map.set(key, {
        email: key,
        displayName: r.latest_name || key,
        department: r.department,
        role: 'staff',
        requestCount: r.request_count,
        totalCod: r.total_cod,
      });
    }
  }

  const staff = Array.from(map.values()).sort((a, b) => b.requestCount - a.requestCount);
  return c.json({ department: targetDept, staff });
});

app.post('/api/admin/department-staff', async (c) => {
  const user = c.get('user');
  if (user.role !== 'manager' && user.role !== 'admin') {
    return c.json({ error: 'Bạn không có quyền thêm nhân viên phòng ban' }, 403);
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Dữ liệu không hợp lệ' }, 400);
  }

  const parsed = z
    .object({
      email: z.string().trim().email('Email Google không hợp lệ'),
      displayName: z.string().trim().max(120).optional().default(''),
      department: z.string().trim().optional().default(''),
    })
    .safeParse(body);

  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ' }, 400);
  }

  const targetDept = user.role === 'manager' ? user.department : parsed.data.department;
  if (!(DEPARTMENTS as readonly string[]).includes(targetDept)) {
    return c.json({ error: 'Vui lòng chọn Phòng ban hợp lệ' }, 400);
  }

  const email = parsed.data.email.toLowerCase();
  const superAdmins = getSuperAdminEmails(c.env);
  if (superAdmins.includes(email)) {
    return c.json({ error: 'Không thể thay đổi quyền của Admin mặc định' }, 400);
  }

  const existing = await c.env.DB.prepare('SELECT role FROM user_roles WHERE email = ?')
    .bind(email)
    .first<{ role: string }>();

  if (existing && (existing.role === 'admin' || existing.role === 'warehouse' || existing.role === 'manager')) {
    return c.json(
      { error: `Email này đang giữ quyền "${existing.role}", không thể hạ xuống Nhân viên tại đây` },
      400
    );
  }

  const now = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO user_roles (email, role, department, display_name, added_by, created_at, updated_at)
     VALUES (?, 'staff', ?, ?, ?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET
       role = 'staff',
       department = excluded.department,
       display_name = CASE WHEN excluded.display_name != '' THEN excluded.display_name ELSE user_roles.display_name END,
       added_by = excluded.added_by,
       updated_at = excluded.updated_at`
  )
    .bind(email, targetDept, parsed.data.displayName, user.email, now, now)
    .run();

  return c.json({ ok: true, email, department: targetDept }, 201);
});

app.delete('/api/admin/department-staff/:email', async (c) => {
  const user = c.get('user');
  if (user.role !== 'manager' && user.role !== 'admin') {
    return c.json({ error: 'Bạn không có quyền gỡ nhân viên phòng ban' }, 403);
  }

  const targetEmail = decodeURIComponent(c.req.param('email') || '').trim().toLowerCase();
  if (!targetEmail) {
    return c.json({ error: 'Thiếu email nhân viên' }, 400);
  }

  if (user.role === 'manager') {
    await c.env.DB.prepare(
      "DELETE FROM user_roles WHERE email = ? AND role = 'staff' AND department = ?"
    )
      .bind(targetEmail, user.department)
      .run();
  } else {
    await c.env.DB.prepare("DELETE FROM user_roles WHERE email = ? AND role = 'staff'")
      .bind(targetEmail)
      .run();
  }

  return c.json({ ok: true });
});

// ==========================================
// 4. Quản lý phân quyền tài khoản (Chỉ Admin cao nhất)
// ==========================================
app.get('/api/admin/users', requireAdminRole, async (c) => {
  const superAdmins = getSuperAdminEmails(c.env);
  const rows = await c.env.DB.prepare(
    'SELECT email, role, department, display_name, added_by, created_at, updated_at FROM user_roles ORDER BY updated_at DESC'
  ).all<UserRoleRecord>();

  return c.json({
    superAdmins,
    users: rows.results ?? [],
  });
});

app.post('/api/admin/users', requireAdminRole, async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Dữ liệu không hợp lệ' }, 400);
  }

  const parsed = upsertUserRoleSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ' }, 400);
  }

  const email = parsed.data.email.toLowerCase();
  const superAdmins = getSuperAdminEmails(c.env);
  if (superAdmins.includes(email)) {
    return c.json({ error: 'Email này là Admin mặc định hệ thống, không thể thay đổi quyền tại đây' }, 400);
  }

  const role = parsed.data.role;
  const department =
    role === 'manager' || role === 'staff' ? parsed.data.department : '';
  const displayName = parsed.data.displayName;
  const actor = c.get('user');
  const now = new Date().toISOString();

  await c.env.DB.prepare(
    `INSERT INTO user_roles (email, role, department, display_name, added_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET
       role = excluded.role,
       department = excluded.department,
       display_name = excluded.display_name,
       added_by = excluded.added_by,
       updated_at = excluded.updated_at`
  )
    .bind(email, role, department, displayName, actor.email, now, now)
    .run();

  return c.json({ ok: true, email, role, department }, 201);
});

app.delete('/api/admin/users/:email', requireAdminRole, async (c) => {
  const targetEmail = decodeURIComponent(c.req.param('email') || '').trim().toLowerCase();
  const superAdmins = getSuperAdminEmails(c.env);
  if (superAdmins.includes(targetEmail)) {
    return c.json({ error: 'Không thể xóa Admin mặc định từ cấu hình' }, 400);
  }

  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM user_roles WHERE email = ?').bind(targetEmail),
    c.env.DB.prepare('DELETE FROM admin_users WHERE email = ?').bind(targetEmail),
  ]);
  return c.json({ ok: true });
});

app.get('/api/admin/telegram-bot', requireAdminRole, async (c) => {
  return c.json(await getBotInfo(c.env));
});

app.put('/api/admin/telegram-bot', requireAdminRole, async (c) => {
  const parsed = telegramBotSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ' }, 400);
  }
  try {
    return c.json(await saveCustomBot(c.env, parsed.data.token, c.get('user').email));
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Không lưu được bot' }, 400);
  }
});

app.get('/api/admin/telegram-groups', requireAdminRole, async (c) => {
  const rows = await c.env.DB.prepare('SELECT department, chat_id FROM telegram_groups').all<{
    department: string;
    chat_id: string;
  }>();
  return c.json({
    groups: Object.fromEntries((rows.results ?? []).map((r) => [r.department, r.chat_id])),
  });
});

app.put('/api/admin/telegram-groups', requireAdminRole, async (c) => {
  const parsed = telegramGroupSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ' }, 400);
  }
  const { department, chatId } = parsed.data;
  if (chatId) {
    await c.env.DB.prepare(
      `INSERT INTO telegram_groups (department, chat_id, updated_by, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(department) DO UPDATE SET
         chat_id = excluded.chat_id, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
    )
      .bind(department, chatId, c.get('user').email, new Date().toISOString())
      .run();
  } else {
    await c.env.DB.prepare('DELETE FROM telegram_groups WHERE department = ?')
      .bind(department)
      .run();
  }
  return c.json({ department, chatId });
});

app.get('/api/admin/telegram-groups/discover', requireAdminRole, async (c) => {
  try {
    return c.json({ chats: await discoverTelegramChats(c.env) });
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'không rõ lý do';
    return c.json({ error: `Không tìm được nhóm từ Telegram (${reason})` }, 502);
  }
});

app.post('/api/admin/test-telegram', requireAdminRole, async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { department?: unknown };
  const department = DEPARTMENTS.find((d) => d === body.department);
  if (body.department !== undefined && !department) {
    return c.json({ ok: false, error: 'Phòng ban không hợp lệ' }, 400);
  }
  const res = await sendTestTelegram(c.env, c.get('user').email, department);
  if (!res.ok) {
    return c.json(
      { ok: false, error: res.error || 'Gửi Telegram thất bại', results: res.results },
      400
    );
  }
  return c.json({ ok: true, results: res.results });
});

app.all('*', (c) => {
  return c.env.ASSETS.fetch(c.req.raw);
});

export default app;
