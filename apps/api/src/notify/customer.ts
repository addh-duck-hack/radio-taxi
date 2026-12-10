import type { FastifyBaseLogger } from 'fastify';
import type { Types } from 'mongoose';
import { distanceMeters, type RideStatus } from '@radiotaxi/shared';
import { Customer, Driver, Ride, Vehicle } from '../models/index.js';
import { botMessages } from '../bot/messages.js';
import { getBotTexts } from '../bot/texts.js';
import type { MessageSender, OutgoingMessage } from '../whatsapp/client.js';

/**
 * Avisos al cliente por WhatsApp cuando cambia su viaje (ver la nota "Notificaciones al
 * Cliente"). Los textos son los del bot, editables desde el panel. El cliente escribió hace poco,
 * así que la ventana de 24 h está abierta y los mensajes son gratis.
 *
 * Sin credenciales de WhatsApp (o en las pruebas que no lo configuran) no hace nada.
 */
let sender: MessageSender | null = null;
let log: Pick<FastifyBaseLogger, 'error'> | undefined;
const inFlight = new Set<Promise<void>>();

export function configureNotifier(opts: {
  sender: MessageSender | null;
  log?: Pick<FastifyBaseLogger, 'error'>;
}) {
  sender = opts.sender;
  log = opts.log;
}

/** Emisor de WhatsApp para el chat del panel; null si no hay credenciales. */
export function customerSender() {
  return sender;
}

/** Para las pruebas: espera a que terminen los avisos en curso. */
export async function flushNotifications() {
  while (inFlight.size) await Promise.all([...inFlight]);
}

/** Velocidad promedio en ciudad para estimar la llegada sin Google (km/h). */
const CITY_KMH = 25;

interface Change {
  from: RideStatus;
  actor: string;
  payload?: unknown;
}

function track(work: () => Promise<void>, rideId: string) {
  if (!sender) return Promise.resolve();
  const p: Promise<void> = work()
    .catch((err) => log?.error({ err, ride: rideId }, 'no se pudo avisar al cliente'))
    .finally(() => inFlight.delete(p));
  inFlight.add(p);
  return p;
}

/** Arma y manda el aviso que corresponde al nuevo estado del viaje. */
export function notifyStatusChange(rideId: string, change: Change) {
  return track(async () => {
    const ride = await Ride.findById(rideId);
    if (!ride?.customer) return; // pedido telefónico: no hay WhatsApp
    const m = botMessages(await getBotTexts());
    let msg: OutgoingMessage | null = null;

    switch (ride.status) {
      case 'assigned': {
        const [driver, vehicle] = await Promise.all([
          Driver.findById(ride.driver),
          Vehicle.findById(ride.vehicle),
        ]);
        const offer = ride.offers.findLast((o) => o.response === 'accepted');
        let etaS = offer?.etaS ?? null;
        const at = driver?.live.location?.coordinates;
        const to = ride.origin.location?.coordinates;
        if (etaS == null && at && to) {
          // Línea recta × 1.4 (las calles no son rectas) a velocidad de ciudad
          const meters = distanceMeters({ lat: at[1]!, lng: at[0]! }, { lat: to[1]!, lng: to[0]! });
          etaS = ((meters * 1.4) / ((CITY_KMH * 1000) / 3600)) | 0;
        }
        msg = m.rideAssigned({
          unidad: vehicle?.unitNumber ?? '',
          vehiculo: [vehicle?.model, vehicle?.color?.toLowerCase()].filter(Boolean).join(' '),
          placas: vehicle?.plate ?? '',
          conductor: driver?.name ?? '',
          minutos: String(Math.max(1, Math.round((etaS ?? 300) / 60))),
        });
        break;
      }
      case 'arrived': {
        const vehicle = await Vehicle.findById(ride.vehicle);
        msg = m.rideArrived({ unidad: vehicle?.unitNumber ?? '', placas: vehicle?.plate ?? '' });
        break;
      }
      case 'completed':
        msg = m.rideCompleted(ride.id, ride.fareFinal ?? undefined);
        break;
      case 'no_driver':
        msg = m.rideNoDriver();
        break;
      case 'cancelled':
        // Si canceló el cliente, el bot ya le contestó
        if (change.actor !== 'customer') msg = m.rideCancelledByCentral();
        break;
      case 'dispatching': {
        // El conductor soltó el viaje o la central se lo quitó: mismo aviso al cliente
        const reason = (change.payload as { reason?: string } | undefined)?.reason;
        if (reason === 'driver_released' || reason === 'reassigned') {
          msg = m.driverReleased();
        }
        break;
      }
    }
    if (msg) await sendTo(ride, msg);
  }, rideId);
}

/** "Su taxi está por llegar": una sola vez por viaje (lo marca nearNotified). */
export function notifyNear(rideId: string) {
  return track(async () => {
    const ride = await Ride.findOneAndUpdate(
      { _id: rideId, nearNotified: false },
      { nearNotified: true },
      { returnDocument: 'after' },
    );
    if (!ride?.customer) return;
    const msg = botMessages(await getBotTexts()).rideNear();
    if (msg) await sendTo(ride, msg);
  }, rideId);
}

async function sendTo(ride: { _id: Types.ObjectId; customer?: unknown }, msg: OutgoingMessage) {
  const customer = await Customer.findById(ride.customer);
  if (!customer?.waId || !sender) return;
  await sender.send(customer.waId, msg, {
    customer: customer._id,
    ride: ride._id,
  });
}
