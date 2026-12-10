import { z } from 'zod';
import type { DriverStatus } from './driverStatus.js';
import type { RideStatus } from './rideStatus.js';

// ── Socket.IO ───────────────────────────────────────────────────────────────

/** Ruta de Socket.IO: bajo /api para que pase por el mismo proxy que la API REST. */
export const SOCKET_PATH = '/api/socket.io';

/** Eventos servidor → conductor (room `driver:{id}`). La app vuelve a leer GET /driver/me. */
export const DRIVER_EVENTS = {
  offerNew: 'offer:new',
  offerCancelled: 'offer:cancelled',
  rideUpdated: 'ride:updated',
} as const;

/** Eventos servidor → panel (room `operators`). */
export const OPERATOR_EVENTS = {
  rideUpdated: 'ride:updated',
  driverLocation: 'driver:location',
  driverStatus: 'driver:status',
  /** Mensaje nuevo, cambio de entrega o de atención humana en el chat de un cliente. */
  chatUpdated: 'chat:updated',
} as const;

/** Evento conductor → servidor con su posición (con ack). */
export const LOCATION_EVENT = 'location';

export const DriverLocationInput = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  /** Grados (0 = norte). */
  heading: z.number().min(0).max(360).nullish(),
  /** Metros por segundo. */
  speed: z.number().min(0).nullish(),
  /** Precisión del GPS en metros. */
  accuracy: z.number().min(0).nullish(),
});
export type DriverLocationInput = z.infer<typeof DriverLocationInput>;

export interface DriverLocationEvent {
  driverId: string;
  lat: number;
  lng: number;
  heading?: number | null;
  at: string;
}

// ── REST /driver/me ─────────────────────────────────────────────────────────

export const DriverAvailabilityInput = z.object({ available: z.boolean() });
export type DriverAvailabilityInput = z.infer<typeof DriverAvailabilityInput>;

export const OfferResponseInput = z.object({ accept: z.boolean() });
export type OfferResponseInput = z.infer<typeof OfferResponseInput>;

/** Estados a los que el conductor mueve el viaje, en orden. */
export const DRIVER_RIDE_STEPS = [
  'driver_arriving',
  'arrived',
  'in_progress',
  'completed',
] as const;
export type DriverRideStep = (typeof DRIVER_RIDE_STEPS)[number];

/** Siguiente paso del viaje y el texto de su botón en la app del conductor. */
export const NEXT_DRIVER_STEP: Partial<Record<RideStatus, { to: DriverRideStep; label: string }>> =
  {
    assigned: { to: 'driver_arriving', label: 'Voy en camino' },
    driver_arriving: { to: 'arrived', label: 'Ya llegué' },
    arrived: { to: 'in_progress', label: 'Inicié el viaje' },
    in_progress: { to: 'completed', label: 'Terminé el viaje' },
  };

/** Hasta aquí el conductor puede soltar un viaje (regresa a buscar unidad). */
export const DRIVER_RELEASABLE: readonly RideStatus[] = ['assigned', 'driver_arriving'];

export const MAX_FARE = 100_000;

export const DriverRideStepInput = z
  .object({
    to: z.enum(DRIVER_RIDE_STEPS),
    /** Monto cobrado; obligatorio al terminar. */
    fareFinal: z.number().min(0).max(MAX_FARE).optional(),
  })
  .refine((v) => v.to !== 'completed' || v.fareFinal !== undefined, {
    message: 'Capture el monto cobrado',
    path: ['fareFinal'],
  });
export type DriverRideStepInput = z.infer<typeof DriverRideStepInput>;

export interface PlaceView {
  text?: string;
  references?: string;
  lat?: number;
  lng?: number;
  /** Lugar conocido cerca, para ubicar la dirección de un vistazo. */
  landmark?: { name: string; distanceM: number };
}

/** Partes de una dirección que ya no ayudan a ubicarla: CP, estado y país. */
const ADDRESS_TAIL = /^(\d{5}\b|m[eé]xico$|hgo\.?$|hidalgo$|edo\.? ?m[eé]x\.?$|cdmx$)/i;

/**
 * Dirección corta para la pantalla del conductor: "Blvd. Felipe Ángeles 474, Club de Golf,
 * 42083 Pachuca de Soto, Hgo., México" → "Blvd. Felipe Ángeles 474, Club de Golf". Quita
 * también partes repetidas (WhatsApp a veces manda la dirección dos veces).
 */
export function shortAddress(text: string | undefined | null): string {
  if (!text) return '';
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const raw of text.split(',')) {
    const part = raw.trim();
    if (!part) continue;
    if (ADDRESS_TAIL.test(part)) break;
    const key = part.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    parts.push(part);
    if (parts.length === 3) break;
  }
  return parts.length ? parts.join(', ') : text.split(',')[0]!.trim();
}

/** "Cerca de Club de Golf Pachuca" o, si está a menos de 60 m, "En Club de Golf Pachuca". */
export function landmarkLabel(l: { name: string; distanceM: number }) {
  return `${l.distanceM < 60 ? 'En' : 'Cerca de'} ${l.name}`;
}

/** Oferta pendiente que ve el conductor. */
export interface DriverOfferView {
  rideId: string;
  origin: PlaceView;
  destination: PlaceView | null;
  fareEstimate: number | null;
  distanceM: number | null;
  paymentLabel: string | null;
  expiresAt: string;
  /** Segundos que le quedan según el reloj del servidor (el del teléfono puede estar mal). */
  remainingS: number;
  timeoutS: number;
}

/** Viaje en curso del conductor (ya aceptado). */
export interface DriverRideView {
  id: string;
  status: RideStatus;
  origin: PlaceView;
  destination: PlaceView | null;
  fareEstimate: number | null;
  distanceM: number | null;
  paymentLabel: string | null;
  customer: { name: string | null; phone: string | null };
  /** Nota de la central (pedidos por teléfono), ej. "lleva silla de ruedas". */
  notes: string | null;
}

export interface DriverMeView {
  driver: { id: string; name: string; phone: string; status: DriverStatus };
  vehicle: { unitNumber: string; plate: string; model: string; color: string } | null;
  offer: DriverOfferView | null;
  ride: DriverRideView | null;
}

// ── Panel: asignación manual ────────────────────────────────────────────────

export const RideOfferInput = z.object({ driverId: z.string().length(24) });
export type RideOfferInput = z.infer<typeof RideOfferInput>;

/** Viajes que siguen abiertos (lo que la operadora vigila). */
export const OPEN_RIDE_STATUSES: readonly RideStatus[] = [
  'pending_review',
  'dispatching',
  'no_driver',
  'assigned',
  'driver_arriving',
  'arrived',
  'in_progress',
];

/** Distancia en metros entre dos puntos (fórmula del haversine). */
export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
