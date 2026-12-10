import { z } from 'zod';

/**
 * Catálogo de los mensajes que el bot le manda al cliente. Los textos de aquí son los
 * originales; desde el panel se pueden personalizar (se guardan en Mongo solo los cambios) y
 * restaurar. Los `{nombre}` del texto son variables que el bot llena al enviar.
 */

export const BOT_TEXT_GROUPS = [
  { id: 'start', label: 'Bienvenida e inicio' },
  { id: 'location', label: 'Lugar de recogida' },
  { id: 'destination', label: 'Destino' },
  { id: 'payment', label: 'Tarifa y pago' },
  { id: 'confirm', label: 'Confirmación' },
  { id: 'notify', label: 'Avisos del viaje' },
  { id: 'cancel', label: 'Cancelación y ayuda' },
  { id: 'errors', label: 'Respuestas a errores' },
] as const;
export type BotTextGroup = (typeof BOT_TEXT_GROUPS)[number]['id'];

/** Cómo se manda en WhatsApp: define el límite de caracteres y la vista previa. */
export type BotTextKind = 'text' | 'buttons' | 'location_request' | 'fragment';

export interface BotTextVar {
  name: string;
  description: string;
  /** Valor de ejemplo para la vista previa del panel. */
  example: string;
}

export interface BotTextButton {
  id: string;
  /** Qué hace el botón (no se le muestra al cliente). */
  description: string;
  title: string;
}

export interface BotTextDef {
  group: BotTextGroup;
  label: string;
  help: string;
  kind: BotTextKind;
  body: string;
  vars?: BotTextVar[];
  buttons?: BotTextButton[];
  /** Puede dejarse vacío para no enviarlo (ej. la bienvenida). */
  optional?: boolean;
}

/** Límites de WhatsApp Cloud API. */
export const WA_LIMITS = { text: 4096, interactiveBody: 1024, buttonTitle: 20 } as const;

const v = (name: string, description: string, example: string): BotTextVar => ({
  name,
  description,
  example,
});

