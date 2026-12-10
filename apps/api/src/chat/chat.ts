import { Types } from 'mongoose';
import {
  CHAT_RECENT_MS,
  OPEN_RIDE_STATUSES,
  WA_WINDOW_MS,
  type ChatAuthor,
  type ChatCustomerView,
  type ChatMessageView,
  type ChatSummary,
  type ChatThread,
  type RideStatus,
} from '@radiotaxi/shared';
import { Customer, Ride, User, WaMessage } from '../models/index.js';
import { HttpError } from '../plugins/errors.js';
import { botMessages } from '../bot/messages.js';
import { getBotTexts } from '../bot/texts.js';
import { customerSender } from '../notify/customer.js';
import { chatChanged } from '../whatsapp/client.js';
import { nationalNumber } from '../whatsapp/phone.js';

/**
 * Chat de WhatsApp en el panel (ver la nota "Chat y Atención Humana"). Los mensajes ya se guardan
 * en WaMessage (entrantes en el bot, salientes en el cliente de WhatsApp); aquí se leen como
 * conversación y la operadora contesta, atiende o devuelve el chat al bot.
 */

const MAX_MESSAGES = 200;
const MAX_CHATS = 100;

type Loose = Record<string, unknown> | undefined;
const obj = (v: unknown): Loose =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : undefined;
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

interface StoredMessage {
  _id: Types.ObjectId;
  direction: 'in' | 'out';
  type: string;
  payload?: unknown;
  deliveryStatus?: string | null;
  operator?: Types.ObjectId | null;
  createdAt: Date;
}

/** Lo que dice un mensaje, a partir del payload de Meta (entrante) o del que se mandó (saliente). */
export function describeMessage(m: Pick<StoredMessage, 'direction' | 'type' | 'payload'>): {
  text: string;
  options?: string[];
  location?: { lat: number; lng: number };
} {
  const p = obj(m.payload) ?? {};

  if (m.direction === 'in') {
    const text = str(obj(p.text)?.body);
    if (text !== undefined) return { text };
    const loc = obj(p.location);
    if (loc && typeof loc.latitude === 'number' && typeof loc.longitude === 'number') {
      const label = [str(loc.name), str(loc.address)].filter(Boolean).join(', ');
      return {
        text: `📍 ${label || 'Ubicación compartida'}`,
        location: { lat: loc.latitude, lng: loc.longitude },
      };
    }
    const inter = obj(p.interactive);
    const reply = obj(inter?.button_reply) ?? obj(inter?.list_reply);
    if (reply) return { text: `▸ ${str(reply.title) ?? ''}` };
    const button = obj(p.button);
    if (button) return { text: `▸ ${str(button.text) ?? ''}` };
    return { text: `[${str(p.type) ?? m.type} — no se puede mostrar]` };
  }

  // Saliente: payload de la Cloud API (toGraphPayload)
  const text = str(obj(p.text)?.body);
  if (text !== undefined) return { text };
  const inter = obj(p.interactive);
  if (inter) {
    const body = str(obj(inter.body)?.text) ?? '';
    const action = obj(inter.action);
    const buttons = Array.isArray(action?.buttons)
      ? action.buttons.map((b) => str(obj(obj(b)?.reply)?.title) ?? '')
      : undefined;
    const rows = Array.isArray(action?.sections)
      ? action.sections.flatMap((sec) => {
          const r = obj(sec)?.rows;
          return Array.isArray(r) ? r.map((row) => str(obj(row)?.title) ?? '') : [];
        })
      : undefined;
    if (str(inter.type) === 'location_request_message') {
      return { text: body, options: ['📍 Enviar ubicación'] };
    }
    return { text: body, options: buttons ?? rows };
  }
  const loc = obj(p.location);
  if (loc && typeof loc.latitude === 'number' && typeof loc.longitude === 'number') {
    const label = [str(loc.name), str(loc.address)].filter(Boolean).join(', ');
    return {
      text: `📍 ${label || 'Ubicación'}`,
      location: { lat: loc.latitude, lng: loc.longitude },
    };
  }
  const template = obj(p.template);
  if (template) return { text: `[Plantilla: ${str(template.name) ?? ''}]` };
  return { text: `[${m.type}]` };
}

const authorOf = (m: Pick<StoredMessage, 'direction' | 'operator'>): ChatAuthor =>
  m.direction === 'in' ? 'customer' : m.operator ? 'operator' : 'bot';

function customerView(
  c: {
    _id: Types.ObjectId;
    waId: string;
    name?: string | null;
    phone?: string | null;
    needsHuman?: boolean | null;
    needsHumanAt?: Date | null;
    humanBy?: Types.ObjectId | null;
  },
  names: Map<string, string>,
): ChatCustomerView {
  const by = c.humanBy ? String(c.humanBy) : undefined;
  return {
    id: String(c._id),
    waId: c.waId,
    name: c.name ?? undefined,
    phone: c.phone ?? nationalNumber(c.waId),
    needsHuman: Boolean(c.needsHuman),
    needsHumanAt: c.needsHumanAt?.toISOString(),
    humanBy: by ? { id: by, name: names.get(by) ?? 'Operadora' } : undefined,
  };
}

async function userNames(ids: (Types.ObjectId | null | undefined)[]) {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  if (!unique.length) return new Map<string, string>();
  const users = await User.find({ _id: { $in: unique } }).select('name');
  return new Map(users.map((u) => [String(u._id), u.name]));
}

