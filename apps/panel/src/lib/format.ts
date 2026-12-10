import { useEffect, useState } from 'react';
import type { DriverStatus, RideStatus } from '@radiotaxi/shared';

export const RIDE_STATUS_LABEL: Record<RideStatus, string> = {
  draft: 'Borrador',
  pending_review: 'Por revisar',
  dispatching: 'Buscando unidad',
  no_driver: 'Sin unidad',
  assigned: 'Asignado',
  driver_arriving: 'En camino',
  arrived: 'Llegó',
  in_progress: 'En viaje',
  completed: 'Terminado',
  cancelled: 'Cancelado',
};

export const DRIVER_STATUS_LABEL: Record<DriverStatus, string> = {
  offline: 'No disponible',
  available: 'Libre',
  offered: 'Con oferta',
  en_route: 'Va por el cliente',
  on_trip: 'En viaje',
};

export const OFFER_RESULT = {
  rejected: 'rechazó',
  timeout: 'no contestó',
  accepted: 'aceptó',
  cancelled: 'oferta retirada',
} as const;

/** Sin GPS en este tiempo, el conductor se pinta gris (igual que `gpsStaleS` del despacho). */
export const GPS_STALE_MS = 60_000;

export const time = (iso: string) =>
  new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
export const money = (n: number) => `$${n.toLocaleString('es-MX')}`;
export const minutes = (s: number) => `${Math.max(1, Math.round(s / 60))} min`;
export const km = (m: number) =>
  m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;

/** wa_id (5215512345678) → teléfono marcable (+525512345678). */
export const dialable = (waId?: string) =>
  waId ? `+${waId.replace(/^521(\d{10})$/, '52$1')}` : undefined;

/** Reloj que se actualiza solo (cuentas regresivas). */
export function useNow(everyMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}