export const BOT_TEXTS = {
  // ── Bienvenida e inicio ──────────────────────────────────────────────
  welcome: {
    group: 'start',
    label: 'Mensaje de bienvenida',
    help: 'Se manda al iniciar cada conversación, antes de pedir la ubicación. Déjelo vacío para no enviarlo.',
    kind: 'text',
    optional: true,
    body: '¡Hola! 🚕 Bienvenido a nuestro servicio de taxi.',
    vars: [v('nombre', 'Nombre de perfil de WhatsApp del cliente (puede venir vacío)', 'Ana')],
  },
  askOrigin: {
    group: 'start',
    label: 'Pedir el lugar de recogida',
    help: 'Va con el botón nativo "Enviar ubicación" de WhatsApp.',
    kind: 'location_request',
    body: 'Para enviarle un taxi, compártanos *dónde lo recogemos* con el botón de abajo, o escriba la dirección (calle, número y colonia).',
  },
  confirmLastOrigin: {
    group: 'start',
    label: 'Cliente recurrente: ¿misma dirección?',
    help: 'Cuando el cliente ya pidió antes, se le ofrece la dirección de la última vez.',
    kind: 'buttons',
    body: '¿Lo recogemos en la misma dirección de la vez pasada?\n\n📍 {direccion}',
    vars: [
      v('direccion', 'Dirección de recogida del último viaje', 'Av. Juárez 10, Centro, Pachuca'),
    ],
    buttons: [
      { id: 'last_origin_yes', description: 'Usar la misma dirección', title: 'Sí, ahí mismo' },
      { id: 'last_origin_no', description: 'Pedir otra dirección', title: 'Otra dirección' },
    ],
  },
  activeRide: {
    group: 'start',
    label: 'Ya tiene un pedido en curso',
    help: 'Si el cliente escribe mientras tiene un viaje activo.',
    kind: 'buttons',
    body: 'Ya tiene un pedido en curso ({estado}). Le avisaremos por aquí de cualquier cambio.',
    vars: [v('estado', 'Estado del viaje, ej. "buscando unidad"', 'buscando unidad')],
    buttons: [{ id: 'cancel_ride', description: 'Cancelar el pedido', title: 'Cancelar pedido' }],
  },

  // ── Lugar de recogida ────────────────────────────────────────────────
  askOriginAgain: {
    group: 'location',
    label: 'Volver a pedir la ubicación',
    help: 'Cuando la respuesta no sirvió o el cliente dijo que no era el lugar.',
    kind: 'location_request',
    body: 'Compártanos su ubicación con el botón de abajo, o escriba la dirección con calle, número y colonia.',
  },
  isThisThePlace: {
    group: 'location',
    label: '¿Es aquí? (dirección escrita)',
    help: 'Se manda junto con un pin en el mapa después de buscar una dirección escrita. Aplica al origen y al destino.',
    kind: 'buttons',
    body: '¿Es aquí?\n\n📍 {direccion}',
    vars: [
      v('direccion', 'Dirección que encontró Google', 'Galerías Pachuca, Camino Real de la Plata'),
    ],
    buttons: [
      { id: 'place_yes', description: 'Confirmar el lugar', title: 'Sí, es aquí' },
      { id: 'place_no', description: 'Volver a pedir el lugar', title: 'No' },
    ],
  },
  placeApproximate: {
    group: 'location',
    label: 'Nota de ubicación aproximada',
    help: 'Se agrega al final de "¿Es aquí?" cuando Google no encontró la dirección exacta o cae fuera de la zona de servicio.',
    kind: 'fragment',
    body: '_La ubicación es aproximada; si puede, mejor comparta su ubicación._',
  },
  addressNotFound: {
    group: 'location',
    label: 'Dirección no encontrada',
    help: 'Va con el botón "Enviar ubicación".',
    kind: 'location_request',
    body: 'No encontré esa dirección 😕. Intente con calle, número y colonia, o comparta su ubicación.',
  },
  askReferences: {
    group: 'location',
    label: 'Pedir referencias',
    help: 'Después de tener el lugar de recogida. Si el cliente responde "no" o "ninguna", se guarda sin referencias.',
    kind: 'text',
    body: 'Gracias. ¿Alguna referencia para que el conductor lo encuentre? (ej. "portón azul, frente a la farmacia")',
  },

  // ── Destino ──────────────────────────────────────────────────────────
  askDestination: {
    group: 'destination',
    label: 'Pedir el destino',
    help: 'Va con el botón "Enviar ubicación".',
    kind: 'location_request',
    body: '¿A dónde va? Comparta la ubicación del destino o escriba la dirección.',
  },
  destinationOptionalNote: {
    group: 'destination',
    label: 'Nota de destino opcional',
    help: 'Se agrega a "Pedir el destino" cuando el destino no es obligatorio. El bot reconoce "sin destino", "sin", "no sé" y "ninguno".',
    kind: 'fragment',
    body: 'Si prefiere no indicarlo, escriba *sin destino*.',
  },

  // ── Tarifa y pago ────────────────────────────────────────────────────
  fareEstimate: {
    group: 'payment',
    label: 'Tarifa calculada',
    help: 'Primera línea de "¿Cómo va a pagar?" cuando se pudo calcular la tarifa.',
    kind: 'fragment',
    body: 'La tarifa aproximada es de *{tarifa}*.',
    vars: [v('tarifa', 'Tarifa estimada con signo de pesos', '$100')],
  },
  fareNoDestination: {
    group: 'payment',
    label: 'Tarifa sin destino',
    help: 'Primera línea de "¿Cómo va a pagar?" cuando el cliente no dio destino.',
    kind: 'fragment',
    body: 'Sin destino, el viaje se cobra por taxímetro.',
  },
  fareUnavailable: {
    group: 'payment',
    label: 'Tarifa no disponible',
    help: 'Primera línea de "¿Cómo va a pagar?" si no se pudo calcular la ruta.',
    kind: 'fragment',
    body: 'No pudimos calcular la tarifa; el conductor le dará el total al terminar.',
  },
  askPayment: {
    group: 'payment',
    label: '¿Cómo va a pagar?',
    help: 'Los botones son los métodos de pago activos (pestaña "Métodos de pago"). Con un solo método activo no se pregunta; con más de 3 se muestra una lista.',
    kind: 'buttons',
    body: '{tarifa_info}\n\n¿Cómo va a pagar?',
    vars: [
      v(
        'tarifa_info',
        'Línea de tarifa (calculada, sin destino o no disponible)',
        'La tarifa aproximada es de *$100*.',
      ),
    ],
    buttons: [
      {
        id: 'list',
        description: 'Botón que abre la lista (solo con más de 3 métodos de pago)',
        title: 'Ver opciones',
      },
    ],
  },

  // ── Confirmación ─────────────────────────────────────────────────────
  summary: {
    group: 'confirm',
    label: 'Resumen del pedido',
    help: 'Último paso antes de crear el pedido.',
    kind: 'buttons',
    body: '*Su pedido:*\n📍 Recoger en: {origen}\n📝 Referencias: {referencias}\n🏁 Destino: {destino}\n💵 Tarifa: {tarifa}\n💳 Pago: {pago}',
    vars: [
      v('origen', 'Lugar de recogida', 'Av. Juárez 10, Centro, Pachuca'),
      v('referencias', 'Referencias, o "sin referencias"', 'Portón azul'),
      v('destino', 'Destino, o "sin destino"', 'Galerías Pachuca'),
      v(
        'tarifa',
        'Tarifa aproximada, "por taxímetro" o "se la da el conductor al terminar"',
        '~$100',
      ),
      v('pago', 'Método de pago elegido', 'Efectivo'),
    ],
    buttons: [
      { id: 'confirm_yes', description: 'Crear el pedido', title: 'Confirmar' },
      { id: 'confirm_change', description: 'Empezar de nuevo', title: 'Cambiar' },
      { id: 'confirm_cancel', description: 'Cancelar', title: 'Cancelar' },
    ],
  },
  rideCreated: {
    group: 'confirm',
    label: 'Pedido recibido',
    help: 'Después de confirmar.',
    kind: 'text',
    body: '✅ ¡Listo! Recibimos su pedido y estamos buscando su unidad. Le avisaremos por aquí cuando esté asignada.\n\nSi necesita cancelar, escriba *cancelar*.',
  },

  // ── Avisos del viaje (cambios de estado) ─────────────────────────────
  rideAssigned: {
    group: 'notify',
    label: 'Taxi asignado',
    help: 'Cuando un conductor acepta el viaje.',
    kind: 'text',
    body: '🚕 *Su taxi va en camino.*\nUnidad *#{unidad}* — {vehiculo}, placas *{placas}*.\nConductor: {conductor}.\nLlega en unos {minutos} min.',
    vars: [
      v('unidad', 'Número económico de la unidad', '23'),
      v('vehiculo', 'Modelo y color', 'Nissan Versa blanco'),
      v('placas', 'Placas', 'ABC1234'),
      v('conductor', 'Nombre del conductor', 'Juan Pérez'),
      v('minutos', 'Minutos estimados para llegar', '6'),
    ],
  },
  rideNear: {
    group: 'notify',
    label: 'Taxi cerca',
    help: 'Una sola vez, cuando el conductor está a menos de 500 m del punto de recogida.',
    kind: 'text',
    optional: true,
    body: '🚕 Su taxi está por llegar, por favor esté atento.',
  },
  rideArrived: {
    group: 'notify',
    label: 'Taxi llegó',
    help: 'Cuando el conductor marca "Ya llegué".',
    kind: 'text',
    body: '📍 *Su taxi llegó.* Unidad #{unidad}, placas {placas}. Le esperamos afuera.',
    vars: [v('unidad', 'Número económico de la unidad', '23'), v('placas', 'Placas', 'ABC1234')],
  },
  rideCompleted: {
    group: 'notify',
    label: 'Viaje terminado y calificación',
    help: 'Al terminar el viaje. Lleva una lista para calificar de 1 a 5 estrellas.',
    kind: 'buttons',
    body: '¡Gracias por viajar con nosotros! 🙌\nTotal: *{total}*.\n\n¿Cómo calificaría el servicio?',
    vars: [v('total', 'Monto que cobró el conductor', '$110')],
    buttons: [
      { id: 'list', description: 'Botón que abre la lista de estrellas', title: 'Calificar' },
    ],
  },
  ratingThanks: {
    group: 'notify',
    label: 'Gracias por calificar',
    help: 'Después de que el cliente elige las estrellas.',
    kind: 'text',
    body: '¡Gracias por su calificación! ⭐',
  },
  rideNoDriver: {
    group: 'notify',
    label: 'Sin unidades disponibles',
    help: 'Si no hay ningún conductor disponible cerca o ninguno aceptó.',
    kind: 'text',
    body: 'Por ahora no hay unidades disponibles cerca. 😔 Una operadora le contactará en breve por este chat.',
  },
  driverReleased: {
    group: 'notify',
    label: 'El conductor no puede llegar',
    help: 'Si el conductor suelta el viaje después de aceptarlo; se busca otra unidad.',
    kind: 'text',
    body: 'Su unidad tuvo un imprevisto y no podrá llegar. Ya estamos buscando otra; le avisamos en cuanto esté asignada.',
  },
  rideCancelledByCentral: {
    group: 'notify',
    label: 'Cancelado por la central',
    help: 'Cuando la operadora cancela el pedido desde el panel.',
    kind: 'text',
    body: 'Su pedido fue cancelado por la central. Si aún necesita un taxi, escríbanos. 🚕',
  },

  // ── Cancelación y ayuda ──────────────────────────────────────────────
  cancelled: {
    group: 'cancel',
    label: 'Pedido cancelado',
    help: 'Cuando el cliente escribe "cancelar" o usa el botón de cancelar.',
    kind: 'text',
    body: 'Su pedido fue cancelado. Cuando necesite un taxi, escríbanos. 🚕',
  },
  cannotCancel: {
    group: 'cancel',
    label: 'No se puede cancelar',
    help: 'Si el viaje ya empezó.',
    kind: 'text',
    body: 'Su viaje ya está en curso y no se puede cancelar desde aquí. Escriba *operador* si necesita ayuda.',
  },
  nothingToCancel: {
    group: 'cancel',
    label: 'Nada que cancelar',
    help: 'Si escribe "cancelar" sin tener un pedido.',
    kind: 'text',
    body: 'No tiene ningún pedido en curso. Cuando necesite un taxi, escríbanos. 🚕',
  },
  humanRequested: {
    group: 'cancel',
    label: 'Atención de una operadora',
    help: 'Cuando escribe "operador", "operadora", "ayuda", "humano" o "asesor". Después el bot deja de contestar.',
    kind: 'text',
    body: 'Una operadora le atenderá en breve por este mismo chat. 🙋‍♀️',
  },
  humanClosed: {
    group: 'cancel',
    label: 'Operadoras fuera de horario',
    help: 'Si pide operadora fuera del horario de atención (Bot de WhatsApp → Horario). El bot sigue atendiendo.',
    kind: 'text',
    body: 'En este momento no hay operadoras disponibles. 🕐 Le atendemos {horario}. Mientras tanto, el asistente puede tomar su pedido por aquí.',
    vars: [
      v(
        'horario',
        'Horario de las operadoras en palabras',
        'de lunes a viernes de 07:00 a 22:00 y el sábado de 08:00 a 14:00',
      ),
    ],
  },
  humanReleased: {
    group: 'cancel',
    label: 'Regresa el asistente',
    help: 'Cuando la operadora termina de atender el chat y lo devuelve al bot.',
    kind: 'text',
    body: 'Gracias por su paciencia. 🙌 Si necesita un taxi, escríbanos y el asistente le atiende.',
  },

  // ── Respuestas a errores ─────────────────────────────────────────────
  unsupported: {
    group: 'errors',
    label: 'Tipo de mensaje no soportado',
    help: 'Si manda foto, audio, sticker, etc.',
    kind: 'text',
    body: 'Por ahora solo entiendo texto, botones y ubicación. 🙏',
  },
  useButtons: {
    group: 'errors',
    label: 'Usar los botones',
    help: 'Si escribe texto donde se esperaba un botón; después se repite la pregunta.',
    kind: 'text',
    body: 'Por favor elija una de las opciones de los botones. 👆',
  },
} as const satisfies Record<string, BotTextDef>;

