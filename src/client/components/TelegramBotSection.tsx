import { useEffect, useState, type FormEvent } from 'react';
import { Bot, Loader2 } from 'lucide-react';
import type { TelegramBotInfo } from '../../shared/schema';
import { requestJson, sendJson, toErrorNotice, type Notice } from '../utils/api';
import { NoticeText } from './NoticeText';

const API_URL = '/api/admin/telegram-bot';

const SECONDARY_BUTTON =
  'cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50';

/** Bot gửi tin báo đơn; Admin đổi được khi bot đang dùng gặp trục trặc. */
export function TelegramBotSection({ onBotChanged }: { onBotChanged: () => void }) {
  const [bot, setBot] = useState<TelegramBotInfo | null>(null);
  const [editing, setEditing] = useState(false);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    requestJson<TelegramBotInfo>(API_URL)
      .then(setBot)
      .catch((err) => setNotice(toErrorNotice(err)));
  }, []);

  async function changeBot(request: () => Promise<TelegramBotInfo>) {
    setBusy(true);
    setNotice(null);
    try {
      const next = await request();
      setBot(next);
      setEditing(false);
      setToken('');
      setNotice({
        ok: true,
        text: 'Đã đổi bot. Nhớ thêm bot này vào các nhóm rồi bấm "Gửi thử" từng nhóm.',
      });
      onBotChanged();
    } catch (err) {
      setNotice(toErrorNotice(err));
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    changeBot(() => sendJson(API_URL, 'PUT', { token }));
  }

  return (
    <div className="rounded-xl border border-slate-200 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <Bot className="h-4 w-4 text-sky-600" />
            Bot gửi tin
          </div>
          {bot ? (
            <p className={`mt-0.5 text-sm ${bot.error ? 'text-red-600' : 'text-slate-700'}`}>
              {bot.error ?? `${bot.name} (@${bot.username})`}
              <span className="text-slate-500">
                {bot.isCustom ? ' · bot cài trên web' : ' · bot mặc định'}
              </span>
            </p>
          ) : (
            !notice && <p className="mt-0.5 text-sm text-slate-500">Đang kiểm tra...</p>
          )}
        </div>
        {!editing && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setEditing(true);
                setNotice(null);
              }}
              disabled={busy}
              className={SECONDARY_BUTTON}
            >
              Đổi bot
            </button>
            {bot?.isCustom && (
              <button
                type="button"
                onClick={() => changeBot(() => requestJson(API_URL, { method: 'DELETE' }))}
                disabled={busy}
                className={SECONDARY_BUTTON}
              >
                Dùng lại bot mặc định
              </button>
            )}
          </div>
        )}
      </div>

      {editing && (
        <form onSubmit={handleSubmit} className="mt-3">
          <label htmlFor="telegramBotToken" className="text-xs font-medium text-slate-600">
            Token bot mới (lấy từ @BotFather trong Telegram)
          </label>
          <input
            id="telegramBotToken"
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="123456789:AA..."
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#E86F33] focus:outline-none"
          />
          <div className="mt-2 flex gap-2">
            <button
              type="submit"
              disabled={busy || !token.trim()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#E86F33] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#D4581F] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Kiểm tra và lưu
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setToken('');
                setNotice(null);
              }}
              disabled={busy}
              className={SECONDARY_BUTTON}
            >
              Hủy
            </button>
          </div>
        </form>
      )}
      <NoticeText notice={notice} />
    </div>
  );
}
