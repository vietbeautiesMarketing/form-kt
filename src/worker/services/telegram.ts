import {
  formatDateTimeVn,
  formatDateVn,
  formatVnd,
  getDefaultCarrier,
  getTotalQuantity,
  isMarketplaceChannel,
  STATUS_LABELS,
  type AttachmentInput,
  type CreateRequestInput,
  type RequestStatus,
  type TelegramChatOption,
} from '../../shared/schema';
import type { Env } from '../types';
import { getActiveBotToken } from './telegramBot';

export interface TelegramSendResult {
  ok: boolean;
  chatId: string;
  migratedTo?: string;
  error?: string;
}

const TELEGRAM_PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const TELEGRAM_MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const TELEGRAM_MAX_DOC_BYTES = 50 * 1024 * 1024;

interface LoadedAttachment {
  fileName: string;
  contentType: string;
  buffer: ArrayBuffer;
}

function escapeTelegramHtml(raw: string): string {
  return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function sendTelegramMessage(
  token: string,
  chatId: string,
  basePayload: Record<string, unknown>
): Promise<TelegramSendResult> {
  const sendOnce = async (targetChatId: string) => {
    try {
      return await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...basePayload, chat_id: targetChatId }),
      });
    } catch {
      return new Response('Không kết nối được Telegram', { status: 503 });
    }
  };

  const res = await sendOnce(chatId);
  if (res.ok) {
    return { ok: true, chatId };
  }

  let errDescription = `HTTP ${res.status}`;
  let migratedTo: string | undefined;

  try {
    const errJson = (await res.json()) as {
      description?: string;
      parameters?: { migrate_to_chat_id?: number };
    };
    if (errJson.description) errDescription = errJson.description;
    if (errJson.parameters?.migrate_to_chat_id) {
      migratedTo = String(errJson.parameters.migrate_to_chat_id);
    }
  } catch {
    // ignore json parse error
  }

  if (migratedTo) {
    const retryRes = await sendOnce(migratedTo);
    if (retryRes.ok) {
      console.warn(`Nhóm Telegram ${chatId} đã đổi sang ${migratedTo}. `);
      return { ok: true, chatId, migratedTo };
    }
    const retryText = await retryRes.text().catch(() => '');
    errDescription = `Retry ${migratedTo} thất bại (${retryRes.status}): ${retryText}`;
  }

  console.error(`Gửi Telegram thất bại tới chat ${chatId}:`, errDescription);
  return { ok: false, chatId, error: errDescription };
}

interface TelegramTarget {
  chatId: string;
  threadId: number | null;
}

interface BroadcastResult {
  ok: boolean;
  results: TelegramSendResult[];
  error?: string;
}

