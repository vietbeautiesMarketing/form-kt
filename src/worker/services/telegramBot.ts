import type { TelegramBotInfo } from '../../shared/schema';
import type { Env } from '../types';

const TOKEN_SETTING_KEY = 'telegram_bot_token';
const IV_BYTES = 12;

export function normalizeBotToken(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/^bot(?=\d+:)/i, '');
}

/** Token lưu trong database được mã hóa, để bản sao lưu database không làm lộ bot. */
async function getEncryptionKey(env: Env): Promise<CryptoKey> {
  const secret = (env.SESSION_SECRET ?? '').trim();
  if (!secret) throw new Error('Chưa cấu hình SESSION_SECRET nên không lưu được bot');
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${TOKEN_SETTING_KEY}:${secret}`)
  );
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function encryptToken(env: Env, token: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    await getEncryptionKey(env),
    new TextEncoder().encode(token)
  );
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(encrypted)));
}

async function decryptToken(env: Env, value: string): Promise<string> {
  const bytes = Uint8Array.from(atob(value), (ch) => ch.charCodeAt(0));
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.slice(0, IV_BYTES) },
    await getEncryptionKey(env),
    bytes.slice(IV_BYTES)
  );
  return new TextDecoder().decode(decrypted);
}

/** Bot Admin cài trên web; chưa cài hoặc đọc lỗi thì dùng bot mặc định trong cấu hình Worker. */
export async function getActiveBot(env: Env): Promise<{ token: string; isCustom: boolean }> {
  try {
    const row = await env.DB.prepare('SELECT value FROM app_settings WHERE key = ?')
      .bind(TOKEN_SETTING_KEY)
      .first<{ value: string }>();
    if (row) return { token: await decryptToken(env, row.value), isCustom: true };
  } catch (err) {
    console.error('Không đọc được bot Telegram đã cài, dùng bot mặc định:', err);
  }
  return { token: normalizeBotToken(env.TELEGRAM_BOT_TOKEN), isCustom: false };
}

/** Hỏi Telegram xem token còn dùng được không và là bot nào. */
async function fetchBotIdentity(token: string): Promise<{ name: string; username: string }> {
  let res: Response;
  try {
    res = await fetch(`https://api.telegram.org/bot${token}/getMe`);
  } catch {
    throw new Error('Không kết nối được Telegram, vui lòng thử lại');
  }
  if (res.status === 401 || res.status === 404) {
    throw new Error('Token bot không đúng hoặc đã bị thu hồi');
  }
  const data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    result?: { first_name: string; username: string };
  } | null;
  if (!data?.ok || !data.result) throw new Error(`Telegram báo lỗi (HTTP ${res.status})`);
  return { name: data.result.first_name, username: data.result.username };
}

export async function getBotInfo(env: Env): Promise<TelegramBotInfo> {
  const { token, isCustom } = await getActiveBot(env);
  if (!token) return { isCustom, error: 'Chưa cấu hình TELEGRAM_BOT_TOKEN' };
  try {
    return { isCustom, ...(await fetchBotIdentity(token)) };
  } catch (err) {
    return { isCustom, error: err instanceof Error ? err.message : 'Lỗi kết nối Telegram' };
  }
}

/** Chỉ lưu khi Telegram xác nhận token dùng được. */
export async function saveCustomBot(
  env: Env,
  token: string,
  updatedBy: string
): Promise<TelegramBotInfo> {
  const identity = await fetchBotIdentity(token);
  await env.DB.prepare(
    `INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  )
    .bind(TOKEN_SETTING_KEY, await encryptToken(env, token), updatedBy, new Date().toISOString())
    .run();
  return { isCustom: true, ...identity };
}

export async function removeCustomBot(env: Env): Promise<void> {
  await env.DB.prepare('DELETE FROM app_settings WHERE key = ?').bind(TOKEN_SETTING_KEY).run();
}