export type BotTextKey = keyof typeof BOT_TEXTS;
export const BOT_TEXT_KEYS = Object.keys(BOT_TEXTS) as BotTextKey[];

export function isBotTextKey(key: string): key is BotTextKey {
  return Object.hasOwn(BOT_TEXTS, key);
}

export function botTextDef(key: BotTextKey): BotTextDef {
  return BOT_TEXTS[key];
}

/** Máximo de caracteres del texto según cómo se manda. */
export function maxLength(def: BotTextDef): number {
  return def.kind === 'text' ? WA_LIMITS.text : WA_LIMITS.interactiveBody;
}

const VAR_RE = /\{([a-z_]+)\}/g;

/** Variables `{nombre}` usadas en un texto. */
export function templateVars(body: string): string[] {
  return [...new Set([...body.matchAll(VAR_RE)].map((m) => m[1]!))];
}

const EMPTY = '\uE000';

/**
 * Sustituye las variables. Una variable vacía se lleva también el espacio y la coma que la
 * anteceden: "¡Hola {nombre}!" → "¡Hola!", "Bienvenido, {nombre}." → "Bienvenido.".
 * Las variables que no vienen en `vars` se dejan tal cual.
 */
export function renderTemplate(body: string, vars: Record<string, string | undefined>): string {
  return body
    .replace(VAR_RE, (match, name: string) => {
      if (!(name in vars)) return match;
      const value = vars[name]?.trim();
      return value ? value : EMPTY;
    })
    .replace(/[ \t]*[,;]?[ \t]*\uE000/g, '')
    .trim();
}

