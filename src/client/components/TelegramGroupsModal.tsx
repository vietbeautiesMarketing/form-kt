import { useCallback, useEffect, useState } from 'react';
import { Loader2, Search, Send, X } from 'lucide-react';
import { DEPARTMENTS, type Department, type TelegramChatOption } from '../../shared/schema';

interface TelegramGroupsModalProps {
  open: boolean;
  onClose: () => void;
}

type ChatIds = Record<string, string>;

interface Notice {
  ok: boolean;
  text: string;
}

const API_URL = '/api/admin/telegram-groups';
const SHARED_KEY = 'shared';

const SECONDARY_BUTTON =
  'inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || 'Có lỗi xảy ra, vui lòng thử lại');
  return data;
}

function sendJson<T>(url: string, method: string, body: unknown): Promise<T> {
  return requestJson<T>(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function toErrorNotice(err: unknown): Notice {
  return { ok: false, text: err instanceof Error ? err.message : 'Lỗi kết nối máy chủ' };
}

function NoticeText({ notice }: { notice: Notice | undefined }) {
  if (!notice) return null;
  return (
    <p
      role="status"
      className={`mt-2 text-xs font-medium ${notice.ok ? 'text-emerald-700' : 'text-red-600'}`}
    >
      {notice.text}
    </p>
  );
}

export function TelegramGroupsModal({ open, onClose }: TelegramGroupsModalProps) {
  const [saved, setSaved] = useState<ChatIds>({});
  const [drafts, setDrafts] = useState<ChatIds>({});
  const [loading, setLoading] = useState(false);
  /** Khóa của thao tác đang chạy, vd. "save:Phòng KD1" */
  const [busy, setBusy] = useState<string | null>(null);
  const [notices, setNotices] = useState<Record<string, Notice>>({});
  const [chats, setChats] = useState<TelegramChatOption[]>([]);

  const load = useCallback(async () => {
    const { groups } = await requestJson<{ groups: ChatIds }>(API_URL);
    setSaved(groups);
    return groups;
  }, []);

  useEffect(() => {
    if (!open) return;
    setNotices({});
    setChats([]);
    setLoading(true);
    load()
      .then(setDrafts)
      .catch((err) => setNotices({ load: toErrorNotice(err) }))
      .finally(() => setLoading(false));
  }, [open, load]);

  if (!open) return null;

  async function run(action: string, noticeKey: string, task: () => Promise<Notice>) {
    setBusy(`${action}:${noticeKey}`);
    let notice: Notice;
    try {
      notice = await task();
    } catch (err) {
      notice = toErrorNotice(err);
    }
    setNotices((prev) => ({ ...prev, [noticeKey]: notice }));
    setBusy(null);
  }

  function handleSave(department: Department) {
    const chatId = (drafts[department] ?? '').trim();
    return run('save', department, async () => {
      await sendJson(API_URL, 'PUT', { department, chatId });
      setSaved((prev) => ({ ...prev, [department]: chatId }));
      setDrafts((prev) => ({ ...prev, [department]: chatId }));
      return {
        ok: true,
        text: chatId ? 'Đã lưu. Bấm "Gửi thử" để kiểm tra.' : 'Đã gỡ, đơn sẽ báo vào nhóm chung.',
      };
    });
  }

  function handleTest(key: string, department?: Department) {
    return run('test', key, async () => {
      await sendJson('/api/admin/test-telegram', 'POST', { department });
      if (department) {
        // Telegram có thể vừa đổi mã nhóm và server đã tự lưu mã mới
        const groups = await load();
        setDrafts((prev) => ({ ...prev, [department]: groups[department] ?? '' }));
      }
      return { ok: true, text: 'Đã gửi tin thử, mở nhóm Telegram để xem.' };
    });
  }

  function handleDiscover() {
    return run('discover', 'discover', async () => {
      const { chats: found } = await requestJson<{ chats: TelegramChatOption[] }>(
        `${API_URL}/discover`
      );
      setChats(found);
      return found.length > 0
        ? { ok: true, text: `Tìm thấy ${found.length} nhóm. Chọn nhóm cho từng phòng rồi bấm Lưu.` }
        : {
            ok: false,
            text: 'Chưa thấy nhóm nào. Gỡ bot khỏi nhóm rồi thêm lại, sau đó bấm Tìm nhóm lần nữa.',
          };
    });
  }

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-2.5 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="telegramGroupsTitle"
        className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3.5 sm:px-6 sm:py-4">
          <div>
            <h2 id="telegramGroupsTitle" className="text-lg font-bold text-slate-900">
              Nhóm Telegram
            </h2>
            <p className="text-xs text-slate-500">Đơn của phòng nào báo vào nhóm của phòng đó</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-4 sm:p-6">
          <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-4">
            <ol className="list-decimal space-y-1 pl-4 text-sm text-slate-700">
              <li>Thêm bot vào nhóm Telegram của từng phòng.</li>
              <li>Bấm "Tìm nhóm" và chọn nhóm cho phòng.</li>
              <li>Bấm "Lưu", rồi "Gửi thử".</li>
            </ol>
            <button
              type="button"
              onClick={handleDiscover}
              disabled={busy !== null}
              className={`${SECONDARY_BUTTON} mt-3`}
            >
              {busy === 'discover:discover' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Search className="h-4 w-4 text-sky-600" />
              )}
              Tìm nhóm
            </button>
            <NoticeText notice={notices.discover} />
          </div>

          <NoticeText notice={notices.load} />
          {loading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
            </div>
          ) : (
            !notices.load &&
            DEPARTMENTS.map((department) => {
              const draft = drafts[department] ?? '';
              const savedId = saved[department] ?? '';
              const changed = draft.trim() !== savedId;
              const inputId = `telegram-${department}`;
              return (
                <div key={department} className="rounded-xl border border-slate-200 p-4">
                  <label htmlFor={inputId} className="text-sm font-bold text-slate-900">
                    {department}
                  </label>
                  {!savedId && (
                    <span className="ml-2 text-xs text-amber-700">
                      Chưa cài, đang báo vào nhóm chung
                    </span>
                  )}
                  {chats.length > 0 && (
                    <select
                      aria-label={`Chọn nhóm cho ${department}`}
                      value={chats.some((chat) => chat.id === draft) ? draft : ''}
                      onChange={(e) =>
                        setDrafts((prev) => ({ ...prev, [department]: e.target.value }))
                      }
                      className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#E86F33] focus:outline-none"
                    >
                      <option value="" disabled>
                        Chọn nhóm vừa tìm thấy
                      </option>
                      {chats.map((chat) => (
                        <option key={chat.id} value={chat.id}>
                          {chat.title}
                        </option>
                      ))}
                    </select>
                  )}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <input
                      id={inputId}
                      type="text"
                      value={draft}
                      onChange={(e) =>
                        setDrafts((prev) => ({ ...prev, [department]: e.target.value }))
                      }
                      placeholder="Mã nhóm, ví dụ -1001234567890"
                      className="min-w-0 flex-1 basis-48 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#E86F33] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleSave(department)}
                      disabled={!changed || busy !== null}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-[#E86F33] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#D4581F] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {busy === `save:${department}` && <Loader2 className="h-4 w-4 animate-spin" />}
                      Lưu
                    </button>
                    <button
                      type="button"
                      onClick={() => handleTest(department, department)}
                      disabled={!savedId || changed || busy !== null}
                      className={SECONDARY_BUTTON}
                    >
                      {busy === `test:${department}` ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Send className="h-4 w-4 text-sky-600" />
                      )}
                      Gửi thử
                    </button>
                  </div>
                  <NoticeText notice={notices[department]} />
                </div>
              );
            })
          )}

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold text-slate-900">Nhóm chung (dự phòng)</div>
                <p className="mt-0.5 text-xs text-slate-500">
                  Chỉ nhận đơn khi phòng chưa cài nhóm hoặc gửi vào nhóm phòng bị lỗi.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleTest(SHARED_KEY)}
                disabled={busy !== null}
                className={SECONDARY_BUTTON}
              >
                {busy === `test:${SHARED_KEY}` ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4 text-sky-600" />
                )}
                Gửi thử
              </button>
            </div>
            <NoticeText notice={notices[SHARED_KEY]} />
          </div>
        </div>
      </div>
    </div>
  );
}
