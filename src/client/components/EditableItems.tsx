import { useState, type ReactNode } from 'react';
import { Loader2, Pencil } from 'lucide-react';
import {
  parseStoredItems,
  updateItemsSchema,
  type PackingRequestRecord,
  type RequestItem,
} from '../../shared/schema';
import { sendJson, toErrorNotice, type Notice } from '../utils/api';
import { ItemRowsInput, toRequestItems, type ItemRow } from './ItemRowsInput';
import { NoticeText } from './NoticeText';

interface EditableItemsProps {
  request: PackingRequestRecord;
  canEdit: boolean;
  onSaved: (updated: PackingRequestRecord) => void;
  /** Bảng hàng hóa chỉ xem */
  children: ReactNode;
}

function toRows(items: RequestItem[]): ItemRow[] {
  return items.map((item) => ({ name: item.name, quantity: String(item.quantity) }));
}

export function EditableItems({ request, canEdit, onSaved, children }: EditableItemsProps) {
  const [rows, setRows] = useState<ItemRow[] | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  // Đơn cũ chưa tách số lượng thì không sửa theo dòng được
  const items = parseStoredItems(request.items_json);

  function startEditing() {
    if (!items) return;
    setRows(toRows(items));
    setErrors({});
    setNotice(null);
  }

  async function handleSave() {
    if (!rows) return;
    const parsed = updateItemsSchema.safeParse({ items: toRequestItems(rows) });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) next[issue.path.join('.')] ??= issue.message;
      setErrors(next);
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const updated = await sendJson<PackingRequestRecord>(
        `/api/admin/requests/${encodeURIComponent(request.id)}/items`,
        'PUT',
        parsed.data
      );
      onSaved(updated);
      setRows(null);
      setNotice({ ok: true, text: 'Đã lưu. Bấm "Gửi lại Telegram" nếu cần báo nhóm.' });
    } catch (err) {
      setNotice(toErrorNotice(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">Tên hàng hóa</h3>
        {canEdit && items && !rows && (
          <button
            type="button"
            onClick={startEditing}
            aria-label="Sửa hàng hóa"
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
          >
            <Pencil className="h-3.5 w-3.5" />
            Sửa
          </button>
        )}
      </div>
      {rows ? (
        <>
          <ItemRowsInput
            rows={rows}
            onChange={(next) => {
              setRows(next);
              setErrors({});
            }}
            errors={errors}
          />
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#E86F33] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#D4581F] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Lưu hàng hóa
            </button>
            <button
              type="button"
              onClick={() => {
                setRows(null);
                setNotice(null);
              }}
              disabled={saving}
              className="cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Hủy
            </button>
          </div>
        </>
      ) : (
        children
      )}
      <NoticeText notice={notice} />
    </div>
  );
}
