import type { FastifyBaseLogger } from 'fastify';
import type { Types } from 'mongoose';
import { canTransition, describeHours, isWithinHours, type RideStatus } from '@radiotaxi/shared';
import {
  Customer,
  Ride,
  WaMessage,
  getSettings,
  operatorHoursOf,
  paymentMethodsOf,
} from '../models/index.js';
import { estimateFare } from '../fare/estimate.js';
import { cancelRide } from '../rides/lifecycle.js';
import {
  fromPoint,
  toPoint,
  type Geocoder,
  type LandmarkFinder,
  type RoutingProvider,
} from '../routing/types.js';
import { addLandmarks } from '../rides/landmarks.js';
import { chatChanged, type MessageSender, type OutgoingMessage } from '../whatsapp/client.js';
import type { IncomingContent, IncomingMessage } from '../whatsapp/payload.js';
import { nationalNumber } from '../whatsapp/phone.js';
import {
  PAY_PREFIX,
  RATE_PREFIX,
  RIDE_STATUS_LABELS,
  botMessages,
  type BotMessages,
} from './messages.js';
import { startDispatch } from '../dispatch/dispatcher.js';
import { getBotTexts } from './texts.js';
import type { BotSession, Place, SessionStore } from './session.js';

export interface BotDeps {
  sessions: SessionStore;
  sender: MessageSender;
  /** null si no hay GOOGLE_MAPS_API_KEY: no se calcula tarifa ni se geocodifica texto. */
  routing: RoutingProvider | null;
  geocoder: Geocoder | null;
  /** Lugar conocido cerca del origen y destino para el conductor (null sin Google). */
  landmarks?: LandmarkFinder | null;
  log?: Pick<FastifyBaseLogger, 'error' | 'warn'>;
  now?: () => Date;
}

/** Estados en los que el viaje sigue "vivo" para el cliente. */
const ACTIVE: RideStatus[] = [
  'pending_review',
  'dispatching',
  'no_driver',
  'assigned',
  'driver_arriving',
  'arrived',
  'in_progress',
];

const CANCEL_WORDS = new Set(['cancelar', 'cancela', 'cancelo']);
const HUMAN_WORDS = new Set(['operador', 'operadora', 'ayuda', 'humano', 'asesor']);
const NO_DESTINATION = new Set(['sin destino', 'no se', 'sin', 'ninguno']);
const NO_REFERENCES = new Set(['no', 'ninguna', 'ninguno', 'sin referencias', 'n/a', '-']);

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim()
    .replace(/[.!¡¿?]+$/, '');

/**
 * Procesa un mensaje entrante del cliente: idempotente (un mensaje repetido por Meta se ignora),
 * con comandos `cancelar` / `operador` en cualquier momento. Ver la nota "Bot Conversacional".
 */
export async function handleIncomingMessage(m: IncomingMessage, deps: BotDeps): Promise<void> {
  const customer = await Customer.findOneAndUpdate(
    { waId: m.from },
    { $setOnInsert: { waId: m.from, phone: nationalNumber(m.from), name: m.profileName } },
    { upsert: true, returnDocument: 'after' },
  );

  // Idempotencia: se guarda el mensaje y solo cuenta como atendido al terminar (processedAt).
  // Si un intento anterior falló a medias, el reintento de la cola lo vuelve a procesar.
  const record = await WaMessage.findOneAndUpdate(
    { waMessageId: m.id },
    {
      $setOnInsert: {
        waMessageId: m.id,
        customer: customer._id,
        direction: 'in',
        type: m.content.kind,
        payload: m.raw,
      },
    },
    { upsert: true, returnDocument: 'after' },
  );
  if (record.processedAt) return; // Meta lo reenvió: ya se contestó
  chatChanged(customer._id);

  // Lo atiende una operadora: el mensaje queda guardado para el panel y el bot no contesta.
  if (!customer.needsHuman) {
    // Si algo falla (ej. Meta no responde), la sesión regresa a como estaba para que el
    // reintento de la cola procese el mensaje desde el mismo paso.
    const before = await deps.sessions.get(m.from);
    try {
      await new Conversation(m.from, customer._id, customer.name ?? undefined, deps).handle(
        m.content,
      );
    } catch (err) {
      if (before) await deps.sessions.set(m.from, before);
      else await deps.sessions.delete(m.from);
      throw err;
    }
  }
  await WaMessage.updateOne({ _id: record._id }, { processedAt: new Date() });
}

class Conversation {
  private now: () => Date;
  /** Mensajes con los textos configurados en el panel (se cargan al empezar `handle`). */
  private msg!: BotMessages;

