import { Types } from 'mongoose';
import {
  DRIVER_EVENTS,
  DRIVER_RELEASABLE,
  NEXT_DRIVER_STEP,
  OPERATOR_EVENTS,
  REASSIGNABLE,
  type DriverRideStepInput,
  type DriverStatus,
  type RideStatus,
} from '@radiotaxi/shared';
import { Driver, Ride, Shift, getSettings } from '../models/index.js';
import { HttpError } from '../plugins/errors.js';
import { realtime } from '../realtime/emitter.js';
import { rideChanged, transitionRide } from './transition.js';

/**
 * Ciclo de vida del viaje del lado del conductor: ofertas, aceptación, pasos del viaje,
 * soltar el viaje y cancelaciones. Todas las escrituras son atómicas (filtran por el estado
 * esperado), así que dos acciones simultáneas no se pisan.
 *
 * La operadora ofrece a mano desde el panel y el Dispatcher (dispatch/dispatcher.ts) usa estas
 * mismas funciones para ofrecerlo solo a la unidad más cercana.
 */

/** Estados desde los que se le puede ofrecer el viaje a un conductor. */
const OFFERABLE: RideStatus[] = ['pending_review', 'no_driver', 'dispatching'];

/** Estados en los que el viaje ya es del conductor. */
export const DRIVER_ACTIVE: RideStatus[] = [
  'assigned',
  'driver_arriving',
  'arrived',
  'in_progress',
];

const oid = (id: unknown) => new Types.ObjectId(String(id));

/**
 * Se llama cuando una oferta termina sin que el conductor se quede con el viaje (rechazó, no
 * contestó o lo soltó). El Dispatcher lo registra para buscar al siguiente conductor.
 */
let offerClosedHandler: (rideId: string) => void = () => {};
export function onOfferClosed(fn: (rideId: string) => void) {
  offerClosedHandler = fn;
}

/** Cambia el estado del conductor (opcionalmente solo si está en `from`) y avisa al panel. */
export async function setDriverStatus(
  driverId: unknown,
  status: DriverStatus,
  from?: DriverStatus,
) {
  const res = await Driver.updateOne(
    { _id: driverId, ...(from && { 'live.status': from }) },
    { 'live.status': status },
  );
  if (res.modifiedCount) {
    realtime.toOperators(OPERATOR_EVENTS.driverStatus, { driverId: String(driverId), status });
  }
  return res.matchedCount > 0;
}

const pendingOffer = (driverId?: unknown, extra: object = {}) => ({
  $elemMatch: {
    ...(driverId !== undefined && { driver: oid(driverId) }),
    response: { $exists: false },
    ...extra,
  },
});

/**
 * Marca como `timeout` las ofertas vencidas y libera a sus conductores. Lo llama un intervalo
 * en server.ts (cada 5 s) y, por si el proceso se reinició, también antes de leer ofertas.
 */
export async function expireOffers(filter: { rideId?: unknown; driverId?: unknown } = {}) {
  const now = new Date();
  const rides = await Ride.find({
    ...(filter.rideId !== undefined && { _id: filter.rideId }),
    offers: pendingOffer(filter.driverId, { expiresAt: { $lte: now } }),
  });
  let expired = 0;
  for (const ride of rides) {
    for (const offer of ride.offers) {
      if (offer.response || !offer.expiresAt || offer.expiresAt > now) continue;
      const updated = await Ride.findOneAndUpdate(
        { _id: ride._id, offers: pendingOffer(offer.driver, { expiresAt: { $lte: now } }) },
        {
          $set: { 'offers.$.response': 'timeout', 'offers.$.respondedAt': now },
          $push: {
            events: {
              type: 'offer:timeout',
              actor: 'system',
              payload: { driver: offer.driver },
              at: now,
            },
          },
        },
        { returnDocument: 'after' },
      );
      if (!updated) continue;
      expired++;
      await setDriverStatus(offer.driver, 'available', 'offered');
      realtime.toDriver(String(offer.driver), DRIVER_EVENTS.offerCancelled, { rideId: ride.id });
      rideChanged(updated);
      offerClosedHandler(ride.id);
    }
  }
  return expired;
}

/**
 * Le ofrece el viaje a un conductor. `auto`: lo hace el Dispatcher y, si no lo toma, se busca
 * solo al siguiente; la operadora ofrece con auto = false (ella decide a quién sigue).
 */
