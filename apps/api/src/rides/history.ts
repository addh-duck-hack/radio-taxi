import {
  CANCELLED_BY_LABEL,
  RIDE_STATUS_LABEL,
  RideHistoryQuery,
  addDays,
  localDate,
  startOfLocalDay,
  type CancelledBy,
  type RideHistoryPage,
  type RideHistoryRow,
  type RideTimelineEntry,
} from '@radiotaxi/shared';
import { Customer, Driver, Ride, User, getSettings, paymentMethodsOf } from '../models/index.js';
import { HttpError } from '../plugins/errors.js';

export const HISTORY_PAGE_SIZE = 50;
/** Tope del CSV: un año de operación de una central chica cabe de sobra. */
export const CSV_MAX_ROWS = 20_000;

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Filtro de Mongo para la búsqueda, con las fechas como días locales de la central. */
async function buildFilter(raw: unknown) {
  const query = RideHistoryQuery.parse(raw);
  const { timezone } = await getSettings();
  const filter: Record<string, unknown> = {
    createdAt: {
      $gte: startOfLocalDay(query.from, timezone),
      $lt: startOfLocalDay(addDays(query.to, 1), timezone),
    },
    status: query.status ?? { $ne: 'draft' },
  };
  if (query.driver) filter.driver = query.driver;
  if (query.channel === 'phone') filter.channel = 'phone';
  // Los viajes anteriores al campo `channel` son de WhatsApp
  if (query.channel === 'whatsapp') filter.channel = { $ne: 'phone' };
  if (query.q) {
    const rx = new RegExp(escapeRegex(query.q), 'i');
    const digits = query.q.replace(/\D/g, '');
    const customers = await Customer.find({
      $or: [{ name: rx }, ...(digits.length >= 4 ? [{ waId: new RegExp(digits) }] : [])],
    })
      .select('_id')
      .limit(500);
    filter.$or = [
      { 'origin.text': rx },
      { 'destination.text': rx },
      { 'contact.name': rx },
      ...(digits.length >= 4 ? [{ 'contact.phone': new RegExp(digits) }] : []),
      ...(customers.length ? [{ customer: { $in: customers.map((c) => c._id) } }] : []),
    ];
  }
  return { query, filter, timezone };
}

function findRides(filter: Record<string, unknown>) {
  return Ride.find(filter)
    .sort({ createdAt: -1 })
    .select('-offers')
    .populate('customer', 'name waId')
    .populate('driver', 'name')
    .populate('vehicle', 'unitNumber');
}
type FoundRide = Awaited<ReturnType<typeof findRides>>[number];

const secondsBetween = (a?: Date | null, b?: Date | null) =>
  a && b ? Math.max(0, Math.round((b.getTime() - a.getTime()) / 1000)) : null;

function cancelledBy(ride: FoundRide): CancelledBy | null {
  if (ride.status !== 'cancelled') return null;
  const ev = [...ride.events].reverse().find((e) => e.type === 'status:cancelled');
  if (ev?.actor === 'customer') return 'customer';
  if (ev?.actor?.startsWith('user:')) return 'operator';
  return 'system';
}

function toRow(ride: FoundRide): RideHistoryRow {
  const customer = ride.customer as unknown as { name?: string; waId?: string } | null;
  const driver = ride.driver as unknown as { name?: string } | null;
  const vehicle = ride.vehicle as unknown as { unitNumber?: string } | null;
  const times = ride.statusTimes as unknown as Map<string, Date>;
  const assigned = times.get('assigned');
  return {
    id: ride.id as string,
    folio: (ride.id as string).slice(-6).toUpperCase(),
    createdAt: ride.createdAt.toISOString(),
    channel: ride.channel === 'phone' ? 'phone' : 'whatsapp',
    customerName: customer?.name ?? ride.contact?.name ?? null,
    customerPhone: customer?.waId ? `+${customer.waId}` : (ride.contact?.phone ?? null),
    origin: ride.origin.text ?? 'Ubicación compartida',
    destination: ride.destination?.text ?? null,
    status: ride.status,
    driverName: driver?.name ?? null,
    unitNumber: vehicle?.unitNumber ?? null,
    distanceM: ride.distanceM ?? null,
    fareEstimate: ride.fareEstimate ?? null,
    fareFinal: ride.fareFinal ?? null,
    paymentMethod: ride.paymentMethod ?? null,
    rating: ride.rating ?? null,
    assignS: secondsBetween(ride.createdAt, assigned),
    arrivalS: secondsBetween(assigned, times.get('arrived')),
    cancelledBy: cancelledBy(ride),
  };
}

