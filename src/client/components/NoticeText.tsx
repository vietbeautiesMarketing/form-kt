import type { Notice } from '../utils/api';

export function NoticeText({ notice }: { notice: Notice | null | undefined }) {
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
