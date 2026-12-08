import { useEffect, useState } from 'react';

/**
 * Mantiene la pantalla encendida mientras `enabled` (el GPS de una PWA se detiene con la
 * pantalla apagada). El sistema suelta el bloqueo al cambiar de app: se pide otra vez al volver.
 */
export function useWakeLock(enabled: boolean) {
  const [active, setActive] = useState(false);
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator;

  useEffect(() => {
    if (!enabled || !supported) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;

    const request = async () => {
      if (document.visibilityState !== 'visible' || (lock && !lock.released)) return;
      try {
        lock = await navigator.wakeLock.request('screen');
        if (cancelled) return void lock.release();
        setActive(true);
        lock.addEventListener('release', () => setActive(false));
      } catch {
        setActive(false);
      }
    };
    void request();
    document.addEventListener('visibilitychange', request);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', request);
      void lock?.release();
      setActive(false);
    };
  }, [enabled, supported]);

  return { supported, active };
}
