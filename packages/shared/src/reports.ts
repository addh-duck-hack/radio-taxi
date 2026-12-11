import { z } from 'zod';
import { addDays } from './history.js';

/**
 * Reportes y KPIs (Fase 6, parte 2). Mismas reglas de fechas que el historial: días locales de
 * la central "YYYY-MM-DD", ambos incluidos.
 */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha YYYY-MM-DD');

/** Rango máximo de un reporte (un año y un día, para cubrir "mismo día del año pasado"). */
export const REPORT_MAX_DAYS = 367;

export const ReportQuery = z
  .object({
    from: day,
    to: day,
    channel: z.enum(['whatsapp', 'phone']).optional(),
  })
  .refine((v) => v.from <= v.to, {
    message: 'La fecha inicial va antes de la final',
    path: ['to'],
  })
  .refine((v) => addDays(v.from, REPORT_MAX_DAYS - 1) >= v.to, {
    message: `El reporte abarca máximo ${REPORT_MAX_DAYS} días`,
    path: ['from'],
  });
export type ReportQuery = z.input<typeof ReportQuery>;

export interface ReportTotals {
  /** Pedidos confirmados (sin borradores). */
  rides: number;
  completed: number;
  cancelled: number;
  cancelledBy: { customer: number; operator: number; system: number };
  /** Viajes que en algún momento se quedaron sin unidad (aunque luego se asignaran). */
  noDriver: number;
  /** Cobrado en viajes terminados (lo cobrado, o la tarifa estimada si no se capturó). */
  revenue: number;
  /** Promedio de segundos del pedido a que un conductor aceptó. */
  avgAssignS: number | null;
  /** Promedio de segundos de que aceptó a que llegó por el cliente. */
  avgArrivalS: number | null;
  avgRating: number | null;
  rated: number;
  phone: number;
}

export interface ReportDay {
  date: string;
  rides: number;
  completed: number;
  cancelled: number;
  noDriver: number;
  revenue: number;
}

export interface ReportDriver {
  id: string;
  name: string;
  /** Ofertas que recibió y qué hizo con ellas. */
  offers: number;
  accepted: number;
  rejected: number;
  timeout: number;
  completed: number;
  revenue: number;
  avgArrivalS: number | null;
  avgRating: number | null;
  rated: number;
}

export interface ReportPayment {
  key: string;
  label: string;
  completed: number;
  revenue: number;
}

export interface RideReport {
  from: string;
  to: string;
  totals: ReportTotals;
  /** Un renglón por día del rango, también los días sin viajes. */
  byDay: ReportDay[];
  /** Pedidos por hora del día local (24 posiciones), para planear turnos. */
  byHour: number[];
  byDriver: ReportDriver[];
  byPayment: ReportPayment[];
}
