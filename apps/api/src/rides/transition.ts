import { canTransition, type RideStatus } from '@radiotaxi/shared';
import { Ride } from '../models/index.js';
import { HttpError } from '../plugins/errors.js';

/**
 * Único punto para cambiar el estado de un viaje: valida la transición, guarda la hora del
 * estado y el evento de auditoría. Es atómico: si otro proceso cambió el estado antes, regresa
 * null en lugar de pisarlo. (En la Fase 4/5 aquí se emitirá el evento por Socket.IO.)
 */
export async function transitionRide(
  ride: { _id: unknown; status: RideStatus },
  to: RideStatus,
  actor: string,
  payload?: unknown,
) {
  if (!canTransition(ride.status, to)) {
    throw new HttpError(409, `No se puede pasar de ${ride.status} a ${to}`);
  }
  const at = new Date();
  return Ride.findOneAndUpdate(
    { _id: ride._id, status: ride.status },
    {
      $set: { status: to, [`statusTimes.${to}`]: at },
      $push: { events: { type: `status:${to}`, actor, payload, at } },
    },
    { returnDocument: 'after' },
  );
}