/** Nhóm chung (cấu hình Worker): dự phòng khi phòng chưa cài nhóm riêng hoặc gửi bị lỗi. */
function getSharedTargets(env: Env): TelegramTarget[] {
  const threadIdNum = Number((env.TELEGRAM_THREAD_ID ?? '').trim());
  const threadId = Number.isInteger(threadIdNum) && threadIdNum > 0 ? threadIdNum : null;
  return (env.TELEGRAM_CHAT_ID ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((chatId) => ({ chatId, threadId }));
}

async function getDepartmentTarget(env: Env, department: string): Promise<TelegramTarget | null> {
  const row = await env.DB.prepare('SELECT chat_id FROM telegram_groups WHERE department = ?')
    .bind(department)
    .first<{ chat_id: string }>();
  return row?.chat_id ? { chatId: row.chat_id, threadId: null } : null;
}

async function broadcastTelegram(
  env: Env,
  basePayload: Record<string, unknown>,
  targets: TelegramTarget[]
): Promise<BroadcastResult> {
  const token = await getActiveBotToken(env);
  if (!token) {
    return { ok: false, results: [], error: 'Chưa cấu hình TELEGRAM_BOT_TOKEN' };
  }
  if (targets.length === 0) {
    return { ok: false, results: [], error: 'Chưa cấu hình TELEGRAM_CHAT_ID' };
  }

  const results: TelegramSendResult[] = [];
  for (const { chatId, threadId } of targets) {
    const payload = threadId ? { ...basePayload, message_thread_id: threadId } : basePayload;
    results.push(await sendTelegramMessage(token, chatId, payload));
  }

  const failed = results.filter((r) => !r.ok);
  return {
    ok: failed.length === 0,
    results,
    error: failed.length > 0 ? failed.map((f) => `${f.chatId}: ${f.error}`).join('; ') : undefined,
  };
}

/** Gửi vào nhóm của phòng; Telegram báo nhóm đã đổi mã thì lưu luôn mã mới. */
async function sendToDepartment(
  env: Env,
  basePayload: Record<string, unknown>,
  target: TelegramTarget
): Promise<BroadcastResult> {
  const out = await broadcastTelegram(env, basePayload, [target]);
  const migratedTo = out.results[0]?.migratedTo;
  if (migratedTo) {
    await env.DB.prepare('UPDATE telegram_groups SET chat_id = ? WHERE chat_id = ?')
      .bind(migratedTo, target.chatId)
      .run();
  }
  return out;
}

async function loadFromR2(
  bucket: R2Bucket,
  list: AttachmentInput[]
): Promise<LoadedAttachment[]> {
  const loaded: LoadedAttachment[] = [];
  for (const att of list) {
    try {
      const obj = await bucket.get(att.r2Key);
      if (!obj) continue;
      const buffer = await obj.arrayBuffer();
      loaded.push({
        fileName: att.fileName,
        contentType: att.contentType,
        buffer,
      });
    } catch (err) {
      console.error(`Lỗi đọc tệp từ R2 (${att.r2Key}):`, err);
    }
  }
  return loaded;
}

async function sendPhotosToChat(
  token: string,
  chatId: string,
  threadId: number | null,
  requestCode: string,
  photos: LoadedAttachment[]
): Promise<void> {
  if (photos.length === 0) return;

  const caption = `📎 Ảnh đính kèm phiếu <code>${escapeTelegramHtml(requestCode)}</code>`;
  const form = new FormData();
  form.append('chat_id', chatId);
  if (threadId) {
    form.append('message_thread_id', String(threadId));
  }

  if (photos.length === 1) {
    const p = photos[0];
    form.append('caption', caption);
    form.append('parse_mode', 'HTML');
    form.append('photo', new Blob([p.buffer], { type: p.contentType }), p.fileName);

    const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
      method: 'POST',
      body: form,
    });
    if (!res.ok) {
      console.error(`Gửi ảnh Telegram thất bại (${res.status}):`, await res.text().catch(() => ''));
    }
    return;
  }

  const media = photos.map((_, idx) => ({
    type: 'photo',
    media: `attach://photo${idx}`,
    ...(idx === 0 ? { caption, parse_mode: 'HTML' } : {}),
  }));
  form.append('media', JSON.stringify(media));
  photos.forEach((p, idx) => {
    form.append(`photo${idx}`, new Blob([p.buffer], { type: p.contentType }), p.fileName);
  });

  const res = await fetch(`https://api.telegram.org/bot${token}/sendMediaGroup`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    console.error(`Gửi album ảnh Telegram thất bại (${res.status}):`, await res.text().catch(() => ''));
  }
}

async function sendDocumentsToChat(
  token: string,
  chatId: string,
  threadId: number | null,
  requestCode: string,
  docs: LoadedAttachment[]
): Promise<void> {
  if (docs.length === 0) return;

  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];
    const form = new FormData();
    form.append('chat_id', chatId);
    if (threadId) {
      form.append('message_thread_id', String(threadId));
    }
    if (i === 0) {
      form.append('caption', `📄 Tệp đính kèm phiếu <code>${escapeTelegramHtml(requestCode)}</code>`);
      form.append('parse_mode', 'HTML');
    }
    form.append('document', new Blob([doc.buffer], { type: doc.contentType }), doc.fileName);

    const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
      method: 'POST',
      body: form,
    });
    if (!res.ok) {
      console.error(
        `Gửi tệp "${doc.fileName}" Telegram thất bại (${res.status}):`,
        await res.text().catch(() => '')
      );
    }
  }
}

/** Các trường của đơn dùng trong tin nhắn; lấy được từ form lẫn từ database. */
type TelegramOrder = Pick<
  CreateRequestInput,
  | 'requestCode'
  | 'department'
  | 'trackingCode'
  | 'requesterName'
  | 'customerName'
  | 'customerPhone'
  | 'shippingAddress'
  | 'codAmount'
  | 'desiredDeliveryDate'
  | 'items'
  | 'noteText'
> & { salesChannel: string };