export async function rideHistory(raw: unknown): Promise<RideHistoryPage> {
  const { query, filter } = await buildFilter(raw);
  const [total, rides] = await Promise.all([
    Ride.countDocuments(filter),
    findRides(filter)
      .skip((query.page - 1) * HISTORY_PAGE_SIZE)
      .limit(HISTORY_PAGE_SIZE),
  ]);
  return { items: rides.map(toRow), total, page: query.page, pageSize: HISTORY_PAGE_SIZE };
}

/** Celda CSV: entre comillas si hace falta, y sin fórmulas (Excel ejecuta "=…"). */
export function cell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const minutes = (s: number | null) => (s === null ? null : Math.round(s / 6) / 10);

/** CSV para Excel (UTF-8 con BOM, para que respete los acentos). */
export async function rideHistoryCsv(raw: unknown) {
  const { query, filter, timezone } = await buildFilter(raw);
  const total = await Ride.countDocuments(filter);
  if (total > CSV_MAX_ROWS) {
    throw new HttpError(400, `Son ${total} viajes; acorte las fechas (máximo ${CSV_MAX_ROWS})`);
  }
  const rides = await findRides(filter);
  const payments = new Map(paymentMethodsOf(await getSettings()).map((m) => [m.key, m.label]));
  const time = new Intl.DateTimeFormat('es-MX', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });

  const header = [
    'Folio',
    'Fecha',
    'Hora',
    'Canal',
    'Cliente',
    'Teléfono',
    'Origen',
    'Destino',
    'Estado',
    'Canceló',
    'Conductor',
    'Unidad',
    'Km',
    'Tarifa estimada',
    'Cobrado',
    'Pago',
    'Calificación',
    'Min. para asignar',
    'Min. para llegar',
  ];
  const lines = [header.join(',')];
  for (const ride of rides) {
    const r = toRow(ride);
    const at = new Date(r.createdAt);
    lines.push(
      [
        r.folio,
        localDate(at, timezone),
        time.format(at),
        r.channel === 'phone' ? 'Teléfono' : 'WhatsApp',
        r.customerName,
        r.customerPhone,
        r.origin,
        r.destination,
        RIDE_STATUS_LABEL[r.status],
        r.cancelledBy && CANCELLED_BY_LABEL[r.cancelledBy],
        r.driverName,
        r.unitNumber,
        r.distanceM === null ? null : Math.round(r.distanceM / 100) / 10,
        r.fareEstimate,
        r.fareFinal,
        r.paymentMethod && (payments.get(r.paymentMethod) ?? r.paymentMethod),
        r.rating,
        minutes(r.assignS),
        minutes(r.arrivalS),
      ]
        .map(cell)
        .join(','),
    );
  }
  return {
    filename: `viajes_${query.from}_a_${query.to}.csv`,
    body: `\uFEFF${lines.join('\r\n')}\r\n`,
  };
}

/** Línea de tiempo del viaje con los nombres de quién hizo cada cosa. */
export async function rideTimeline(rideId: string): Promise<RideTimelineEntry[]> {
  const ride = await Ride.findById(rideId).select('events');
  if (!ride) throw new HttpError(404, 'Viaje no encontrado');

  const ids = (prefix: string) =>
    ride.events
      .map((e) => e.actor)
      .filter((a): a is string => !!a?.startsWith(prefix))
      .map((a) => a.slice(prefix.length));
  const driverIds = [
    ...ids('driver:'),
    ...ride.events.map((e) => (e.payload as { driver?: unknown } | undefined)?.driver),
  ].filter(Boolean);
  const [users, drivers] = await Promise.all([
    User.find({ _id: { $in: ids('user:') } }).select('name'),
    Driver.find({ _id: { $in: driverIds } }).select('name'),
  ]);
  const userName = new Map(users.map((u) => [u.id as string, u.name]));
  const driverName = new Map(drivers.map((d) => [d.id as string, d.name]));

  const actor = (a?: string | null) => {
    if (!a) return null;
    if (a === 'customer') return 'Cliente';
    if (a === 'system') return 'Sistema';
    if (a.startsWith('user:')) return userName.get(a.slice(5)) ?? 'Operadora';
    if (a.startsWith('driver:')) return driverName.get(a.slice(7)) ?? 'Conductor';
    return a;
  };
  return ride.events.map((e) => {
    const d = (e.payload as { driver?: unknown } | undefined)?.driver;
    return {
      at: e.at.toISOString(),
      type: e.type,
      actor: actor(e.actor),
      driver: d ? (driverName.get(String(d)) ?? 'Conductor') : null,
    };
  });
}