/** Entrada del panel para personalizar un mensaje. */
export const BotTextUpdateInput = z.object({
  body: z.string(),
  buttons: z.record(z.string(), z.string()).default({}),
});
export type BotTextUpdateInput = z.infer<typeof BotTextUpdateInput>;

/** Errores de un texto personalizado (vacío si es válido). Mismas reglas en panel y servidor. */
export function validateBotText(key: BotTextKey, input: BotTextUpdateInput): string[] {
  const def: BotTextDef = BOT_TEXTS[key];
  const errors: string[] = [];
  const body = input.body.trim();

  if (!body && !def.optional) errors.push('El mensaje no puede quedar vacío');
  if (body.length > maxLength(def)) {
    errors.push(`El mensaje no puede pasar de ${maxLength(def)} caracteres`);
  }
  const allowed = new Set((def.vars ?? []).map((x) => x.name));
  for (const name of templateVars(body)) {
    if (!allowed.has(name)) errors.push(`La variable {${name}} no existe en este mensaje`);
  }
  for (const [id, title] of Object.entries(input.buttons)) {
    const button = def.buttons?.find((b) => b.id === id);
    if (!button) {
      errors.push(`El botón "${id}" no existe en este mensaje`);
      continue;
    }
    if (!title.trim()) errors.push(`El botón "${button.title}" no puede quedar vacío`);
    if (title.trim().length > WA_LIMITS.buttonTitle) {
      errors.push(`El botón "${title.trim()}" pasa de ${WA_LIMITS.buttonTitle} caracteres`);
    }
  }
  return errors;
}

/** Lo que regresa GET /bot-messages: el catálogo con el texto actual de cada mensaje. */
export interface BotTextView {
  key: BotTextKey;
  body: string;
  buttons: Record<string, string>;
  customized: boolean;
}
