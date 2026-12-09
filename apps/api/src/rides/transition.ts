import { DRIVER_EVENTS, OPERATOR_EVENTS, canTransition, type RideStatus } from '@radiotaxi/shared';
import { Ride } from '../models/index.js';
import { HttpError } from '../plugins/errors.js';
import { realtime } from '../realtime/emitter.js';
import { notifyStatusChange } from '../notify/customer.js';

/**
 * Único punto para cambiar el estado de un viaje: valida la transición, guarda la hora del
 * estado y el evento de auditoría. Es atómico: si otro proceso cambió el estado antes, regresa
 * null en lugar de pisarlo. Avisa del cambio por Socket.IO.
 */
export async function transitionRide(
  ride: { _id: unknown; status: RideStatus },
  to: RideStatus,
  actor: string,
  payload?: unknown,
  extra: { set?: Record<string, unknown>; unset?: string[] } = {},
) {
  if (!canTransition(ride.status, to)) {
    throw new HttpError(409, `No se puede pasar de ${ride.status} a ${to}`);
  }
  const at = new Date();
  const updated = await Ride.findOneAndUpdate(
    { _id: ride._id, status: ride.status },
    {
      $set: { ...extra.set, status: to, [`statusTimes.${to}`]: at },
      ...(extra.unset?.length && {
        $unset: Object.fromEntries(extra.unset.map((f) => [f, 1])),
      }),
      $push: { events: { type: `status:${to}`, actor, payload, at } },
    },
    { returnDocument: 'after' },
  );
  if (updated) rideChanged(updated, { from: ride.status, actor, payload });
  return updated;
}

export interface StatusChange {
  from: RideStatus;
  actor: string;
  payload?: unknown;
}

/**
 * Avisa al panel (y al conductor del viaje, si tiene) que el viaje cambió. Si cambió de estado,
 * también al cliente por WhatsApp (sin esperar: un fallo de Meta no frena al conductor).
 */
export function rideChanged(
  ride: { id: string; status: RideStatus; driver?: unknown },
  change?: StatusChange,
) {
  const data = { rideId: ride.id, status: ride.status };
  realtime.toOperators(OPERATOR_EVENTS.rideUpdated, data);
  if (ride.driver) realtime.toDriver(String(ride.driver), DRIVER_EVENTS.rideUpdated, data);
  if (change && change.from !== ride.status) void notifyStatusChange(ride.id, change);
}