export async function offerRide(
  rideId: string,
  driverId: string,
  actor: string,
  opts: { auto?: boolean; etaS?: number } = {},
) {
  const ride = await Ride.findById(rideId);
  if (!ride) throw new HttpError(404, 'Viaje no encontrado');
  if (!OFFERABLE.includes(ride.status)) {
    throw new HttpError(409, 'El viaje ya no está buscando unidad');
  }
  await expireOffers({ rideId });

  const shift = await Shift.findOne({ driver: driverId, open: true });
  if (!shift) throw new HttpError(409, 'El conductor no tiene unidad asignada (abra su turno)');

  // Apartar al conductor: solo si está disponible en este momento
  const claimed = await Driver.findOneAndUpdate(
    { _id: driverId, active: true, 'live.status': 'available' },
    { 'live.status': 'offered' },
  );
  if (!claimed) throw new HttpError(409, 'El conductor no está disponible');

  try {
    let current = ride;
    if (ride.status !== 'dispatching') {
      const moved = await transitionRide(ride, 'dispatching', actor);
      if (!moved) throw new HttpError(409, 'El viaje cambió de estado; actualice la lista');
      current = moved;
    }
    const { offerTimeoutS } = await getSettings();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + offerTimeoutS * 1000);
    const updated = await Ride.findOneAndUpdate(
      {
        _id: current._id,
        status: 'dispatching',
        offers: { $not: pendingOffer() },
      },
      {
        $set: { autoDispatch: opts.auto ?? false },
        $push: {
          offers: { driver: oid(driverId), sentAt: now, expiresAt, etaS: opts.etaS },
          events: { type: 'offer', actor, payload: { driver: driverId }, at: now },
        },
      },
      { returnDocument: 'after' },
    );
    if (!updated) throw new HttpError(409, 'Este viaje ya tiene una oferta esperando respuesta');

    realtime.toOperators(OPERATOR_EVENTS.driverStatus, { driverId, status: 'offered' });
    realtime.toDriver(driverId, DRIVER_EVENTS.offerNew, { rideId: updated.id });
    rideChanged(updated);
    return updated;
  } catch (err) {
    await setDriverStatus(driverId, 'available', 'offered');
    throw err;
  }
}

/** El conductor acepta o rechaza la oferta. Aceptar es atómico: gana solo una respuesta. */
export async function respondOffer(rideId: string, driverId: string, accept: boolean) {
  const now = new Date();
  const actor = `driver:${driverId}`;

  if (!accept) {
    const updated = await Ride.findOneAndUpdate(
      { _id: rideId, offers: pendingOffer(driverId) },
      {
        $set: { 'offers.$.response': 'rejected', 'offers.$.respondedAt': now },
        $push: { events: { type: 'offer:rejected', actor, at: now } },
      },
      { returnDocument: 'after' },
    );
    if (!updated) throw new HttpError(409, 'La oferta ya no está disponible');
    await setDriverStatus(driverId, 'available', 'offered');
    rideChanged(updated);
    offerClosedHandler(updated.id);
    return updated;
  }

  const shift = await Shift.findOne({ driver: driverId, open: true });
  if (!shift) throw new HttpError(409, 'No tiene unidad asignada; avise a la operadora');

  const updated = await Ride.findOneAndUpdate(
    {
      _id: rideId,
      status: 'dispatching',
      offers: pendingOffer(driverId, { expiresAt: { $gt: now } }),
    },
    {
      $set: {
        status: 'assigned',
        'statusTimes.assigned': now,
        driver: oid(driverId),
        vehicle: shift.vehicle,
        'offers.$.response': 'accepted',
        'offers.$.respondedAt': now,
      },
      $push: { events: { type: 'status:assigned', actor, at: now } },
    },
    { returnDocument: 'after' },
  );
  if (!updated) {
    // Venció o el viaje se canceló mientras tanto: liberar al conductor
    await expireOffers({ rideId });
    await setDriverStatus(driverId, 'available', 'offered');
    throw new HttpError(409, 'La oferta ya no está disponible');
  }
  await setDriverStatus(driverId, 'en_route');
  rideChanged(updated, { from: 'dispatching', actor });
  return updated;
}

