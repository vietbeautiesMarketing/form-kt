import { Plus, Trash2 } from 'lucide-react';
import { MAX_ITEMS } from '../../shared/schema';
import { formatDigitsWithDots } from '../utils/number';

export interface ItemRow {
  name: string;
  quantity: string;
}

export const EMPTY_ITEM_ROW: ItemRow = { name: '', quantity: '1' };

/** Ô số lượng trống thành NaN để schema báo lỗi đúng ô. */
export function toRequestItems(rows: ItemRow[]) {
  return rows.map((row) => ({
    name: row.name,
    quantity: row.quantity === '' ? Number.NaN : Number(row.quantity),
  }));
}

interface ItemRowsInputProps {
  rows: ItemRow[];
  onChange: (rows: ItemRow[]) => void;
  /** Khóa dạng "items.0.name" */
  errors: Record<string, string>;
}

const INPUT_CLASSES =
  'w-full min-w-0 rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 transition focus:border-[#E86F33] focus:ring-2 focus:ring-[#E86F33]/20 focus:outline-none';

export function ItemRowsInput({ rows, onChange, errors }: ItemRowsInputProps) {
  const total = rows.reduce((sum, row) => sum + Number(row.quantity || 0), 0);

  function updateRow(index: number, patch: Partial<ItemRow>) {
    onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  return (
    <div className="mt-3">
      <div className="flex gap-2 text-xs font-semibold text-slate-500">
        <span className="flex-1">Tên hàng</span>
        <span className="w-20 text-center">Số lượng</span>
        <span className="w-8" />
      </div>
      <div className="mt-1.5 space-y-2">
        {rows.map((row, index) => {
          const nameError = errors[`items.${index}.name`];
          const quantityError = errors[`items.${index}.quantity`];
          return (
            <div key={index}>
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <input
                    type="text"
                    aria-label={`Tên hàng ${index + 1}`}
                    value={row.name}
                    onChange={(e) => updateRow(index, { name: e.target.value })}
                    placeholder={index === 0 ? 'Ví dụ: Tinh dầu khuếch tán Xử nữ' : 'Tên hàng'}
                    className={`${INPUT_CLASSES} ${nameError ? 'border-red-400' : 'border-slate-300'}`}
                  />
                </div>
                <div className="w-20 shrink-0">
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label={`Số lượng hàng ${index + 1}`}
                    value={row.quantity}
                    onChange={(e) =>
                      updateRow(index, { quantity: e.target.value.replace(/\D/g, '').slice(0, 6) })
                    }
                    className={`${INPUT_CLASSES} text-center ${
                      quantityError ? 'border-red-400' : 'border-slate-300'
                    }`}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => onChange(rows.filter((_, i) => i !== index))}
                  disabled={rows.length === 1}
                  aria-label={`Xóa hàng ${index + 1}`}
                  title="Xóa dòng này"
                  className="flex w-8 shrink-0 cursor-pointer justify-center rounded-md py-1.5 text-slate-400 transition hover:bg-red-50 hover:text-red-600 disabled:invisible"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              {(nameError || quantityError) && (
                <p className="mt-1 text-xs text-red-600">{nameError || quantityError}</p>
              )}
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => onChange([...rows, EMPTY_ITEM_ROW])}
        disabled={rows.length >= MAX_ITEMS}
        className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-[#E86F33] px-3 py-2 text-sm font-semibold text-[#D4581F] transition hover:bg-orange-50 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Plus className="h-4 w-4" />
        Thêm hàng
      </button>

      <div className="mt-3 flex items-center gap-2 border-t border-slate-200 pt-3 text-sm font-bold text-slate-900">
        <span className="flex-1">Tổng số lượng</span>
        <span className="w-20 text-center">{formatDigitsWithDots(String(total))}</span>
        <span className="w-8" />
      </div>
    </div>
  );
}
