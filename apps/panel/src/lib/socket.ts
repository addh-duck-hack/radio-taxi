import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { io } from 'socket.io-client';
import {
  OPERATOR_EVENTS,
  SOCKET_PATH,
  SESSION_CHANGED_EVENT,
  SYSTEM_ALERTS_EVENT,
  type DriverLocationEvent,
} from '@radiotaxi/shared';
import { tokenStore } from './api';
import { useAuth } from './auth';
import type { Driver } from './types';

/** Mientras siga caída la conexión, cada cuánto se fuerza un reintento. */
const RETRY_MS = 30_000;

/**
 * Tiempo real del panel (room `operators`): cada aviso refresca la lista que cambió y el GPS de
 * los conductores se pinta sin volver a pedir nada. Socket.IO no reintenta si el servidor cerró
 * la conexión (al actualizar la API), por eso hay un reintento forzado cada 30 s y al volver a
 * la pestaña. Al reconectar se vuelve a leer todo por si algo cambió mientras tanto.
 */
export function useOperatorSocket() {
  const qc = useQueryClient();
  const { refresh } = useAuth();
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const token = tokenStore.get();
    if (!token) return;
    const socket = io({ path: SOCKET_PATH, auth: { token }, transports: ['websocket', 'polling'] });
    let watchdog: ReturnType<typeof setInterval> | null = null;

    const reconnect = () => {
      if (!socket.connected) socket.disconnect().connect();
    };
    const lost = () => {
      setConnected(false);
      watchdog ??= setInterval(reconnect, RETRY_MS);
    };

    socket.on('connect', () => {
      if (watchdog) clearInterval(watchdog);
      watchdog = null;
      setConnected(true);
      void qc.invalidateQueries({ queryKey: ['rides'] });
      void qc.invalidateQueries({ queryKey: ['drivers'] });
      void qc.invalidateQueries({ queryKey: ['chats'] });
      void qc.invalidateQueries({ queryKey: ['chat'] });
    });
    socket.on('disconnect', (reason) => {
      lost();
      if (reason === 'io server disconnect') socket.connect();
    });
    socket.on('connect_error', lost);

    socket.on(OPERATOR_EVENTS.rideUpdated, (e: { rideId: string }) => {
      void qc.invalidateQueries({ queryKey: ['rides'] });
      void qc.invalidateQueries({ queryKey: ['candidates', e.rideId] });
    });
    socket.on(OPERATOR_EVENTS.chatUpdated, (e: { customerId: string }) => {
      void qc.invalidateQueries({ queryKey: ['chats'] });
      void qc.invalidateQueries({ queryKey: ['chat', e.customerId] });
      // La tarjeta del viaje muestra si el cliente pide operadora
      void qc.invalidateQueries({ queryKey: ['rides'] });
    });
    // Solo el admin consulta las alertas; para la operadora no hay query que refrescar
    // El admin le cambió los módulos: el menú se ajusta sin recargar
    socket.on(SESSION_CHANGED_EVENT, () => {
      void refresh().catch(() => undefined);
    });
    socket.on(SYSTEM_ALERTS_EVENT, () => {
      void qc.invalidateQueries({ queryKey: ['system'] });
    });
    socket.on(OPERATOR_EVENTS.driverStatus, () => {
      void qc.invalidateQueries({ queryKey: ['drivers'] });
      void qc.invalidateQueries({ queryKey: ['candidates'] });
    });
    socket.on(OPERATOR_EVENTS.driverLocation, (e: DriverLocationEvent) => {
      qc.setQueryData<Driver[]>(['drivers'], (list) =>
        list?.map((d) =>
          d.id === e.driverId
            ? {
                ...d,
                live: {
                  ...d.live,
                  location: { coordinates: [e.lng, e.lat] },
                  heading: e.heading ?? undefined,
                  updatedAt: e.at,
                },
              }
            : d,
        ),
      );
    });

    const onVisible = () => document.visibilityState === 'visible' && reconnect();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', reconnect);
    return () => {
      if (watchdog) clearInterval(watchdog);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', reconnect);
      socket.close();
    };
  }, [qc, refresh]);

  return { connected };
}