export async function sendNewRequestTelegram(
  env: Env,
  record: {
    id: string;
    createdAt: string;
    createdByEmail?: string;
    data: TelegramOrder;
    attachments: AttachmentInput[];
    /** Chỉ truyền khi gửi lại đơn đã có: ghi rõ là gửi lại, kèm trạng thái và ĐVVC hiện tại */
    resend?: { status: RequestStatus; shippingCarrier: string };
  }
): Promise<{ ok: boolean; sentToDepartment: boolean; error?: string }> {
  const { data, attachments, resend } = record;
  const itemsLines = data.items
    .map((item, i) => `  ${i + 1}. ${escapeTelegramHtml(item.name)} x${item.quantity}`)
    .join('\n');

  const isMarketplace = isMarketplaceChannel(data.salesChannel);
  const carrier = resend?.shippingCarrier || getDefaultCarrier(data.salesChannel, data.department);
  const lines = [
    resend
      ? `🔁 <b>GỬI LẠI YÊU CẦU ĐÓNG GÓI — MIYAKO HOME</b>`
      : `📦 <b>YÊU CẦU ĐÓNG GÓI MỚI — MIYAKO HOME</b>`,
    ``,
    ...(resend ? [`• <b>Trạng thái:</b> ${STATUS_LABELS[resend.status]}`] : []),
    `• <b>Mã phiếu:</b> <code>${escapeTelegramHtml(data.requestCode)}</code>`,
    `• <b>Kênh bán:</b> <b>${escapeTelegramHtml(data.salesChannel)}</b>`,
    `• <b>Phòng ban:</b> ${escapeTelegramHtml(data.department)}`,
    ...(carrier ? [`• <b>Đơn vị vận chuyển:</b> <b>${escapeTelegramHtml(carrier)}</b>`] : []),
    ...(data.trackingCode
      ? [`• <b>Mã vận đơn:</b> <code>${escapeTelegramHtml(data.trackingCode)}</code>`]
      : []),
    `• <b>Người yêu cầu:</b> ${escapeTelegramHtml(data.requesterName)}`,
    `• <b>${isMarketplace ? 'Tên tài khoản' : 'Khách hàng'}:</b> ${escapeTelegramHtml(data.customerName)}`,
    ...(data.customerPhone
      ? [`• <b>SĐT nhận:</b> ${escapeTelegramHtml(data.customerPhone)}`]
      : []),
    ...(data.shippingAddress
      ? [`• <b>Địa chỉ:</b> ${escapeTelegramHtml(data.shippingAddress)}`]
      : []),
    ...(isMarketplace
      ? []
      : [`• <b>Tiền thu COD:</b> <b>${escapeTelegramHtml(formatVnd(data.codAmount))}</b>`]),
    `• <b>Ngày mong muốn giao:</b> ${escapeTelegramHtml(formatDateVn(data.desiredDeliveryDate))}`,
    `• <b>Đính kèm:</b> ${attachments.length} tệp`,
    ...(record.createdByEmail
      ? [`• <b>Email tạo đơn:</b> ${escapeTelegramHtml(record.createdByEmail)}`]
      : []),
    `• <b>Thời gian tạo:</b> ${escapeTelegramHtml(formatDateTimeVn(record.createdAt))}`,
    ``,
    `<b>Danh sách hàng hóa:</b>`,
    itemsLines,
    `<b>Tổng số lượng:</b> ${getTotalQuantity(data.items)}`,
  ];

  if (data.noteText) {
    lines.push('', `📝 <b>Ghi chú:</b> ${escapeTelegramHtml(data.noteText)}`);
  }

  const baseUrl = (env.APP_BASE_URL ?? '').trim().replace(/\/+$/, '');
  const adminLink = baseUrl.startsWith('https://')
    ? `${baseUrl}/admin?id=${encodeURIComponent(record.id)}`
    : '';

  const basePayload: Record<string, unknown> = {
    text: lines.join('\n'),
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  };

  if (adminLink) {
    basePayload.reply_markup = {
      inline_keyboard: [[{ text: '🔎 Xem chi tiết phiếu', url: adminLink }]],
    };
  }

  const sharedTargets = getSharedTargets(env);
  const departmentTarget = await getDepartmentTarget(env, data.department).catch((err) => {
    console.error('Lỗi đọc nhóm Telegram của phòng:', err);
    return null;
  });

  let threadId: number | null = null;
  let out = departmentTarget ? await sendToDepartment(env, basePayload, departmentTarget) : null;
  const sentToDepartment = Boolean(out?.ok);
  if (!out?.ok) {
    if (out) {
      console.error(`Gửi nhóm Telegram ${data.department} thất bại:`, out.error);
      lines.unshift(
        `⚠️ <b>Không gửi được vào nhóm Telegram của ${escapeTelegramHtml(data.department)}</b>`,
        ``
      );
    }
    threadId = sharedTargets[0]?.threadId ?? null;
    out = await broadcastTelegram(env, { ...basePayload, text: lines.join('\n') }, sharedTargets);
    if (!out.ok) console.error('Telegram broadcast error:', out.error);
  }

  // Gửi kèm toàn bộ tệp đính kèm (ảnh + tài liệu PDF/Word/Excel...) trực tiếp từ R2
  const token = await getActiveBotToken(env);
  if (token && attachments.length > 0 && out.results.some((r) => r.ok)) {
    const photoInputs: AttachmentInput[] = [];
    const docInputs: AttachmentInput[] = [];

    for (const att of attachments) {
      const mime = att.contentType.split(';')[0].trim().toLowerCase();
      if (TELEGRAM_PHOTO_TYPES.has(mime) && att.fileSize > 0 && att.fileSize <= TELEGRAM_MAX_PHOTO_BYTES) {
        photoInputs.push(att);
      } else if (att.fileSize > 0 && att.fileSize <= TELEGRAM_MAX_DOC_BYTES) {
        docInputs.push(att);
      }
    }

    const [loadedPhotos, loadedDocs] = await Promise.all([
      loadFromR2(env.BUCKET, photoInputs),
      loadFromR2(env.BUCKET, docInputs),
    ]);

    if (loadedPhotos.length > 0 || loadedDocs.length > 0) {
      for (const res of out.results) {
        if (!res.ok) continue;
        const targetChatId = res.migratedTo || res.chatId;
        await sendPhotosToChat(token, targetChatId, threadId, data.requestCode, loadedPhotos);
        await sendDocumentsToChat(token, targetChatId, threadId, data.requestCode, loadedDocs);
      }
    }
  }

  return { ok: out.ok, sentToDepartment, error: out.error };
}

