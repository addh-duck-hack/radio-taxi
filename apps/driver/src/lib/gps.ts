import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Socket } from 'socket.io-client';
import { LOCATION_EVENT, distanceMeters, type DriverLocationInput } from '@radiotaxi/shared';

export interface GpsState {
  /** null: aún no hay lectura. */
  fix: { lat: number; lng: number; accuracy: number; at: number } | null;
  error: string | null;
  lastSentAt: number | null;
}

/** Cada cuánto se revisa si hay que mandar la posición. */
const TICK_MS = 5_000;
/** Aunque no se mueva, se manda cada 15 s para que la central sepa que sigue conectado. */
const HEARTBEAT_MS = 15_000;
/** Si se movió más de esto, se manda en el siguiente tick. */
const MIN_MOVE_M = 25;

const ERRORS: Record<number, string> = {
  1: 'Permiso de ubicación negado. Actívelo en el navegador para recibir viajes.',
  2: 'No se pudo obtener la ubicación. Revise que el GPS esté encendido.',
  3: 'El GPS tarda en responder…',
};

/** Lee el GPS mientras `enabled` y manda la posición por Socket.IO. */
export function useGps(enabled: boolean, socket: RefObject<Socket | null>): GpsState {
  const [state, setState] = useState<GpsState>({ fix: null, error: null, lastSentAt: null });
  const last = useRef<(DriverLocationInput & { at: number }) | null>(null);
  const sent = useRef<{ lat: number; lng: number; at: number } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    if (!('geolocation' in navigator)) {
      setState((s) => ({ ...s, error: 'Este teléfono no tiene GPS disponible en el navegador.' }));
      return;
    }

    const watch = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude: lat, longitude: lng, accuracy, heading, speed } = pos.coords;
        last.current = {
          lat,
          lng,
          accuracy,
          heading: heading !== null && !Number.isNaN(heading) ? heading : null,
          speed,
          at: pos.timestamp,
        };
        setState((s) => ({ ...s, fix: { lat, lng, accuracy, at: pos.timestamp }, error: null }));
      },
      (err) => setState((s) => ({ ...s, error: ERRORS[err.code] ?? err.message })),
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 30_000 },
    );

    const tick = setInterval(async () => {
      const pos = last.current;
      const s = socket.current;
      if (!pos || !s?.connected) return;
      const prev = sent.current;
      const moved = prev ? distanceMeters(prev, pos) : Infinity;
      if (prev && moved < MIN_MOVE_M && Date.now() - prev.at < HEARTBEAT_MS) return;
      try {
        const payload: DriverLocationInput = {
          lat: pos.lat,
          lng: pos.lng,
          heading: pos.heading,
          speed: pos.speed,
          accuracy: pos.accuracy,
        };
        const ack = (await s.timeout(5_000).emitWithAck(LOCATION_EVENT, payload)) as {
          ok: boolean;
        };
        if (ack.ok) {
          sent.current = { lat: pos.lat, lng: pos.lng, at: Date.now() };
          setState((st) => ({ ...st, lastSentAt: Date.now() }));
        }
      } catch {
        // Sin respuesta: se reintenta en el siguiente tick
      }
    }, TICK_MS);

    return () => {
      navigator.geolocation.clearWatch(watch);
      clearInterval(tick);
      sent.current = null;
    };
  }, [enabled, socket]);

  return state;
}