/** Los que piden operadora primero (el más antiguo arriba), luego los de las últimas 48 h. */
export async function listChats(now = new Date()): Promise<ChatSummary[]> {
  const since = new Date(now.getTime() - CHAT_RECENT_MS);
  const recent = await WaMessage.aggregate<{ _id: Types.ObjectId; last: StoredMessage }>([
    { $match: { customer: { $exists: true }, createdAt: { $gte: since } } },
    { $sort: { createdAt: -1 } },
    { $group: { _id: '$customer', last: { $first: '$$ROOT' } } },
    { $sort: { 'last.createdAt': -1 } },
    { $limit: MAX_CHATS },
  ]);
  const lastBy = new Map(recent.map((r) => [String(r._id), r.last]));

  const customers = await Customer.find({
    $or: [{ needsHuman: true }, { _id: { $in: recent.map((r) => r._id) } }],
  });
  const names = await userNames(customers.map((c) => c.humanBy));

  // Los que piden operadora y no escribieron en 48 h también necesitan su último mensaje
  const missing = customers.filter((c) => !lastBy.has(String(c._id))).map((c) => c._id);
  for (const id of missing) {
    const last = await WaMessage.findOne({ customer: id }).sort({ createdAt: -1 }).lean();
    if (last) lastBy.set(String(id), last as unknown as StoredMessage);
  }

  const summaries = customers.map((c): ChatSummary => {
    const last = lastBy.get(String(c._id));
    return {
      customer: customerView(c, names),
      lastAt: last?.createdAt.toISOString(),
      lastText: last ? describeMessage(last).text : undefined,
      lastAuthor: last ? authorOf(last) : undefined,
    };
  });
  return summaries.sort((a, b) => {
    if (a.customer.needsHuman !== b.customer.needsHuman) return a.customer.needsHuman ? -1 : 1;
    if (a.customer.needsHuman) {
      return (a.customer.needsHumanAt ?? '').localeCompare(b.customer.needsHumanAt ?? '');
    }
    return (b.lastAt ?? '').localeCompare(a.lastAt ?? '');
  });
}

async function findCustomer(customerId: string) {
  if (!Types.ObjectId.isValid(customerId)) throw new HttpError(404, 'Chat no encontrado');
  const customer = await Customer.findById(customerId);
  if (!customer) throw new HttpError(404, 'Chat no encontrado');
  return customer;
}

async function lastInbound(customer: Types.ObjectId) {
  const m = await WaMessage.findOne({ customer, direction: 'in' })
    .sort({ createdAt: -1 })
    .select('createdAt');
  return m?.createdAt;
}

const windowOpen = (lastIn: Date | undefined, now: Date) =>
  Boolean(lastIn && now.getTime() - lastIn.getTime() < WA_WINDOW_MS);

export async function getThread(customerId: string, now = new Date()): Promise<ChatThread> {
  const customer = await findCustomer(customerId);
  const stored = (await WaMessage.find({ customer: customer._id })
    .sort({ createdAt: -1 })
    .limit(MAX_MESSAGES)
    .lean()) as unknown as StoredMessage[];
  stored.reverse();

  const names = await userNames([customer.humanBy, ...stored.map((m) => m.operator)]);
  const ride = await Ride.findOne({
    customer: customer._id,
    status: { $in: OPEN_RIDE_STATUSES },
  })
    .sort({ createdAt: -1 })
    .select('status');
  const lastIn = await lastInbound(customer._id);

  return {
    customer: customerView(customer, names),
    lastInboundAt: lastIn?.toISOString(),
    windowOpen: windowOpen(lastIn, now),
    activeRide: ride ? { id: ride.id as string, status: ride.status as RideStatus } : undefined,
    messages: stored.map((m): ChatMessageView => {
      const author = authorOf(m);
      return {
        id: String(m._id),
        direction: m.direction,
        author,
        operatorName: author === 'operator' ? names.get(String(m.operator)) : undefined,
        ...describeMessage(m),
        at: m.createdAt.toISOString(),
        deliveryStatus: m.deliveryStatus ?? undefined,
      };
    }),
  };
}

/** La operadora toma el chat: el bot deja de contestar hasta que lo devuelva. */
export async function takeChat(customerId: string, userId: string, now = new Date()) {
  const customer = await findCustomer(customerId);
  await Customer.updateOne(
    { _id: customer._id },
    {
      needsHuman: true,
      needsHumanAt: customer.needsHuman ? customer.needsHumanAt : now,
      humanBy: userId,
    },
  );
  chatChanged(customer._id);
}

/** Texto libre de la operadora. Al escribir, el chat queda a su cargo (el bot se calla). */
export async function sendOperatorMessage(
  customerId: string,
  userId: string,
  text: string,
  now = new Date(),
) {
  const customer = await findCustomer(customerId);
  if (!windowOpen(await lastInbound(customer._id), now)) {
    throw new HttpError(
      409,
      'Pasaron más de 24 h desde el último mensaje del cliente: WhatsApp no deja escribirle hasta que vuelva a escribir',
    );
  }
  const sender = customerSender();
  if (!sender) throw new HttpError(503, 'WhatsApp no está configurado en el servidor');

  if (!customer.needsHuman || String(customer.humanBy) !== userId) {
    await takeChat(customerId, userId, now);
  }
  await sender.send(
    customer.waId,
    { type: 'text', body: text },
    { customer: customer._id, operator: new Types.ObjectId(userId) },
  );
}

/** Termina la atención: el bot vuelve a contestar (y, si se pide, se lo dice al cliente). */
export async function releaseChat(customerId: string, notify: boolean, now = new Date()) {
  const customer = await findCustomer(customerId);
  await Customer.updateOne(
    { _id: customer._id },
    { needsHuman: false, $unset: { needsHumanAt: 1, humanBy: 1 } },
  );
  chatChanged(customer._id);

  const sender = customerSender();
  if (notify && sender && windowOpen(await lastInbound(customer._id), now)) {
    const msg = botMessages(await getBotTexts()).humanReleased();
    await sender.send(customer.waId, msg, { customer: customer._id });
  }
}