/** Có department: gửi thử nhóm của phòng đó; không có: gửi thử nhóm chung. */
export async function sendTestTelegram(
  env: Env,
  triggeredByEmail: string,
  department?: string
): Promise<BroadcastResult> {
  const payload = {
    text: [
      `✅ <b>Kết nối Telegram Bot Miyako Home thành công!</b>`,
      `• Nhóm nhận đơn: ${escapeTelegramHtml(department ?? 'Nhóm chung (dự phòng)')}`,
      `• Kiểm tra bởi: ${escapeTelegramHtml(triggeredByEmail)}`,
    ].join('\n'),
    parse_mode: 'HTML',
  };
  if (!department) return broadcastTelegram(env, payload, getSharedTargets(env));

  const target = await getDepartmentTarget(env, department);
  if (!target) return { ok: false, results: [], error: `${department} chưa cài nhóm Telegram` };
  return sendToDepartment(env, payload, target);
}

interface TelegramChat {
  id: number;
  type: string;
  title?: string;
}

interface TelegramUpdate {
  message?: { chat: TelegramChat; migrate_to_chat_id?: number };
  my_chat_member?: { chat: TelegramChat; new_chat_member: { status: string } };
}

/**
 * Các nhóm bot vừa được thêm vào hoặc có hoạt động gần đây (Telegram chỉ giữ khoảng 24 giờ).
 * Không gửi offset nên chỉ đọc, không xóa cập nhật nào.
 */
export async function discoverTelegramChats(env: Env): Promise<TelegramChatOption[]> {
  const token = await getActiveBotToken(env);
  if (!token) throw new Error('Chưa cấu hình TELEGRAM_BOT_TOKEN');

  const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates?limit=100`);
  const data = (await res.json()) as {
    ok: boolean;
    description?: string;
    result?: TelegramUpdate[];
  };
  if (!data.ok) throw new Error(data.description || `HTTP ${res.status}`);

  const found = new Map<string, string>();
  for (const { message, my_chat_member: member } of data.result ?? []) {
    const chat = member?.chat ?? message?.chat;
    if (!chat || (chat.type !== 'group' && chat.type !== 'supergroup')) continue;
    const id = String(chat.id);
    const left = member && ['left', 'kicked'].includes(member.new_chat_member.status);
    if (left || message?.migrate_to_chat_id) {
      found.delete(id);
    } else {
      found.set(id, chat.title || id);
    }
  }
  return [...found].map(([id, title]) => ({ id, title }));
}
