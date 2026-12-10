import type { FastifyBaseLogger } from 'fastify';
import { PLACE_EDITABLE, type RidePlaceInput } from '@radiotaxi/shared';
import { Ride, getSettings } from '../models/index.js';
import { HttpError } from '../plugins/errors.js';
import { estimateFare } from '../fare/estimate.js';
import type { LandmarkFinder, RoutingProvider } from '../routing/types.js';
import { addLandmarks } from './landmarks.js';
import { rideChanged } from './transition.js';

export interface EditPlaceDeps {
  routing?: RoutingProvider | null;
  landmarks?: LandmarkFinder | null;
  log?: Pick<FastifyBaseLogger, 'warn' | 'error'>;
}

/**
 * La operadora corrige el punto de recogida o el destino moviendo el pin en el mapa. Se borra
 * el lugar de referencia viejo y se busca otro; con origen y destino se recalcula la ruta y la
 * tarifa estimada (con la hora del pedido, para no cambiarle la tarifa nocturna). Si el viaje
 * ya tiene conductor, su app se actualiza sola (ride:updated).
 */
export async function editRidePlace(
  rideId: string,
  input: RidePlaceInput,
  actor: string,
  deps: EditPlaceDeps = {},
) {
  const ride = await Ride.findById(rideId);
  if (!ride) throw new HttpError(404, 'Viaje no encontrado');
  if (!PLACE_EDITABLE.includes(ride.status)) {
    throw new HttpError(409, 'Ya no se puede cambiar la dirección de este viaje');
  }
  const { which, lat, lng, text, references } = input;
  if (which === 'destination' && !ride.destination?.location && text === undefined) {
    // Sin destino previo, se necesita al menos el texto para mostrárselo al conductor
    throw new HttpError(400, 'Escriba la dirección del destino');
  }

  const set: Record<string, unknown> = {
    [`${which}.location`]: { type: 'Point', coordinates: [lng, lat] },
  };
  if (text !== undefined) set[`${which}.text`] = text;
  if (references !== undefined) set[`${which}.references`] = references;

  const updated = await Ride.findOneAndUpdate(
    { _id: ride._id, status: { $in: PLACE_EDITABLE } },
    {
      $set: set,
      $unset: { [`${which}.landmark`]: 1 },
      $push: { events: { type: `place:${which}`, actor, payload: input, at: new Date() } },
    },
    { returnDocument: 'after' },
  );
  if (!updated) throw new HttpError(409, 'El viaje cambió de estado; actualice la lista');

  if (deps.landmarks) await addLandmarks(updated._id, deps.landmarks, deps.log);
  await recalcFare(updated, deps);

  const fresh = (await Ride.findById(updated._id)) ?? updated;
  rideChanged(fresh);
  return fresh;
}

async function recalcFare(
  ride: {
    _id: unknown;
    createdAt: Date;
    origin: { location?: { coordinates: number[] } | null };
    destination?: { location?: { coordinates: number[] } | null } | null;
  },
  deps: EditPlaceDeps,
) {
  const [oLng, oLat] = ride.origin.location?.coordinates ?? [];
  const [dLng, dLat] = ride.destination?.location?.coordinates ?? [];
  if (!deps.routing || oLat === undefined || oLng === undefined) return;
  if (dLat === undefined || dLng === undefined) return;
  try {
    const leg = await deps.routing.route({ lat: oLat, lng: oLng }, { lat: dLat, lng: dLng });
    if (!leg) return;
    const settings = await getSettings();
    const { amount } = estimateFare({
      ...leg,
      at: ride.createdAt,
      timeZone: settings.timezone,
      fare: settings.fare!,
    });
    await Ride.updateOne(
      { _id: ride._id },
      { distanceM: leg.distanceM, durationS: leg.durationS, fareEstimate: amount },
    );
  } catch (err) {
    deps.log?.error({ err, ride: String(ride._id) }, 'no se pudo recalcular la tarifa');
  }
}
