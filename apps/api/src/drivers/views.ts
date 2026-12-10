import type {
  DriverMeView,
  DriverOfferView,
  DriverRideView,
  PaymentMethod,
  PlaceView,
} from '@radiotaxi/shared';
import { Customer, Driver, Ride, Shift, getSettings, paymentMethodsOf } from '../models/index.js';
import { HttpError } from '../plugins/errors.js';
import { DRIVER_ACTIVE, expireOffers, setDriverStatus } from '../rides/lifecycle.js';

interface PlaceDoc {
  text?: string | null;
  references?: string | null;
  location?: { coordinates: number[] } | null;
  landmark?: { name?: string | null; distanceM?: number | null } | null;
}

function place(p: PlaceDoc | null | undefined): PlaceView | null {
  if (!p) return null;
  const [lng, lat] = p.location?.coordinates ?? [];
  return {
    text: p.text ?? undefined,
    references: p.references ?? undefined,
    ...(lat !== undefined && lng !== undefined && { lat, lng }),
    ...(p.landmark?.name && {
      landmark: { name: p.landmark.name, distanceM: p.landmark.distanceM ?? 0 },
    }),
  };
}

/** wa_id (5215512345678) → teléfono marcable (+525512345678). */
function dialable(waId?: string | null) {
  if (!waId) return null;
  const digits = waId.replace(/^521(\d{10})$/, '52$1');
  return `+${digits}`;
}

/** Todo lo que la app del conductor necesita en una sola lectura. */
export async function driverMe(driverId: string): Promise<DriverMeView> {
  await expireOffers({ driverId });
  const [driver, shift, settings] = await Promise.all([
    Driver.findById(driverId),
    Shift.findOne({ driver: driverId, open: true }).populate<{
      vehicle: { unitNumber: string; plate: string; model: string; color: string };
    }>('vehicle'),
    getSettings(),
  ]);
  if (!driver || !driver.active) throw new HttpError(401, 'Conductor inactivo');

  const now = new Date();
  const [offerRide, ride] = await Promise.all([
    Ride.findOne({
      status: 'dispatching',
      offers: {
        $elemMatch: { driver: driver._id, response: { $exists: false }, expiresAt: { $gt: now } },
      },
    }),
    Ride.findOne({ driver: driver._id, status: { $in: DRIVER_ACTIVE } }),
  ]);

  const methods = paymentMethodsOf(settings);
  const label = (key?: string | null) =>
    methods.find((m: PaymentMethod) => m.key === key)?.label ?? null;

  let offer: DriverOfferView | null = null;
  if (offerRide) {
    const o = offerRide.offers.find((x) => String(x.driver) === driverId && !x.response)!;
    offer = {
      rideId: offerRide.id,
      origin: place(offerRide.origin) ?? {},
      destination: place(offerRide.destination),
      fareEstimate: offerRide.fareEstimate ?? null,
      distanceM: offerRide.distanceM ?? null,
      paymentLabel: label(offerRide.paymentMethod),
      expiresAt: o.expiresAt!.toISOString(),
      remainingS: Math.max(0, Math.round((o.expiresAt!.getTime() - now.getTime()) / 1000)),
      timeoutS: settings.offerTimeoutS,
    };
  }

  let rideView: DriverRideView | null = null;
  if (ride) {
    const customer = ride.customer ? await Customer.findById(ride.customer) : null;
    rideView = {
      id: ride.id,
      status: ride.status,
      origin: place(ride.origin) ?? {},
      destination: place(ride.destination),
      fareEstimate: ride.fareEstimate ?? null,
      distanceM: ride.distanceM ?? null,
      paymentLabel: label(ride.paymentMethod),
      // Pedido por teléfono: no hay cliente de WhatsApp, sino quien llamó
      customer: customer
        ? { name: customer.name ?? null, phone: dialable(customer.waId) }
        : {
            name: ride.contact?.name ?? null,
            phone: ride.contact?.phone ? `+52${ride.contact.phone}` : null,
          },
      notes: ride.notes ?? null,
    };
  }

  // Corrige un estado que quedó colgado (ej. reinicio a media oferta)
  let status = driver.live.status;
  const busy = status === 'offered' ? !offer : ['en_route', 'on_trip'].includes(status) && !ride;
  if (busy) {
    await setDriverStatus(driver._id, 'available', status);
    status = 'available';
  }

  return {
    driver: { id: driver.id, name: driver.name, phone: driver.phone, status },
    vehicle: shift?.vehicle
      ? {
          unitNumber: shift.vehicle.unitNumber,
          plate: shift.vehicle.plate,
          model: shift.vehicle.model,
          color: shift.vehicle.color,
        }
      : null,
    offer,
    ride: rideView,
  };
}
