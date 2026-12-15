import {
  formatDateTimeVn,
  formatDateVn,
  formatVnd,
  type AttachmentInput,
  type CreateRequestInput,
} from '../../shared/schema';
import type { Env } from '../types';

function escapeTelegramHtml(raw: string): string {
  return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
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
): Promise<void> {
  const token = (env.TELEGRAM_BOT_TOKEN ?? '').trim();
  const chatIdsRaw = (env.TELEGRAM_CHAT_ID ?? '').trim();

  if (!token || !chatIdsRaw) {
    console.warn('Bỏ qua gửi Telegram: chưa cấu hình TELEGRAM_BOT_TOKEN hoặc TELEGRAM_CHAT_ID');
    return;
  }

  const chatIds = chatIdsRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (chatIds.length === 0) return;

  const { data, attachments } = record;
  const itemsLines = data.itemsText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, i) => `  ${i + 1}. ${escapeTelegramHtml(line)}`)
    .join('\n');

  const lines = [
    `📦 <b>YÊU CẦU ĐÓNG GÓI MỚI — MIYAKO HOME</b>`,
    ``,
    `• <b>Mã phiếu:</b> <code>${escapeTelegramHtml(data.requestCode)}</code>`,
    `• <b>Phòng ban:</b> ${escapeTelegramHtml(data.department)}`,
    `• <b>Người yêu cầu:</b> ${escapeTelegramHtml(data.requesterName)}`,
    `• <b>Khách hàng:</b> ${escapeTelegramHtml(data.customerName)}`,
    `• <b>SĐT nhận:</b> ${escapeTelegramHtml(data.customerPhone)}`,
    `• <b>Địa chỉ:</b> ${escapeTelegramHtml(data.shippingAddress)}`,
    `• <b>Tiền thu COD:</b> <b>${escapeTelegramHtml(formatVnd(data.codAmount))}</b>`,
    `• <b>Ngày mong muốn giao:</b> ${escapeTelegramHtml(formatDateVn(data.desiredDeliveryDate))}`,
    `• <b>Đính kèm:</b> ${attachments.length} tệp`,
    ...(record.createdByEmail
      ? [`• <b>Email tạo đơn:</b> ${escapeTelegramHtml(record.createdByEmail)}`]
      : []),
    `• <b>Thời gian tạo:</b> ${escapeTelegramHtml(formatDateTimeVn(record.createdAt))}`,
    ``,
    `<b>Danh sách hàng hóa:</b>`,
    itemsLines,
  ];

  if (data.noteText) {
    lines.push('', `📝 <b>Ghi chú:</b> ${escapeTelegramHtml(data.noteText)}`);
  }

  const text = lines.join('\n');

  const baseUrl = (env.APP_BASE_URL ?? '').trim().replace(/\/+$/, '');
  const adminLink = baseUrl.startsWith('https://')
    ? `${baseUrl}/admin?id=${encodeURIComponent(record.id)}`
    : '';

  const threadIdNum = Number((env.TELEGRAM_THREAD_ID ?? '').trim());
  const hasThreadId = Number.isInteger(threadIdNum) && threadIdNum > 0;

  for (const chatId of chatIds) {
    const bodyPayload: Record<string, unknown> = {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    };

    if (hasThreadId) {
      bodyPayload.message_thread_id = threadIdNum;
    }

    if (adminLink) {
      bodyPayload.reply_markup = {
        inline_keyboard: [[{ text: '🔎 Xem chi tiết phiếu', url: adminLink }]],
      };
    }

    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyPayload),
    });

    if (!res.ok) {
      const errText = await res.text();
      console.error(`Gửi Telegram thất bại tới chat ${chatId} (${res.status}):`, errText);
    }
  }
}
