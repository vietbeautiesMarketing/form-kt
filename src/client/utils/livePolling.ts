import { useEffect, useRef } from 'react';

const POLL_INTERVAL_MS = 5000;
const START_HOUR_VN = 8;
const END_HOUR_VN = 20;

/** Chỉ tự cập nhật từ 8h đến 20h giờ Việt Nam (UTC+7, không đổi giờ mùa) để tiết kiệm request. */
export function isLiveUpdateHour(now: Date = new Date()): boolean {
  const hour = (now.getUTCHours() + 7) % 24;
  return hour >= START_HOUR_VN && hour < END_HOUR_VN;
}

/** Gọi onTick mỗi 5 giây khi tab đang hiển thị, và ngay khi quay lại tab. */
export function useLivePolling(enabled: boolean, onTick: () => Promise<void>) {
  const onTickRef = useRef(onTick);
  onTickRef.current = onTick;

  useEffect(() => {
    if (!enabled) return;
    let running = false;
    async function tick() {
      if (running || document.hidden || !isLiveUpdateHour()) return;
      running = true;
      try {
        await onTickRef.current();
      } catch {
        // Rớt mạng tạm thời: lần hỏi sau tự bù
      } finally {
        running = false;
      }
    }
    const timer = setInterval(tick, POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [enabled]);
}
