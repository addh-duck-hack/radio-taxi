import type { OutgoingMessage } from '../whatsapp/client.js';

/** Textos del bot en un solo lugar, para ajustarlos sin tocar la lógica. */

export const PAYMENT_LABELS = {
  cash: 'Efectivo',
  card: 'Tarjeta',
  transfer: 'Transferencia',
} as const;

const money = (n: number) => `$${n.toLocaleString('es-MX')}`;

export const msg = {
  askOrigin: (): OutgoingMessage => ({
    type: 'location_request',
    body:
      '¡Hola! 🚕 Para enviarle un taxi, compártanos *dónde lo recogemos* con el botón de abajo, ' +
      'o escriba la dirección (calle, número y colonia).',
  }),

  askOriginAgain: (): OutgoingMessage => ({
    type: 'location_request',
    body: 'Compártanos su ubicación con el botón de abajo, o escriba la dirección con calle, número y colonia.',
  }),

  confirmLastOrigin: (text: string): OutgoingMessage => ({
    type: 'buttons',
    body: `¡Hola de nuevo! 🚕 ¿Lo recogemos en la misma dirección de la vez pasada?\n\n📍 ${text}`,
    buttons: [
      { id: 'last_origin_yes', title: 'Sí, ahí mismo' },
      { id: 'last_origin_no', title: 'Otra dirección' },
    ],
  }),

  isThisThePlace: (address: string, approximate: boolean): OutgoingMessage => ({
    type: 'buttons',
    body:
      `¿Es aquí?\n\n📍 ${address}` +
      (approximate
        ? '\n\n_La ubicación es aproximada; si puede, mejor comparta su ubicación._'
        : ''),
    buttons: [
      { id: 'place_yes', title: 'Sí, es aquí' },
      { id: 'place_no', title: 'No' },
    ],
  }),

  addressNotFound: (): OutgoingMessage => ({
    type: 'location_request',
    body: 'No encontré esa dirección 😕. Intente con calle, número y colonia, o comparta su ubicación.',
  }),

  askReferences: (): OutgoingMessage => ({
    type: 'text',
    body: 'Gracias. ¿Alguna referencia para que el conductor lo encuentre? (ej. "portón azul, frente a la farmacia")',
  }),

  askDestination: (optional: boolean): OutgoingMessage => ({
    type: 'location_request',
    body:
      '¿A dónde va? Comparta la ubicación del destino o escriba la dirección.' +
      (optional ? '\n\nSi prefiere no indicarlo, escriba *sin destino*.' : ''),
  }),

  askPayment: (fare: number | undefined, noDestination: boolean): OutgoingMessage => ({
    type: 'buttons',
    body:
      (fare !== undefined
        ? `La tarifa aproximada es de *${money(fare)}*.`
        : noDestination
          ? 'Sin destino, el viaje se cobra por taxímetro.'
          : 'No pudimos calcular la tarifa; el conductor le dará el total al terminar.') +
      '\n\n¿Cómo va a pagar?',
    buttons: [
      { id: 'pay_cash', title: PAYMENT_LABELS.cash },
      { id: 'pay_card', title: PAYMENT_LABELS.card },
      { id: 'pay_transfer', title: PAYMENT_LABELS.transfer },
    ],
  }),

  summary: (s: {
    origin: string;
    references?: string;
    destination?: string;
    fare?: number;
    payment: string;
  }): OutgoingMessage => ({
    type: 'buttons',
    body: [
      '*Su pedido:*',
      `📍 Recoger en: ${s.origin}`,
      s.references ? `📝 Referencias: ${s.references}` : null,
      `🏁 Destino: ${s.destination ?? 'sin destino'}`,
      `💵 Tarifa: ${s.fare !== undefined ? `~${money(s.fare)}` : 'por taxímetro'}`,
      `💳 Pago: ${s.payment}`,
    ]
      .filter(Boolean)
      .join('\n'),
    buttons: [
      { id: 'confirm_yes', title: 'Confirmar' },
      { id: 'confirm_change', title: 'Cambiar' },
      { id: 'confirm_cancel', title: 'Cancelar' },
    ],
  }),

  rideCreated: (): OutgoingMessage => ({
    type: 'text',
    body: '✅ ¡Listo! Recibimos su pedido y estamos buscando su unidad. Le avisaremos por aquí cuando esté asignada.\n\nSi necesita cancelar, escriba *cancelar*.',
  }),

  activeRide: (status: string): OutgoingMessage => ({
    type: 'buttons',
    body: `Ya tiene un pedido en curso (${status}). Le avisaremos por aquí de cualquier cambio.`,
    buttons: [{ id: 'cancel_ride', title: 'Cancelar pedido' }],
  }),

  cancelled: (): OutgoingMessage => ({
    type: 'text',
    body: 'Su pedido fue cancelado. Cuando necesite un taxi, escríbanos. 🚕',
  }),

  cannotCancel: (): OutgoingMessage => ({
    type: 'text',
    body: 'Su viaje ya está en curso y no se puede cancelar desde aquí. Escriba *operador* si necesita ayuda.',
  }),

  nothingToCancel: (): OutgoingMessage => ({
    type: 'text',
    body: 'No tiene ningún pedido en curso. Cuando necesite un taxi, escríbanos. 🚕',
  }),

  humanRequested: (): OutgoingMessage => ({
    type: 'text',
    body: 'Una operadora le atenderá en breve por este mismo chat. 🙋‍♀️',
  }),

  unsupported: (): OutgoingMessage => ({
    type: 'text',
    body: 'Por ahora solo entiendo texto, botones y ubicación. 🙏',
  }),

  useButtons: (): OutgoingMessage => ({
    type: 'text',
    body: 'Por favor elija una de las opciones de los botones. 👆',
  }),
};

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
