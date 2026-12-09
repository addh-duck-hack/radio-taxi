import {
  OPERATOR_EVENTS,
  distanceMeters,
  type DriverLocationEvent,
  type DriverLocationInput,
} from '@radiotaxi/shared';
import { Driver, Ride } from '../models/index.js';
import { notifyNear } from '../notify/customer.js';
import { realtime } from '../realtime/emitter.js';

/**
 * Guarda la posición del conductor y la reenvía al panel. Solo mientras trabaja: si está
 * desconectado ("No disponible") no se registra dónde anda. Regresa false si se ignoró.
 */
export async function updateDriverLocation(driverId: string, loc: DriverLocationInput) {
  const at = new Date();
  const driver = await Driver.findOneAndUpdate(
    { _id: driverId, active: true, 'live.status': { $ne: 'offline' } },
    {
      $set: {
        'live.location': { type: 'Point', coordinates: [loc.lng, loc.lat] },
        'live.heading': loc.heading ?? undefined,
        'live.updatedAt': at,
      },
    },
  );
  if (!driver) return false;
  if (driver.live.status === 'en_route') await checkNear(driverId, loc);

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

/** A esta distancia del punto de recogida se le avisa al cliente que su taxi está por llegar. */
export const NEAR_M = 500;

/** Geocerca: el conductor va por el cliente y cruzó los 500 m → aviso (una sola vez). */
async function checkNear(driverId: string, loc: { lat: number; lng: number }) {
  const ride = await Ride.findOne({
    driver: driverId,
    status: { $in: ['assigned', 'driver_arriving'] },
    nearNotified: false,
  });
  const [lng, lat] = ride?.origin.location?.coordinates ?? [];
  if (!ride || lat === undefined || lng === undefined) return;
  if (distanceMeters(loc, { lat, lng }) <= NEAR_M) void notifyNear(ride.id);
}
