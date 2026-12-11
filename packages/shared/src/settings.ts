import { z } from 'zod';
import { DISPATCH_MODES, type DispatchMode } from './dispatch.js';
import type { FareConfig } from './fare.js';

/**
 * Pantalla de configuración (Fase 6, parte 3): tarifas, despacho y zona de servicio. Todo se
 * guarda en el documento único Settings y aplica al siguiente pedido (no hay caché).
 */
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const money = (max: number) => z.number().min(0, 'No puede ser negativo').max(max, `Máximo ${max}`);

export const FareInputSchema = z.object({
  base: money(1000),
  perKm: money(200),
  perMin: money(100),
  minimum: money(5000),
  /** Fracción: 0.2 = +20 %. */
  nightSurcharge: z.number().min(0, 'No puede ser negativo').max(1, 'Máximo 100 %'),
  nightStart: z.string().regex(HHMM, 'Hora inválida (HH:MM)'),
  nightEnd: z.string().regex(HHMM, 'Hora inválida (HH:MM)'),
  /** Redondeo de la tarifa: 1 = al peso, 5 = a múltiplos de $5… */
  roundTo: z.number().int().min(1, 'Mínimo 1').max(100, 'Máximo 100'),
});

export const ServiceBoundsSchema = z
  .object({
    south: z.number().min(-90).max(90),
    west: z.number().min(-180).max(180),
    north: z.number().min(-90).max(90),
    east: z.number().min(-180).max(180),
  })
  .refine((b) => b.south < b.north, { message: 'El sur va debajo del norte', path: ['north'] })
  .refine((b) => b.west < b.east, { message: 'El oeste va antes del este', path: ['east'] });

export const SettingsInput = z
  .object({
    fare: FareInputSchema,
    dispatchMode: z.enum(DISPATCH_MODES),
    offerTimeoutS: z.number().int().min(15, 'Mínimo 15 s').max(120, 'Máximo 120 s'),
    /** Radios de búsqueda en metros, de menor a mayor. */
    radiiM: z
      .array(z.number().int().min(200, 'Mínimo 200 m').max(50_000, 'Máximo 50 km'))
      .min(1, 'Al menos un radio')
      .max(5, 'Máximo 5 radios')
      .refine((r) => r.every((m, i) => i === 0 || m > r[i - 1]!), {
        message: 'Cada radio debe ser mayor que el anterior',
      }),
    maxCandidates: z.number().int().min(1, 'Mínimo 1').max(20, 'Máximo 20'),
    gpsStaleS: z.number().int().min(15, 'Mínimo 15 s').max(600, 'Máximo 600 s'),
    requireDestination: z.boolean(),
    serviceArea: z.string().trim().max(80, 'Máximo 80 caracteres'),
    /** null quita el rectángulo (busca en todo el país). */
    serviceBounds: ServiceBoundsSchema.nullable(),
  })
  .partial();
export type SettingsInput = z.infer<typeof SettingsInput>;

export interface ServiceBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface SettingsView {
  fare: FareConfig;
  dispatchMode: DispatchMode;
  offerTimeoutS: number;
  radiiM: number[];
  maxCandidates: number;
  gpsStaleS: number;
  requireDestination: boolean;
  serviceArea: string;
  serviceBounds: ServiceBounds | null;
  /** Solo lectura: zona horaria de la central (días de reportes, horario nocturno). */
  timezone: string;
  updatedAt: string | null;
}