  constructor(
    private waId: string,
    private customerId: Types.ObjectId,
    private customerName: string | undefined,
    private deps: BotDeps,
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  private send(message: OutgoingMessage) {
    return this.deps.sender.send(this.waId, message, { customer: this.customerId });
  }

  private save(session: BotSession) {
    return this.deps.sessions.set(this.waId, session);
  }

  async handle(content: IncomingContent) {
    this.msg = botMessages(await getBotTexts());
    const text = content.kind === 'text' ? normalize(content.text) : '';
    const replyId = content.kind === 'reply' ? content.id : '';

    if (replyId.startsWith(RATE_PREFIX)) return this.rate(replyId);
    if (CANCEL_WORDS.has(text) || replyId === 'cancel_ride' || replyId === 'confirm_cancel') {
      return this.cancel();
    }
    if (HUMAN_WORDS.has(text)) return this.requestHuman();
    if (content.kind === 'unsupported') return this.send(this.msg.unsupported());

    const session = await this.deps.sessions.get(this.waId);
    if (!session) {
      const active = await Ride.findOne({ customer: this.customerId, status: { $in: ACTIVE } });
      if (active)
        return this.send(this.msg.activeRide(RIDE_STATUS_LABELS[active.status] ?? active.status));
      return this.start();
    }

    switch (session.step) {
      case 'confirm_last_origin':
        return this.onConfirmLastOrigin(session, content);
      case 'origin':
        return this.onOrigin(session, content);
      case 'origin_confirm':
        return this.onPlaceConfirm(session, content, 'origin');
      case 'references':
        return this.onReferences(session, content);
      case 'destination':
        return this.onDestination(session, content);
      case 'destination_confirm':
        return this.onPlaceConfirm(session, content, 'destination');
      case 'payment':
        return this.onPayment(session, content);
      case 'confirm':
        return this.onConfirm(session, content);
    }
  }

  // ── Inicio ────────────────────────────────────────────────────────────

  /** @param skipLastOrigin "Cambiar" en el resumen: sin bienvenida ni dirección anterior. */
  private async start({ skipLastOrigin = false } = {}) {
    if (!skipLastOrigin) {
      const welcome = this.msg.welcome(this.customerName);
      if (welcome) await this.send(welcome);
    }
    const customer = await Customer.findById(this.customerId);
    const last = customer?.lastOrigin;
    if (!skipLastOrigin && last?.location?.coordinates?.length) {
      await this.save({
        step: 'confirm_last_origin',
        origin: {
          location: fromPoint(last.location),
          text: last.text ?? undefined,
          references: last.references ?? undefined,
        },
      });
      return this.send(this.msg.confirmLastOrigin(last.text ?? 'Ubicación de la vez pasada'));
    }
    await this.save({ step: 'origin' });
    return this.send(this.msg.askOrigin());
  }

  private async onConfirmLastOrigin(s: BotSession, c: IncomingContent) {
    if (c.kind === 'reply' && c.id === 'last_origin_yes' && s.origin) {
      return this.askDestination({ step: 'destination', origin: s.origin });
    }
    if (c.kind === 'reply' && c.id === 'last_origin_no') {
      await this.save({ step: 'origin' });
      return this.send(this.msg.askOriginAgain());
    }
    // Mandó directamente otra ubicación o dirección
    return this.onOrigin({ step: 'origin' }, c);
  }

  // ── Origen ────────────────────────────────────────────────────────────

  private async onOrigin(s: BotSession, c: IncomingContent) {
    if (c.kind === 'location') {
      s.origin = { location: { lat: c.lat, lng: c.lng }, text: placeText(c) };
      s.step = 'references';
      await this.save(s);
      return this.send(this.msg.askReferences());
    }
    if (c.kind === 'text') return this.geocodeAndConfirm(s, c.text, 'origin_confirm');
    return this.send(this.msg.askOriginAgain());
  }

  private async geocodeAndConfirm(
    s: BotSession,
    address: string,
    step: 'origin_confirm' | 'destination_confirm',
  ) {
    const found = await this.geocode(address);
    if (!found) return this.send(this.msg.addressNotFound());
    s.pending = found;
    s.step = step;
    await this.save(s);
    await this.send({
      type: 'location',
      lat: found.location.lat,
      lng: found.location.lng,
      address: found.formattedAddress,
    });
    return this.send(this.msg.isThisThePlace(found.formattedAddress, found.approximate));
  }

  private async geocode(address: string) {
    if (!this.deps.geocoder) return null;
    try {
      const settings = await getSettings();
      const b = settings.serviceBounds;
      const bounds =
        b?.south != null && b.west != null && b.north != null && b.east != null
          ? { south: b.south, west: b.west, north: b.north, east: b.east }
          : undefined;
      return await this.deps.geocoder.geocode(address, { area: settings.serviceArea, bounds });
    } catch (err) {
      this.deps.log?.error({ err }, 'geocoding falló');
      return null;
    }
  }

  /** Respuesta a "¿Es aquí?" para origen o destino. */
  private async onPlaceConfirm(s: BotSession, c: IncomingContent, which: 'origin' | 'destination') {
    if (c.kind === 'reply' && c.id === 'place_yes' && s.pending) {
      const place: Place = { location: s.pending.location, text: s.pending.formattedAddress };
      delete s.pending;
      if (which === 'origin') {
        s.origin = place;
        s.step = 'references';
        await this.save(s);
        return this.send(this.msg.askReferences());
      }
      s.destination = place;
      return this.afterDestination(s);
    }
    if (c.kind === 'reply' && c.id === 'place_no') {
      delete s.pending;
      s.step = which;
      await this.save(s);
      return which === 'origin' ? this.send(this.msg.askOriginAgain()) : this.askDestination(s);
    }
    // Escribió otra dirección o compartió ubicación: se toma como nuevo intento
    delete s.pending;
    return which === 'origin' ? this.onOrigin(s, c) : this.onDestination(s, c);
  }

  // ── Referencias ───────────────────────────────────────────────────────

  private async onReferences(s: BotSession, c: IncomingContent) {
    if (c.kind !== 'text' || !s.origin) return this.send(this.msg.askReferences());
    const refs = c.text.trim();
    if (!NO_REFERENCES.has(normalize(refs))) s.origin.references = refs.slice(0, 300);
    return this.askDestination(s);
  }

  // ── Destino ───────────────────────────────────────────────────────────

  private async askDestination(s: BotSession) {
    s.step = 'destination';
    await this.save(s);
    const settings = await getSettings();
    return this.send(this.msg.askDestination(!settings.requireDestination));
  }

  private async onDestination(s: BotSession, c: IncomingContent) {
    if (c.kind === 'location') {
      s.destination = { location: { lat: c.lat, lng: c.lng }, text: placeText(c) };
      return this.afterDestination(s);
    }
    if (c.kind === 'text') {
      const settings = await getSettings();
      if (!settings.requireDestination && NO_DESTINATION.has(normalize(c.text))) {
        s.noDestination = true;
        delete s.destination;
        return this.afterDestination(s);
      }
      return this.geocodeAndConfirm(s, c.text, 'destination_confirm');
    }
    return this.askDestination(s);
  }

  /** Con origen y destino: ruta real → tarifa estimada → forma de pago. */
  private async afterDestination(s: BotSession) {
    delete s.route;
    delete s.fare;
    if (s.destination && s.origin && this.deps.routing) {
      try {
        const leg = await this.deps.routing.route(s.origin.location, s.destination.location);
        if (leg) {
          const settings = await getSettings();
          s.route = leg;
          s.fare = estimateFare({
            ...leg,
            at: this.now(),
            timeZone: settings.timezone,
            // Subdocumento con defaults en el esquema: siempre existe
            fare: settings.fare!,
          }).amount;
        }
      } catch (err) {
        this.deps.log?.error({ err }, 'cálculo de ruta falló');
      }
    }
    // Con un solo método de pago activo no se pregunta: se usa ese.
    const methods = await activePaymentMethods();
    if (methods.length <= 1) {
      s.paymentMethod = methods[0]?.key;
      s.step = 'confirm';
      await this.save(s);
      return this.send(await this.summary(s));
    }
    s.step = 'payment';
    await this.save(s);
    return this.send(this.msg.askPayment(s.fare, Boolean(s.noDestination), methods));
  }

  // ── Pago y confirmación ───────────────────────────────────────────────

  private async onPayment(s: BotSession, c: IncomingContent) {
    const methods = await activePaymentMethods();
    const key =
      c.kind === 'reply' && c.id.startsWith(PAY_PREFIX) ? c.id.slice(PAY_PREFIX.length) : '';
    // Un método desactivado mientras el cliente elegía también se rechaza
    if (!methods.some((m) => m.key === key)) {
      await this.send(this.msg.useButtons());
      return this.send(this.msg.askPayment(s.fare, Boolean(s.noDestination), methods));
    }
    s.paymentMethod = key;
    s.step = 'confirm';
    await this.save(s);
    return this.send(await this.summary(s));
  }

  private async summary(s: BotSession) {
    const all = paymentMethodsOf(await getSettings());
    return this.msg.summary({
      origin: s.origin?.text ?? 'Ubicación compartida',
      references: s.origin?.references,
      destination: s.destination?.text,
      fare: s.fare,
      noDestination: Boolean(s.noDestination),
      payment: all.find((m) => m.key === s.paymentMethod)?.label ?? s.paymentMethod ?? '',
    });
  }

  private async onConfirm(s: BotSession, c: IncomingContent) {
    if (c.kind === 'reply' && c.id === 'confirm_yes') return this.createRide(s);
    if (c.kind === 'reply' && c.id === 'confirm_change') {
      await this.deps.sessions.delete(this.waId);
      return this.start({ skipLastOrigin: true });
    }
    await this.send(this.msg.useButtons());
    return this.send(await this.summary(s));
  }

  private async createRide(s: BotSession) {
    if (!s.origin) return this.start();
    const at = this.now();
    const origin = {
      text: s.origin.text,
      references: s.origin.references,
      location: toPoint(s.origin.location),
    };

    // Se crea en revisión; en modo automático el Dispatcher lo toma enseguida (abajo)
    const ride = await Ride.create({
      customer: this.customerId,
      channel: 'whatsapp',
      origin,
      destination: s.destination
        ? { text: s.destination.text, location: toPoint(s.destination.location) }
        : undefined,
      distanceM: s.route?.distanceM,
      durationS: s.route?.durationS,
      fareEstimate: s.fare,
      paymentMethod: s.paymentMethod,
      status: 'pending_review',
      statusTimes: { draft: at, pending_review: at },
      events: [{ type: 'created', actor: 'customer', at }],
    });

    await Customer.updateOne({ _id: this.customerId }, { lastOrigin: origin });
    await this.deps.sessions.delete(this.waId);
    // El viaje ya existe: si falla el aviso no se reintenta (duplicaría el pedido).
    await this.deps.sender
      .send(this.waId, this.msg.rideCreated(), { customer: this.customerId, ride: ride._id })
      .catch((err) =>
        this.deps.log?.error({ err, ride: ride.id }, 'no se pudo confirmar el pedido'),
      );
    // Después de avisar al cliente, para no hacerlo esperar. El lugar de referencia va antes
    // del despacho para que el conductor ya lo vea en la oferta.
    if (this.deps.landmarks) await addLandmarks(ride._id, this.deps.landmarks, this.deps.log);
    if ((await getSettings()).dispatchMode === 'auto') {
      await startDispatch(ride.id, 'system').catch((err) =>
        this.deps.log?.error({ err, ride: ride.id }, 'no se pudo iniciar el despacho'),
      );
    }
  }

  // ── Comandos ──────────────────────────────────────────────────────────

  /** Calificación del aviso de viaje terminado: "rate:<rideId>:<1-5>". Solo la primera cuenta. */
  private async rate(replyId: string) {
    const [, rideId, stars] = replyId.split(':');
    const n = Number(stars);
    if (rideId && /^[a-f\d]{24}$/.test(rideId) && Number.isInteger(n) && n >= 1 && n <= 5) {
      await Ride.updateOne(
        { _id: rideId, customer: this.customerId, status: 'completed', rating: { $exists: false } },
        { rating: n },
      );
    }
    return this.send(this.msg.ratingThanks());
  }

  private async cancel() {
    const hadSession = Boolean(await this.deps.sessions.get(this.waId));
    await this.deps.sessions.delete(this.waId);

    const ride = await Ride.findOne({ customer: this.customerId, status: { $in: ACTIVE } });
    if (ride) {
      if (!canTransition(ride.status, 'cancelled')) return this.send(this.msg.cannotCancel());
      const updated = await cancelRide(ride, 'customer');
      if (!updated) return this.send(this.msg.cannotCancel()); // cambió de estado en ese momento
      return this.send(this.msg.cancelled());
    }
    return this.send(hadSession ? this.msg.cancelled() : this.msg.nothingToCancel());
  }

  private async requestHuman() {
    // Fuera del horario de las operadoras el bot no se calla: dice el horario y sigue atendiendo
    const settings = await getSettings();
    const hours = operatorHoursOf(settings);
    if (!isWithinHours(hours, this.now(), settings.timezone)) {
      return this.send(this.msg.humanClosed(describeHours(hours)));
    }
    await Customer.updateOne(
      { _id: this.customerId },
      { needsHuman: true, needsHumanAt: this.now(), $unset: { humanBy: 1 } },
    );
    chatChanged(this.customerId);
    return this.send(this.msg.humanRequested());
  }
}

async function activePaymentMethods() {
  return paymentMethodsOf(await getSettings()).filter((m) => m.active);
}

function placeText(c: Extract<IncomingContent, { kind: 'location' }>) {
  const name = c.name?.trim();
  const address = c.address?.trim();
  // Si el cliente eligió una dirección (no un negocio) en WhatsApp, el nombre ES la dirección
  if (name && address && !address.startsWith(name)) return `${name}, ${address}`;
  return address || name || 'Ubicación compartida';
}
