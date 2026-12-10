import { z } from 'zod';
import type { RideStatus } from './rideStatus.js';

/** El conductor ya aceptó pero no ha llegado: la central puede quitarle el viaje y darlo a otro. */
export const REASSIGNABLE: readonly RideStatus[] = ['assigned', 'driver_arriving'];

/** Hasta que el conductor llega se puede corregir el punto de recogida o el destino. */
export const PLACE_EDITABLE: readonly RideStatus[] = [
  'pending_review',
  'dispatching',
  'no_driver',
  'assigned',
  'driver_arriving',
];

/** La operadora mueve el pin en el mapa (y, si quiere, corrige el texto). */
export const RidePlaceInput = z.object({
  which: z.enum(['origin', 'destination']),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  text: z.string().trim().max(200).optional(),
  references: z.string().trim().max(200).optional(),
});
export type RidePlaceInput = z.infer<typeof RidePlaceInput>;

/** Conductor libre para asignar a mano, ordenado por tiempo de llegada al cliente. */
export interface DriverCandidateView {
  driverId: string;
  name: string;
  unitNumber: string | null;
  distanceM: number;
  etaS: number;
  /** `route`: tiempo de Google; `line`: estimado en línea recta (sin Google o si falló). */
  etaSource: 'route' | 'line';
}
