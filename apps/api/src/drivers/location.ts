import {
  OPERATOR_EVENTS,
  type DriverLocationEvent,
  type DriverLocationInput,
} from '@radiotaxi/shared';
import { Driver } from '../models/index.js';
import { realtime } from '../realtime/emitter.js';

/**
 * Guarda la posición del conductor y la reenvía al panel. Solo mientras trabaja: si está
 * desconectado ("No disponible") no se registra dónde anda. Regresa false si se ignoró.
 */
export async function updateDriverLocation(driverId: string, loc: DriverLocationInput) {
  const at = new Date();
  const res = await Driver.updateOne(
    { _id: driverId, active: true, 'live.status': { $ne: 'offline' } },
    {
      $set: {
        'live.location': { type: 'Point', coordinates: [loc.lng, loc.lat] },
        'live.heading': loc.heading ?? undefined,
        'live.updatedAt': at,
      },
    },
  );
  if (res.matchedCount === 0) return false;

  const event: DriverLocationEvent = {
    driverId,
    lat: loc.lat,
    lng: loc.lng,
    heading: loc.heading,
    at: at.toISOString(),
  };
  realtime.toOperators(OPERATOR_EVENTS.driverLocation, event);
  return true;
}
