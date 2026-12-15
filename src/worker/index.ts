import { Hono } from 'hono';
import {
  createRequestSchema,
  DEPARTMENTS,
  formatDateTimeVn,
  formatDateVn,
  isAllowedMimeType,
  MAX_FILE_SIZE_BYTES,
  REQUEST_STATUSES,
  STATUS_LABELS,
  updateRequestSchema,
  type AttachmentRecord,
  type PackingRequestRecord,
  type RequestStatus,
} from '../shared/schema';
import { requireCloudflareAccess } from './middleware/access';
import { sendNewRequestTelegram } from './services/telegram';
import type { AppVariables, Env } from './types';

const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

function sanitizeFileName(name: string): string {
  const base = name.split(/[/\\]/).pop() || 'file';
  const cleaned = base.replace(/[^\w.\-()\s\u00C0-\u024F\u1E00-\u1EFF]/g, '_').trim();
  return cleaned.slice(0, 120) || 'file';
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = String(value ?? '');
  // Ngăn chặn CSV formula injection khi mở bằng Excel
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function buildFilterWhereClause(params: {
  q?: string;
  department?: string;
  status?: string;
  dateFrom?: string;
  dateTo?: string;
  dateField?: string;
}): { whereSql: string; bindings: unknown[] } {
  const conditions: string[] = [];
  const bindings: unknown[] = [];

  const q = (params.q ?? '').trim();
  if (q) {
    const like = `%${q}%`;
    conditions.push(
      '(request_code LIKE ? OR requester_name LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ? OR items_text LIKE ? OR shipping_address LIKE ?)'
    );
    bindings.push(like, like, like, like, like, like);
  }

  if (params.department && (DEPARTMENTS as readonly string[]).includes(params.department)) {
    conditions.push('department = ?');
    bindings.push(params.department);
  }

  if (params.status && (REQUEST_STATUSES as readonly string[]).includes(params.status)) {
    conditions.push('status = ?');
    bindings.push(params.status);
  }

  const useDeliveryDate = params.dateField === 'desired_delivery_date';
  const dateFrom = (params.dateFrom ?? '').trim();
  const dateTo = (params.dateTo ?? '').trim();

  if (/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
    if (useDeliveryDate) {
      conditions.push('desired_delivery_date >= ?');
      bindings.push(dateFrom);
    } else {
      // Quy đổi ngày GMT+7 sang UTC ISO mốc đầu ngày (~17:00 UTC ngày trước)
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

// 1. Public API: Upload file đính kèm lên R2
app.post('/api/uploads', async (c) => {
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

// 2. Public API: Gửi phiếu yêu cầu đóng gói
app.post('/api/requests', async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Dữ liệu gửi lên không phải JSON hợp lệ' }, 400);
  }

  const parsed = createRequestSchema.safeParse(body);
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

  const data = parsed.data;

  // Xác minh toàn bộ file đính kèm thực sự tồn tại trên R2
  for (const att of data.attachments) {
    const obj = await c.env.BUCKET.head(att.r2Key);
    if (!obj) {
      return c.json(
        { error: `File đính kèm "${att.fileName}" không tồn tại hoặc đã hết hạn, vui lòng tải lại.` },
        400
      );
    }
  }

  const requestId = crypto.randomUUID();
  const now = new Date().toISOString();

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO packing_requests (
        id, request_code, requester_name, department,
        customer_name, customer_phone, shipping_address,
        items_text, cod_amount, desired_delivery_date,
        note_text, status, admin_note, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', '', ?, ?)`
    ).bind(
      requestId,
      data.requestCode,
      data.requesterName,
      data.department,
      data.customerName,
      data.customerPhone,
      data.shippingAddress,
      data.itemsText,
      data.codAmount,
      data.desiredDeliveryDate,
      data.noteText ?? '',
      now,
      now
    ),
  ];

  for (const att of data.attachments) {
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO request_attachments (
          id, request_id, r2_key, file_name, content_type, file_size, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        crypto.randomUUID(),
        requestId,
        att.r2Key,
        att.fileName,
        att.contentType,
        att.fileSize,
        now
      )
    );
  }

  await c.env.DB.batch(statements);

  c.executionCtx.waitUntil(
    sendNewRequestTelegram(c.env, {
      id: requestId,
      createdAt: now,
      data,
      attachments: data.attachments,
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

// 3. Admin API: Bảo vệ bởi Cloudflare Access
app.use('/api/admin/*', requireCloudflareAccess);

app.get('/api/admin/me', (c) => {
  return c.json({ email: c.get('adminEmail') });
});

app.get('/api/admin/requests', async (c) => {
  const q = c.req.query('q');
  const department = c.req.query('department');
  const status = c.req.query('status');
  const dateFrom = c.req.query('dateFrom');
  const dateTo = c.req.query('dateTo');
  const dateField = c.req.query('dateField');

  const page = Math.max(1, Number(c.req.query('page') || 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(c.req.query('pageSize') || 20) || 20));
  const offset = (page - 1) * pageSize;

  const { whereSql, bindings } = buildFilterWhereClause({
    q,
    department,
    status,
    dateFrom,
    dateTo,
    dateField,
  });

  const statsRow = await c.env.DB.prepare(
    `SELECT
      COUNT(*) AS totalCount,
      COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pendingCount,
      COALESCE(SUM(CASE WHEN status = 'packing' THEN 1 ELSE 0 END), 0) AS packingCount,
      COALESCE(SUM(CASE WHEN status = 'shipped' THEN 1 ELSE 0 END), 0) AS shippedCount,
      COALESCE(SUM(cod_amount), 0) AS totalCod
     FROM packing_requests
     ${whereSql}`
  )
    .bind(...bindings)
    .first<{
      totalCount: number;
      pendingCount: number;
      packingCount: number;
      shippedCount: number;
      totalCod: number;
    }>();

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
    items: listResult.results ?? [],
    total: statsRow?.totalCount ?? 0,
    page,
    pageSize,
    stats: {
      totalCount: statsRow?.totalCount ?? 0,
      pendingCount: statsRow?.pendingCount ?? 0,
      packingCount: statsRow?.packingCount ?? 0,
      shippedCount: statsRow?.shippedCount ?? 0,
      totalCod: statsRow?.totalCod ?? 0,
    },
  });
});

app.get('/api/admin/requests/:id', async (c) => {
  const id = c.req.param('id');
  const request = await c.env.DB.prepare('SELECT * FROM packing_requests WHERE id = ?')
    .bind(id)
    .first<PackingRequestRecord>();

  if (!request) {
    return c.json({ error: 'Không tìm thấy phiếu yêu cầu' }, 404);
  }

  const attachmentsResult = await c.env.DB.prepare(
    'SELECT * FROM request_attachments WHERE request_id = ? ORDER BY created_at ASC'
  )
    .bind(id)
    .all<AttachmentRecord>();

  return c.json({
    request,
    attachments: attachmentsResult.results ?? [],
  });
});

app.patch('/api/admin/requests/:id', async (c) => {
  const id = c.req.param('id');
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Dữ liệu JSON không hợp lệ' }, 400);
  }

  const parsed = updateRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Dữ liệu cập nhật không hợp lệ' }, 400);
  }

  const existing = await c.env.DB.prepare('SELECT * FROM packing_requests WHERE id = ?')
    .bind(id)
    .first<PackingRequestRecord>();

  if (!existing) {
    return c.json({ error: 'Không tìm thấy phiếu yêu cầu' }, 404);
  }

  const nextStatus = parsed.data.status ?? existing.status;
  const nextAdminNote = parsed.data.adminNote !== undefined ? parsed.data.adminNote : existing.admin_note;
  const now = new Date().toISOString();

  await c.env.DB.prepare(
    'UPDATE packing_requests SET status = ?, admin_note = ?, updated_at = ? WHERE id = ?'
  )
    .bind(nextStatus, nextAdminNote, now, id)
    .run();

  return c.json({
    ...existing,
    status: nextStatus,
    admin_note: nextAdminNote,
    updated_at: now,
  });
});

app.get('/api/admin/files/:id', async (c) => {
  const id = c.req.param('id');
  const att = await c.env.DB.prepare('SELECT * FROM request_attachments WHERE id = ?')
    .bind(id)
    .first<AttachmentRecord>();

  if (!att) {
    return c.json({ error: 'Không tìm thấy file đính kèm' }, 404);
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
  const { whereSql, bindings } = buildFilterWhereClause({
    q: c.req.query('q'),
    department: c.req.query('department'),
    status: c.req.query('status'),
    dateFrom: c.req.query('dateFrom'),
    dateTo: c.req.query('dateTo'),
    dateField: c.req.query('dateField'),
  });

  const rows = await c.env.DB.prepare(
    `SELECT * FROM packing_requests ${whereSql} ORDER BY created_at DESC LIMIT 5000`
  )
    .bind(...bindings)
    .all<PackingRequestRecord>();

  const headerRow = [
    'Mã phiếu yêu cầu',
    'Ngày tạo',
    'Trạng thái',
    'Phòng ban',
    'Người yêu cầu',
    'Khách hàng / Người nhận',
    'SĐT nhận hàng',
    'Địa chỉ giao hàng',
    'Tên hàng hóa',
    'Số tiền thu COD (VNĐ)',
    'Ngày mong muốn giao',
    'Ghi chú Sales',
    'Ghi chú nội bộ',
  ]
    .map(escapeCsvCell)
    .join(',');

  const dataRows = (rows.results ?? []).map((r) =>
    [
      r.request_code,
      formatDateTimeVn(r.created_at),
      STATUS_LABELS[r.status as RequestStatus] ?? r.status,
      r.department,
      r.requester_name,
      r.customer_name,
      r.customer_phone,
      r.shipping_address,
      r.items_text,
      r.cod_amount,
      formatDateVn(r.desired_delivery_date),
      r.note_text,
      r.admin_note,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  const csvContent = '\uFEFF' + [headerRow, ...dataRows].join('\r\n');
  const today = new Date().toISOString().slice(0, 10);

  return new Response(csvContent, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="miyako-yeu-cau-dong-goi-${today}.csv"`,
    },
  });
});

// Fallback cho các route không phải /api/* -> chuyển về Static Assets (SPA)
app.all('*', (c) => {
  return c.env.ASSETS.fetch(c.req.raw);
});

export default app;