/** El conductor avanza el viaje: en camino → llegué → inició → terminó. */
export async function advanceRide(rideId: string, driverId: string, input: DriverRideStepInput) {
  const ride = await Ride.findOne({ _id: rideId, driver: driverId });
  if (!ride) throw new HttpError(404, 'Viaje no encontrado');
  // Reintento de una acción que ya se aplicó (la app la reenvía al recuperar la señal)
  if (ride.status === input.to) return ride;

  const next = NEXT_DRIVER_STEP[ride.status];
  if (!next || next.to !== input.to) {
    throw new HttpError(409, 'El viaje cambió de estado; actualice la pantalla');
  }
  const updated = await transitionRide(
    ride,
    input.to,
    `driver:${driverId}`,
    undefined,
    input.to === 'completed' ? { set: { fareFinal: input.fareFinal } } : {},
  );
  if (!updated) throw new HttpError(409, 'El viaje cambió de estado; actualice la pantalla');

  const status: DriverStatus =
    input.to === 'completed' ? 'available' : input.to === 'in_progress' ? 'on_trip' : 'en_route';
  await setDriverStatus(driverId, status);
  return updated;
}

/** El conductor suelta un viaje que aceptó: vuelve a buscar unidad. */
export async function releaseRide(rideId: string, driverId: string) {
  const ride = await Ride.findOne({ _id: rideId, driver: driverId });
  if (!ride) throw new HttpError(404, 'Viaje no encontrado');
  if (!DRIVER_RELEASABLE.includes(ride.status)) {
    throw new HttpError(409, 'Ya no puede soltar este viaje; avise a la operadora');
  }
  const updated = await transitionRide(
    ride,
    'dispatching',
    `driver:${driverId}`,
    { reason: 'driver_released' },
    { unset: ['driver', 'vehicle'] },
  );
  if (!updated) throw new HttpError(409, 'El viaje cambió de estado; actualice la pantalla');
  await setDriverStatus(driverId, 'available');
  offerClosedHandler(updated.id);
  return updated;
}

/**
 * La central le quita el viaje al conductor que lo aceptó (no avanza, se descompuso…) para
 * dárselo a otro. Queda en `dispatching` sin búsqueda automática: la operadora decide si
 * pulsa "Buscar unidad" o se lo ofrece a alguien en específico.
 */
export async function reassignRide(rideId: string, actor: string) {
  const ride = await Ride.findById(rideId);
  if (!ride) throw new HttpError(404, 'Viaje no encontrado');
  if (!REASSIGNABLE.includes(ride.status) || !ride.driver) {
    throw new HttpError(409, 'Solo se puede reasignar antes de que el conductor llegue');
  }
  const previous = String(ride.driver);
  const updated = await transitionRide(
    ride,
    'dispatching',
    actor,
    { reason: 'reassigned', driver: previous },
    { set: { autoDispatch: false }, unset: ['driver', 'vehicle'] },
  );
  if (!updated) throw new HttpError(409, 'El viaje cambió de estado; actualice la lista');
  await setDriverStatus(previous, 'available');
  // El viaje ya no tiene conductor: a él se le avisa aparte para que su app lo suelte
  realtime.toDriver(previous, DRIVER_EVENTS.rideUpdated, {
    rideId: updated.id,
    status: updated.status,
  });
  return updated;
}

/**
 * Cancela el viaje (cliente u operadora): retira la oferta pendiente y libera al conductor.
 * Regresa null si el viaje cambió de estado en ese momento.
 */
export async function cancelRide(
  ride: { _id: unknown; status: RideStatus; driver?: unknown },
  actor: string,
) {
  const updated = await transitionRide(ride, 'cancelled', actor);
  if (!updated) return null;

  const now = new Date();
  for (const offer of updated.offers) {
    if (offer.response) continue;
    const res = await Ride.updateOne(
      { _id: updated._id, offers: pendingOffer(offer.driver) },
      { $set: { 'offers.$.response': 'cancelled', 'offers.$.respondedAt': now } },
    );
    if (!res.modifiedCount) continue;
    await setDriverStatus(offer.driver, 'available', 'offered');
    realtime.toDriver(String(offer.driver), DRIVER_EVENTS.offerCancelled, { rideId: updated.id });
  }
  // rideChanged ya le avisó al conductor asignado (ride:updated)
  if (updated.driver) await setDriverStatus(updated.driver, 'available');
  return updated;
}
