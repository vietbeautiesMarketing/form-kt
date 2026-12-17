import {
  formatDateTimeVn,
  formatDateVn,
  formatVnd,
  getDefaultCarrier,
  getTotalQuantity,
  isMarketplaceChannel,
  type AttachmentInput,
  type CreateRequestInput,
} from '../../shared/schema';
import type { Env } from '../types';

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

function normalizeBotToken(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/^bot(?=\d+:)/i, '');
}

async function sendTelegramMessage(
  token: string,
  chatId: string,
  basePayload: Record<string, unknown>
): Promise<TelegramSendResult> {
  const sendOnce = async (targetChatId: string) => {
    return fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...basePayload, chat_id: targetChatId }),
    });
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
      console.warn(`Nhóm Telegram ${chatId} đã đổi sang ${migratedTo}. Nên cập nhật TELEGRAM_CHAT_ID.`);
      return { ok: true, chatId, migratedTo };
    }
    const retryText = await retryRes.text().catch(() => '');
    errDescription = `Retry ${migratedTo} thất bại (${retryRes.status}): ${retryText}`;
  }

  console.error(`Gửi Telegram thất bại tới chat ${chatId}:`, errDescription);
  return { ok: false, chatId, error: errDescription };
}

async function broadcastTelegram(
  env: Env,
  basePayload: Record<string, unknown>
): Promise<{ ok: boolean; results: TelegramSendResult[]; error?: string }> {
  const token = normalizeBotToken(env.TELEGRAM_BOT_TOKEN);
  const chatIdsRaw = (env.TELEGRAM_CHAT_ID ?? '').trim();

  if (!token) {
    return { ok: false, results: [], error: 'Chưa cấu hình TELEGRAM_BOT_TOKEN' };
  }
  if (!chatIdsRaw) {
    return { ok: false, results: [], error: 'Chưa cấu hình TELEGRAM_CHAT_ID' };
  }

  const chatIds = chatIdsRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (chatIds.length === 0) {
    return { ok: false, results: [], error: 'TELEGRAM_CHAT_ID đang trống' };
  }

  const threadIdNum = Number((env.TELEGRAM_THREAD_ID ?? '').trim());
  const payload =
    Number.isInteger(threadIdNum) && threadIdNum > 0
      ? { ...basePayload, message_thread_id: threadIdNum }
      : basePayload;

  const results: TelegramSendResult[] = [];
  for (const chatId of chatIds) {
    results.push(await sendTelegramMessage(token, chatId, payload));
  }

  const failed = results.filter((r) => !r.ok);
  return {
    ok: failed.length === 0,
    results,
    error: failed.length > 0 ? failed.map((f) => `${f.chatId}: ${f.error}`).join('; ') : undefined,
  };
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

export async function sendNewRequestTelegram(
  env: Env,
  record: {
    id: string;
    createdAt: string;
    createdByEmail?: string;
    data: CreateRequestInput;
    attachments: AttachmentInput[];
  }
): Promise<{ ok: boolean; results: TelegramSendResult[] }> {
  const { data, attachments } = record;
  const itemsLines = data.items
    .map((item, i) => `  ${i + 1}. ${escapeTelegramHtml(item.name)} x${item.quantity}`)
    .join('\n');

  const isMarketplace = isMarketplaceChannel(data.salesChannel);
  const carrier = getDefaultCarrier(data.salesChannel, data.department);
  const lines = [
    `📦 <b>YÊU CẦU ĐÓNG GÓI MỚI — MIYAKO HOME</b>`,
    ``,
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

  const out = await broadcastTelegram(env, basePayload);
  if (!out.ok && out.error) {
    console.error('Telegram broadcast error:', out.error);
  }

  // Gửi kèm toàn bộ tệp đính kèm (ảnh + tài liệu PDF/Word/Excel...) trực tiếp từ R2
  const token = normalizeBotToken(env.TELEGRAM_BOT_TOKEN);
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
      const threadIdNum = Number((env.TELEGRAM_THREAD_ID ?? '').trim());
      const threadId = Number.isInteger(threadIdNum) && threadIdNum > 0 ? threadIdNum : null;

      for (const res of out.results) {
        if (!res.ok) continue;
        const targetChatId = res.migratedTo || res.chatId;
        await sendPhotosToChat(token, targetChatId, threadId, data.requestCode, loadedPhotos);
        await sendDocumentsToChat(token, targetChatId, threadId, data.requestCode, loadedDocs);
      }
    }
  }

  return { ok: out.ok, results: out.results };
}

export async function sendTestTelegram(
  env: Env,
  triggeredByEmail: string
): Promise<{ ok: boolean; results: TelegramSendResult[]; error?: string }> {
  return broadcastTelegram(env, {
    text: `✅ <b>Kết nối Telegram Bot Miyako Home thành công!</b>\n• Kiểm tra bởi: ${escapeTelegramHtml(
      triggeredByEmail
    )}`,
    parse_mode: 'HTML',
  });
}
