import type { FastifyBaseLogger } from 'fastify';
import { Ride } from '../models/index.js';
import type { LandmarkFinder } from '../routing/types.js';

type PlaceDoc = { location?: { coordinates?: number[] } | null } | null | undefined;

const latLng = (p: PlaceDoc) => {
  const [lng, lat] = p?.location?.coordinates ?? [];
  return lat !== undefined && lng !== undefined ? { lat, lng } : null;
};

/**
 * Busca un lugar conocido cerca del origen y del destino y lo guarda en el viaje. Si Google
 * falla no pasa nada: el conductor ve la dirección corta.
 */
export async function addLandmarks(
  rideId: unknown,
  finder: LandmarkFinder,
  log?: Pick<FastifyBaseLogger, 'warn'>,
) {
  const ride = await Ride.findById(rideId);
  if (!ride) return;
  const find = async (field: 'origin' | 'destination') => {
    const point = latLng(ride[field]);
    if (!point) return;
    try {
      const landmark = await finder.near(point);
      if (landmark) await Ride.updateOne({ _id: ride._id }, { [`${field}.landmark`]: landmark });
    } catch (err) {
      log?.warn({ err, ride: ride.id, field }, 'no se pudo buscar el lugar de referencia');
    }
  };
  await Promise.all([find('origin'), find('destination')]);
}
