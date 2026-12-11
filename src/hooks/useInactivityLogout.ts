import { useEffect, useRef } from 'react';

export function useInactivityLogout(timeoutMinutes: number, onLogout: () => void, enabled: boolean) {
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!enabled || timeoutMinutes <= 0) return;

    const ms = timeoutMinutes * 60 * 1000;

    const resetTimer = () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        onLogout();
      }, ms);
    };

    const events = ['mousedown', 'keydown', 'scroll', 'touchstart'];
    events.forEach((ev) => window.addEventListener(ev, resetTimer, { passive: true }));
    resetTimer();

    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      events.forEach((ev) => window.removeEventListener(ev, resetTimer));
    };
  }, [timeoutMinutes, onLogout, enabled]);
}