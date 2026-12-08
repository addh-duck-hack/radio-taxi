import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { DRIVER_EVENTS, SOCKET_PATH } from '@radiotaxi/shared';

/** Cada cuánto se fuerza un reintento mientras la conexión siga caída. */
export const RETRY_MS = 30_000;

export interface ConnectionState {
  connected: boolean;
  /** Cuándo se perdió la conexión (null si está conectado o aún no conecta la primera vez). */
  lostAt: number | null;
  /** Cuándo será el próximo reintento forzado. */
  nextRetryAt: number | null;
}

/**
 * Conexión en tiempo real con la central. Cualquier aviso (oferta nueva, oferta retirada,
 * viaje actualizado) o una reconexión llama a `onChange` para volver a leer el estado.
 *
 * Socket.IO reintenta solo cuando se cae la red, pero NO cuando el servidor cierra la conexión
 * (ej. al actualizar la API): por eso, mientras siga caída, se fuerza un reintento cada 30 s,
 * además de al volver a la app.
 */
export function useDriverSocket(
  token: string,
  handlers: { onChange: () => void; onUnauthorized: () => void },
) {
  const [state, setState] = useState<ConnectionState>({
    connected: false,
    lostAt: null,
    nextRetryAt: null,
  });
  const socketRef = useRef<Socket | null>(null);
  const h = useRef(handlers);
  h.current = handlers;

  useEffect(() => {
    const socket = io({ path: SOCKET_PATH, auth: { token }, transports: ['websocket', 'polling'] });
    socketRef.current = socket;
    let watchdog: ReturnType<typeof setInterval> | null = null;

    const reconnect = () => {
      if (socket.connected) return;
      // Si el cliente ya está reintentando por su cuenta, se reinicia el intento
      socket.disconnect().connect();
      setState((s) => ({ ...s, nextRetryAt: Date.now() + RETRY_MS }));
    };

    const lost = () => {
      setState((s) => ({
        connected: false,
        lostAt: s.lostAt ?? Date.now(),
        nextRetryAt: Date.now() + RETRY_MS,
      }));
      watchdog ??= setInterval(reconnect, RETRY_MS);
    };

    socket.on('connect', () => {
      if (watchdog) clearInterval(watchdog);
      watchdog = null;
      setState({ connected: true, lostAt: null, nextRetryAt: null });
      h.current.onChange();
    });
    socket.on('disconnect', (reason) => {
      lost();
      // Cierre desde el servidor (reinicio/actualización): Socket.IO no reintenta solo
      if (reason === 'io server disconnect') socket.connect();
    });
    socket.on('connect_error', (err) => {
      if (err.message === 'No autenticado') return h.current.onUnauthorized();
      lost();
    });
    socket.on(DRIVER_EVENTS.offerNew, () => h.current.onChange());
    socket.on(DRIVER_EVENTS.offerCancelled, () => h.current.onChange());
    socket.on(DRIVER_EVENTS.rideUpdated, () => h.current.onChange());

    // Al volver a la app (el teléfono suspende las conexiones en segundo plano)
    const onVisible = () => document.visibilityState === 'visible' && reconnect();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', reconnect);

    return () => {
      if (watchdog) clearInterval(watchdog);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', reconnect);
      socket.close();
      socketRef.current = null;
    };
  }, [token]);

  const retryNow = useCallback(() => {
    const s = socketRef.current;
    if (!s || s.connected) return;
    s.disconnect().connect();
    setState((st) => ({ ...st, nextRetryAt: Date.now() + RETRY_MS }));
  }, []);

  return { ...state, socket: socketRef, retryNow };
}
