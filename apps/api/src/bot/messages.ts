import type { BotTextKey, PaymentMethod } from '@radiotaxi/shared';
import type { OutgoingMessage } from '../whatsapp/client.js';
import type { BotTexts } from './texts.js';

/**
 * Arma los mensajes de WhatsApp del bot a partir de los textos configurables (catálogo
 * `BOT_TEXTS` + personalizaciones del panel). Aquí solo vive la estructura: qué botones lleva
 * cada mensaje y con qué id; los textos se editan desde el panel.
 */

const money = (n: number) => `$${n.toLocaleString('es-MX')}`;

/** Prefijo de los ids de botón/fila de los métodos de pago: "pay:cash". */
export const PAY_PREFIX = 'pay:';

/** Filas de la calificación: "rate:<rideId>:<estrellas>". */
export const RATE_PREFIX = 'rate:';
const RATING_ROWS: [number, string][] = [
  [5, '⭐⭐⭐⭐⭐ Excelente'],
  [4, '⭐⭐⭐⭐ Bueno'],
  [3, '⭐⭐⭐ Regular'],
  [2, '⭐⭐ Malo'],
  [1, '⭐ Muy malo'],
];

export interface SummaryData {
  origin: string;
  references?: string;
  destination?: string;
  fare?: number;
  noDestination: boolean;
  payment: string;
}

export function botMessages(t: BotTexts) {
  const text = (key: BotTextKey, vars?: Record<string, string | undefined>): OutgoingMessage => ({
    type: 'text',
    body: t.body(key, vars),
  });
  const locationRequest = (body: string): OutgoingMessage => ({ type: 'location_request', body });
  const buttons = (
    key: BotTextKey,
    ids: string[],
    vars?: Record<string, string | undefined>,
    body = t.body(key, vars),
  ): OutgoingMessage => ({
    type: 'buttons',
    body,
    buttons: ids.map((id) => ({ id, title: t.button(key, id) })),
  });
  const join = (...parts: string[]) => parts.filter(Boolean).join('\n\n');

  return {
    /** null si la bienvenida está vacía (desactivada). */
    welcome: (name?: string): OutgoingMessage | null => {
      const body = t.body('welcome', { nombre: name });
      return body ? { type: 'text', body } : null;
    },
    askOrigin: () => locationRequest(t.body('askOrigin')),
    askOriginAgain: () => locationRequest(t.body('askOriginAgain')),
    confirmLastOrigin: (address: string) =>
      buttons('confirmLastOrigin', ['last_origin_yes', 'last_origin_no'], { direccion: address }),
    activeRide: (status: string) => buttons('activeRide', ['cancel_ride'], { estado: status }),

    isThisThePlace: (address: string, approximate: boolean) =>
      buttons(
        'isThisThePlace',
        ['place_yes', 'place_no'],
        undefined,
        join(
          t.body('isThisThePlace', { direccion: address }),
          approximate ? t.body('placeApproximate') : '',
        ),
      ),
    addressNotFound: () => locationRequest(t.body('addressNotFound')),
    askReferences: () => text('askReferences'),

    askDestination: (optional: boolean) =>
      locationRequest(
        join(t.body('askDestination'), optional ? t.body('destinationOptionalNote') : ''),
      ),

    /** Botones con 2–3 métodos activos; lista con más de 3. */
    askPayment: (
      fare: number | undefined,
      noDestination: boolean,
      methods: PaymentMethod[],
    ): OutgoingMessage => {
      const fareInfo =
        fare !== undefined
          ? t.body('fareEstimate', { tarifa: money(fare) })
          : noDestination
            ? t.body('fareNoDestination')
            : t.body('fareUnavailable');
      const body = t.body('askPayment', { tarifa_info: fareInfo });
      if (methods.length <= 3) {
        return {
          type: 'buttons',
          body,
          buttons: methods.map((m) => ({ id: PAY_PREFIX + m.key, title: m.label })),
        };
      }
      return {
        type: 'list',
        body,
        button: t.button('askPayment', 'list'),
        rows: methods.map((m) => ({ id: PAY_PREFIX + m.key, title: m.label })),
      };
    },

    summary: (s: SummaryData) =>
      buttons('summary', ['confirm_yes', 'confirm_change', 'confirm_cancel'], {
        origen: s.origin,
        referencias: s.references || 'sin referencias',
        destino: s.destination ?? 'sin destino',
        tarifa:
          s.fare !== undefined
            ? `~${money(s.fare)}`
            : s.noDestination
              ? 'por taxímetro'
              : 'se la da el conductor al terminar',
        pago: s.payment,
      }),
    rideCreated: () => text('rideCreated'),

    // ── Avisos del viaje ─────────────────────────────────────────────
    rideAssigned: (vars: {
      unidad: string;
      vehiculo: string;
      placas: string;
      conductor: string;
      minutos: string;
    }) => text('rideAssigned', vars),
    /** null si el aviso está vacío (desactivado). */
    rideNear: (): OutgoingMessage | null => {
      const body = t.body('rideNear');
      return body ? { type: 'text', body } : null;
    },
    rideArrived: (vars: { unidad: string; placas: string }) => text('rideArrived', vars),
    rideCompleted: (rideId: string, total?: number): OutgoingMessage => ({
      type: 'list',
      body: t.body('rideCompleted', { total: total !== undefined ? money(total) : undefined }),
      button: t.button('rideCompleted', 'list'),
      rows: RATING_ROWS.map(([n, title]) => ({ id: `${RATE_PREFIX}${rideId}:${n}`, title })),
    }),
    ratingThanks: () => text('ratingThanks'),
    rideNoDriver: () => text('rideNoDriver'),
    driverReleased: () => text('driverReleased'),
    rideCancelledByCentral: () => text('rideCancelledByCentral'),

    cancelled: () => text('cancelled'),
    cannotCancel: () => text('cannotCancel'),
    nothingToCancel: () => text('nothingToCancel'),
    humanRequested: () => text('humanRequested'),
    humanReleased: () => text('humanReleased'),
    humanClosed: (horario: string) => text('humanClosed', { horario }),
    unsupported: () => text('unsupported'),
    useButtons: () => text('useButtons'),
  };
}

export type BotMessages = ReturnType<typeof botMessages>;

/** Estados del viaje como los ve el cliente. */
export const RIDE_STATUS_LABELS: Record<string, string> = {
  draft: 'en captura',
  pending_review: 'buscando unidad',
  dispatching: 'buscando unidad',
  no_driver: 'buscando unidad',
  assigned: 'unidad asignada',
  driver_arriving: 'su taxi va en camino',
  arrived: 'su taxi llegó',
  in_progress: 'en viaje',
};
