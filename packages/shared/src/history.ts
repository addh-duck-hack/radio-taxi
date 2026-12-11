import { z } from 'zod';
import { RIDE_STATUSES } from './rideStatus.js';

/**
 * Historial de viajes (Fase 6, parte 1): búsqueda por fechas y filtros, con export CSV.
 * Las fechas son días locales (Settings.timezone) "YYYY-MM-DD", ambos incluidos.
 */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha YYYY-MM-DD');

export const RideHistoryQuery = z
  .object({
    from: day,
    to: day,
    status: z.enum(RIDE_STATUSES).exclude(['draft']).optional(),
    driver: z
      .string()
      .regex(/^[a-f\d]{24}$/i)
      .optional(),
    channel: z.enum(['whatsapp', 'phone']).optional(),
    /** Nombre o teléfono del cliente, o parte de la dirección. */
    q: z.string().trim().max(80).optional(),
    page: z.coerce.number().int().min(1).default(1),
  })
  .refine((v) => v.from <= v.to, {
    message: 'La fecha inicial va antes de la final',
    path: ['to'],
  });
export type RideHistoryQuery = z.input<typeof RideHistoryQuery>;

/** Quién canceló el viaje. */
export type CancelledBy = 'customer' | 'operator' | 'system';

export interface RideHistoryRow {
  id: string;
  /** Folio corto para hablar del viaje (últimos 6 del id). */
  folio: string;
  createdAt: string;
  channel: 'whatsapp' | 'phone';
  customerName: string | null;
  customerPhone: string | null;
  origin: string;
  destination: string | null;
  status: (typeof RIDE_STATUSES)[number];
  driverName: string | null;
  unitNumber: string | null;
  distanceM: number | null;
  fareEstimate: number | null;
  fareFinal: number | null;
  paymentMethod: string | null;
  rating: number | null;
  /** Segundos del pedido a que un conductor aceptó. */
  assignS: number | null;
  /** Segundos de que aceptó a que llegó por el cliente. */
  arrivalS: number | null;
  cancelledBy: CancelledBy | null;
}

export interface RideHistoryPage {
  items: RideHistoryRow[];
  total: number;
  page: number;
  pageSize: number;
}

/** Un paso en la línea de tiempo del viaje, con quién lo hizo ya en palabras. */
export interface RideTimelineEntry {
  at: string;
  type: string;
  /** "Cliente", "Sistema", nombre de la operadora o del conductor. */
  actor: string | null;
  /** Conductor al que se refiere (ofertas). */
  driver: string | null;
}

export const RIDE_STATUS_LABEL: Record<(typeof RIDE_STATUSES)[number], string> = {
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

export const CANCELLED_BY_LABEL: Record<CancelledBy, string> = {
  customer: 'Cliente',
  operator: 'Operadora',
  system: 'Sistema',
};

/** "2026-12-11" del día local de `at`. */
export function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

/** Inicio (00:00 local) del día "YYYY-MM-DD" en `timeZone`, como instante UTC. */
export function startOfLocalDay(date: string, timeZone: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d);
  // Diferencia entre la hora local y UTC en ese momento (se repite por si cambia el horario)
  let t = guess;
  for (let i = 0; i < 2; i++) t = guess - offsetMs(new Date(t), timeZone);
  return new Date(t);
}

function offsetMs(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at);
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const local = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
  return local - Math.floor(at.getTime() / 1000) * 1000;
}

/** Suma días a "YYYY-MM-DD". */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
