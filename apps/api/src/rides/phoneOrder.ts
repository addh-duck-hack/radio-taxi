import type { FastifyBaseLogger } from 'fastify';
import {
  PhoneRideInput,
  MAP_ONLY_PLACE,
  normalizePhone,
  type CallerHistoryView,
  type GeocodeView,
} from '@radiotaxi/shared';
import { Customer, Ride, getSettings, paymentMethodsOf } from '../models/index.js';
import { HttpError } from '../plugins/errors.js';
import { estimateFare } from '../fare/estimate.js';
import { startDispatch } from '../dispatch/dispatcher.js';
import { geocodeInArea } from '../routing/geocodeInArea.js';
import {
  toPoint,
  type Geocoder,
  type LandmarkFinder,
  type LatLng,
  type RoutingProvider,
} from '../routing/types.js';
import { addLandmarks } from './landmarks.js';
import { rideChanged } from './transition.js';

export interface PhoneOrderDeps {
  routing?: RoutingProvider | null;
  geocoder?: Geocoder | null;
  landmarks?: LandmarkFinder | null;
  log?: Pick<FastifyBaseLogger, 'warn' | 'error'>;
}

/** Dirección escrita por la operadora → punto en el mapa (dentro de la zona de servicio). */
export async function geocodeAddress(address: string, deps: PhoneOrderDeps): Promise<GeocodeView> {
  if (!deps.geocoder) {
    throw new HttpError(503, 'Sin Google Maps en el servidor: marque el punto en el mapa');
  }
  const found = await geocodeInArea(deps.geocoder, address);
  if (!found) throw new HttpError(404, 'No se encontró esa dirección; márquela en el mapa');
  return {
    lat: found.location.lat,
    lng: found.location.lng,
    address: found.formattedAddress,
    approximate: found.approximate,
  };
}

/** Dirección de un punto marcado en el mapa; null si no hay Google o no encontró calle. */
export async function reverseGeocode(point: LatLng, deps: PhoneOrderDeps): Promise<string | null> {
  if (!deps.geocoder) return null;
  try {
    return await deps.geocoder.reverse(point);
  } catch (err) {
    deps.log?.warn({ err }, 'no se pudo obtener la dirección del punto');
    return null;
  }
}

/** El texto que escribió la operadora o, si solo marcó el punto, la dirección de Google. */
async function placeText(p: LatLng & { text?: string }, deps: PhoneOrderDeps) {
  return p.text ?? (await reverseGeocode(p, deps)) ?? MAP_ONLY_PLACE;
}

/**
 * Crea el viaje que dictó el cliente por teléfono. Con destino se calcula la tarifa estimada.
 * La operadora ya revisó el pedido, así que por defecto se busca unidad de inmediato (sin
 * importar el modo de despacho); con `dispatch: false` queda "Por revisar".
 */
export async function createPhoneRide(body: unknown, actor: string, deps: PhoneOrderDeps) {
  const input = PhoneRideInput.parse(body);

  const methods = paymentMethodsOf(await getSettings()).filter((m) => m.active);
  const paymentMethod = input.paymentMethod ?? methods[0]?.key;
  if (input.paymentMethod && !methods.some((m) => m.key === input.paymentMethod)) {
    throw new HttpError(400, 'Ese método de pago no está activo');
  }

  const at = new Date();
  let route: { distanceM: number; durationS: number } | null = null;
  let fareEstimate: number | undefined;
  if (input.destination && deps.routing) {
    try {
      route = await deps.routing.route(input.origin, input.destination);
      if (route) {
        const settings = await getSettings();
        fareEstimate = estimateFare({
          ...route,
          at,
          timeZone: settings.timezone,
          fare: settings.fare!,
        }).amount;
      }
    } catch (err) {
      deps.log?.error({ err }, 'no se pudo calcular la ruta del pedido telefónico');
    }
  }

  const originText = await placeText(input.origin, deps);
  const destinationText = input.destination && (await placeText(input.destination, deps));

  const ride = await Ride.create({
    channel: 'phone',
    contact: { name: input.name, phone: input.phone },
    origin: {
      text: originText,
      references: input.origin.references,
      location: toPoint(input.origin),
    },
    destination: input.destination
      ? { text: destinationText, location: toPoint(input.destination) }
      : undefined,
    distanceM: route?.distanceM,
    durationS: route?.durationS,
    fareEstimate,
    paymentMethod,
    notes: input.notes,
    status: 'pending_review',
    statusTimes: { draft: at, pending_review: at },
    events: [{ type: 'created', actor, payload: { channel: 'phone' }, at }],
  });

  // Antes del despacho, para que el conductor ya vea el lugar de referencia en la oferta
  if (deps.landmarks) await addLandmarks(ride._id, deps.landmarks, deps.log);

  let dispatch: Awaited<ReturnType<typeof startDispatch>> | null = null;
  if (input.dispatch) {
    dispatch = await startDispatch(ride.id, actor).catch((err) => {
      deps.log?.error({ err, ride: ride.id }, 'no se pudo iniciar el despacho');
      return null;
    });
  } else {
    rideChanged(ride);
  }
  const fresh = (await Ride.findById(ride._id)) ?? ride;
  return { id: fresh.id as string, status: fresh.status, fareEstimate, dispatch };
}

const MAX_PLACES = 5;

/**
 * Quién llama: nombre y direcciones de sus viajes anteriores (por teléfono y, si tiene, por
 * WhatsApp con el mismo número), las más recientes primero y sin repetir.
 */
export async function callerHistory(rawPhone: string): Promise<CallerHistoryView> {
  const phone = normalizePhone(rawPhone);
  if (!/^\d{10}$/.test(phone)) throw new HttpError(400, 'Teléfono de 10 dígitos');

  const customer = await Customer.findOne({ waId: { $in: [`52${phone}`, `521${phone}`] } });
  const rides = await Ride.find({
    $or: [{ 'contact.phone': phone }, ...(customer ? [{ customer: customer._id }] : [])],
    status: { $ne: 'draft' },
  })
    .sort({ createdAt: -1 })
    .limit(30)
    .select('contact origin createdAt');

  const places: CallerHistoryView['places'] = [];
  const seen = new Set<string>();
  for (const r of rides) {
    const [lng, lat] = r.origin?.location?.coordinates ?? [];
    const text = r.origin?.text;
    if (!text || lat === undefined || lng === undefined) continue;
    const key = text.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    places.push({ text, references: r.origin?.references ?? undefined, lat, lng });
    if (places.length >= MAX_PLACES) break;
  }

  const name = rides.find((r) => r.contact?.name)?.contact?.name ?? customer?.name ?? undefined;
  return { name: name ?? undefined, rides: rides.length, places };
}
