import { useEffect, useRef, useState } from 'react';
import { Loader2, LogOut, Send, Settings } from 'lucide-react';

interface SettingsMenuProps {
  /** Chỉ truyền cho Admin; không có thì ẩn mục Test Telegram. */
  onTestTelegram?: () => void;
  testingTelegram?: boolean;
  onLogout: () => void;
}

const ITEM_CLASSES =
  'flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-left text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none disabled:opacity-60';

export function SettingsMenu({ onTestTelegram, testingTelegram, onLogout }: SettingsMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(e: PointerEvent) {
      if (!containerRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    }
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  function run(action: () => void) {
    setOpen(false);
    action();
  }

  return (
    <div ref={containerRef} className="relative ml-auto">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label="Cài đặt"
        aria-expanded={open}
        title="Cài đặt"
        className={`inline-flex cursor-pointer items-center rounded-lg border border-slate-300 px-2.5 py-2 text-xs text-slate-600 transition hover:bg-slate-50 sm:text-sm ${
          open ? 'bg-slate-100' : 'bg-white'
        }`}
      >
        {/* Ký tự rỗng giữ chiều cao bằng các nút có chữ bên cạnh */}
        <span aria-hidden="true">&#8203;</span>
        {testingTelegram ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Settings className="h-4 w-4" />
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full z-30 mt-1.5 w-48 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
          {onTestTelegram && (
            <button
              type="button"
              onClick={() => run(onTestTelegram)}
              disabled={testingTelegram}
              className={ITEM_CLASSES}
            >
              <Send className="h-4 w-4 text-sky-600" />
              Test Telegram
            </button>
          )}
          <button
            type="button"
            onClick={() => run(onLogout)}
            className={`${ITEM_CLASSES} hover:text-red-600 ${
              onTestTelegram ? 'border-t border-slate-100' : ''
            }`}
          >
            <LogOut className="h-4 w-4" />
            Đăng xuất
          </button>
        </div>
      )}
    </div>
  );
}
