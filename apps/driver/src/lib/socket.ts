import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { DRIVER_EVENTS, SOCKET_PATH } from '@radiotaxi/shared';

/**
 * Conexión en tiempo real con la central. Cualquier aviso (oferta nueva, oferta retirada,
 * viaje actualizado) o una reconexión llama a `onChange` para volver a leer el estado.
 */
export function useDriverSocket(
  token: string,
  handlers: { onChange: () => void; onOffer: () => void; onUnauthorized: () => void },
) {
  const [connected, setConnected] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const h = useRef(handlers);
  h.current = handlers;

  useEffect(() => {
    const socket = io({ path: SOCKET_PATH, auth: { token }, transports: ['websocket', 'polling'] });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      h.current.onChange();
    });
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', (err) => {
      setConnected(false);
      if (err.message === 'No autenticado') h.current.onUnauthorized();
    });
    socket.on(DRIVER_EVENTS.offerNew, () => {
      h.current.onOffer();
      h.current.onChange();
    });
    socket.on(DRIVER_EVENTS.offerCancelled, () => h.current.onChange());
    socket.on(DRIVER_EVENTS.rideUpdated, () => h.current.onChange());

    return () => {
      socket.close();
      socketRef.current = null;
    };
  }, [token]);

  return { connected, socket: socketRef };
}
