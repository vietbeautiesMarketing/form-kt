import { useState } from 'react';
import { Loader2, Send } from 'lucide-react';
import { requestJson, toErrorNotice, type Notice } from '../utils/api';
import { NoticeText } from './NoticeText';

export function ResendTelegramButton({ requestId }: { requestId: string }) {
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  async function handleClick() {
    setSending(true);
    setNotice(null);
    try {
      const { sentTo } = await requestJson<{ sentTo: string }>(
        `/api/admin/requests/${encodeURIComponent(requestId)}/resend-telegram`,
        { method: 'POST' }
      );
      setNotice({ ok: true, text: `Đã gửi vào ${sentTo}.` });
    } catch (err) {
      setNotice(toErrorNotice(err));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={handleClick}
        disabled={sending}
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {sending ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Send className="h-3.5 w-3.5 text-sky-600" />
        )}
        Gửi lại Telegram
      </button>
      <NoticeText notice={notice} />
    </div>
  );
}
