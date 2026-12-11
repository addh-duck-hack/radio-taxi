import { Types, type PipelineStage } from 'mongoose';
import {
  ReportQuery,
  addDays,
  startOfLocalDay,
  type ReportDay,
  type ReportDriver,
  type ReportPayment,
  type ReportTotals,
  type RideReport,
} from '@radiotaxi/shared';
import { Driver, Ride, getSettings, paymentMethodsOf } from '../models/index.js';
import { cell } from './history.js';

const seconds = (from: string, to: string) => ({
  $divide: [{ $subtract: [`$statusTimes.${to}`, from] }, 1000],
});
const count = (cond: unknown) => ({ $sum: { $cond: [cond, 1, 0] } });
const isStatus = (s: string) => ({ $eq: ['$status', s] });
const round = (n: number | null | undefined, digits = 0) =>
  n === null || n === undefined ? null : Math.round(n * 10 ** digits) / 10 ** digits;

interface Raw {
  totals: (Omit<ReportTotals, 'cancelledBy'> & {
    byCustomer: number;
    byOperator: number;
    bySystem: number;
  })[];
  byDay: (Omit<ReportDay, 'date'> & { _id: string })[];
  byHour: { _id: number; rides: number }[];
  byDriver: {
    _id: Types.ObjectId;
    completed: number;
    revenue: number;
    avgArrivalS: number | null;
    avgRating: number | null;
    rated: number;
  }[];
  offers: {
    _id: Types.ObjectId;
    offers: number;
    accepted: number;
    rejected: number;
    timeout: number;
  }[];
  byPayment: { _id: string | null; completed: number; revenue: number }[];
}

/**
 * KPIs de la operación en un rango de días locales: totales, por día, por hora, por conductor y
 * por forma de pago. Todo sale de una agregación sobre los viajes creados en el rango.
 */
export async function rideReport(raw: unknown): Promise<RideReport> {
  const query = ReportQuery.parse(raw);
  const settings = await getSettings();
  const timezone = settings.timezone;

  const match: Record<string, unknown> = {
    createdAt: {
      $gte: startOfLocalDay(query.from, timezone),
      $lt: startOfLocalDay(addDays(query.to, 1), timezone),
    },
    status: { $ne: 'draft' },
  };
  if (query.channel === 'phone') match.channel = 'phone';
  if (query.channel === 'whatsapp') match.channel = { $ne: 'phone' };

  // $arrayElemAt y $substrCP en vez de $last/$regexMatch: funcionan desde MongoDB 3.4
  const lastCancel = {
    $arrayElemAt: [
      { $filter: { input: '$events', cond: { $eq: ['$$this.type', 'status:cancelled'] } } },
      -1,
    ],
  };
  const pipeline: PipelineStage[] = [
    { $match: match },
    {
      $project: {
        day: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone } },
        hour: { $hour: { date: '$createdAt', timezone } },
        status: 1,
        driver: 1,
        paymentMethod: 1,
        rating: 1,
        phone: { $eq: ['$channel', 'phone'] },
        // Lo cobrado, o lo estimado si el conductor no capturó el monto
        amount: {
          $cond: [isStatus('completed'), { $ifNull: ['$fareFinal', '$fareEstimate', 0] }, 0],
        },
        // Sin la fecha de un estado la resta da null y $avg lo ignora
        assignS: seconds('$createdAt', 'assigned'),
        arrivalS: seconds('$statusTimes.assigned', 'arrived'),
        noDriver: { $gt: ['$statusTimes.no_driver', null] },
        cancelActor: { $cond: [isStatus('cancelled'), { $ifNull: [lastCancel, {}] }, null] },
        offers: { $map: { input: '$offers', in: { d: '$$this.driver', r: '$$this.response' } } },
      },
    },
    {
      $addFields: {
        cancelledBy: {
          $switch: {
            branches: [
              { case: { $eq: ['$cancelActor', null] }, then: null },
              { case: { $eq: ['$cancelActor.actor', 'customer'] }, then: 'customer' },
              {
                case: {
                  $eq: [{ $substrCP: [{ $ifNull: ['$cancelActor.actor', ''] }, 0, 5] }, 'user:'],
                },
                then: 'operator',
              },
            ],
            default: 'system',
          },
        },
      },
    },
    {
      $facet: {
        totals: [
          {
            $group: {
              _id: null,
              rides: { $sum: 1 },
              completed: count(isStatus('completed')),
              cancelled: count(isStatus('cancelled')),
              byCustomer: count({ $eq: ['$cancelledBy', 'customer'] }),
              byOperator: count({ $eq: ['$cancelledBy', 'operator'] }),
              bySystem: count({ $eq: ['$cancelledBy', 'system'] }),
              noDriver: count('$noDriver'),
              revenue: { $sum: '$amount' },
              avgAssignS: { $avg: '$assignS' },
              avgArrivalS: { $avg: '$arrivalS' },
              avgRating: { $avg: '$rating' },
              rated: count({ $gt: ['$rating', null] }),
              phone: count('$phone'),
            },
          },
        ],
        byDay: [
          {
            $group: {
              _id: '$day',
              rides: { $sum: 1 },
              completed: count(isStatus('completed')),
              cancelled: count(isStatus('cancelled')),
              noDriver: count('$noDriver'),
              revenue: { $sum: '$amount' },
            },
          },
        ],
        byHour: [{ $group: { _id: '$hour', rides: { $sum: 1 } } }],
        byDriver: [
          { $match: { driver: { $ne: null } } },
          {
            $group: {
              _id: '$driver',
              completed: count(isStatus('completed')),
              revenue: { $sum: '$amount' },
              avgArrivalS: { $avg: '$arrivalS' },
              avgRating: { $avg: '$rating' },
              rated: count({ $gt: ['$rating', null] }),
            },
          },
        ],
        offers: [
          { $unwind: '$offers' },
          {
            $group: {
              _id: '$offers.d',
              offers: { $sum: 1 },
              accepted: count({ $eq: ['$offers.r', 'accepted'] }),
              rejected: count({ $eq: ['$offers.r', 'rejected'] }),
              timeout: count({ $eq: ['$offers.r', 'timeout'] }),
            },
          },
        ],
        byPayment: [
          { $match: { status: 'completed' } },
          {
            $group: { _id: '$paymentMethod', completed: { $sum: 1 }, revenue: { $sum: '$amount' } },
          },
        ],
      },
    },
  ];
  const [result] = (await Ride.aggregate(pipeline)) as [Raw];

  const t = result.totals[0];
  const totals: ReportTotals = {
    rides: t?.rides ?? 0,
    completed: t?.completed ?? 0,
    cancelled: t?.cancelled ?? 0,
    cancelledBy: {
      customer: t?.byCustomer ?? 0,
      operator: t?.byOperator ?? 0,
      system: t?.bySystem ?? 0,
    },
    noDriver: t?.noDriver ?? 0,
    revenue: round(t?.revenue) ?? 0,
    avgAssignS: round(t?.avgAssignS),
    avgArrivalS: round(t?.avgArrivalS),
    avgRating: round(t?.avgRating, 2),
    rated: t?.rated ?? 0,
    phone: t?.phone ?? 0,
  };

  const days = new Map(result.byDay.map((d) => [d._id, d]));
  const byDay: ReportDay[] = [];
  for (let date = query.from; date <= query.to; date = addDays(date, 1)) {
    const d = days.get(date);
    byDay.push({
      date,
      rides: d?.rides ?? 0,
      completed: d?.completed ?? 0,
      cancelled: d?.cancelled ?? 0,
      noDriver: d?.noDriver ?? 0,
      revenue: round(d?.revenue) ?? 0,
    });
  }

  const byHour = Array.from({ length: 24 }, () => 0);
  for (const h of result.byHour) byHour[h._id] = h.rides;

  // Conductores con viajes o con ofertas en el rango (aunque no hayan aceptado ninguna)
  const ids = [...new Set([...result.byDriver, ...result.offers].map((d) => String(d._id)))];
  const names = new Map(
    (await Driver.find({ _id: { $in: ids } }).select('name')).map((d) => [d.id as string, d.name]),
  );
  const rides = new Map(result.byDriver.map((d) => [String(d._id), d]));
  const offers = new Map(result.offers.map((d) => [String(d._id), d]));
  const byDriver: ReportDriver[] = ids
    .map((id) => {
      const r = rides.get(id);
      const o = offers.get(id);
      return {
        id,
        name: names.get(id) ?? 'Conductor eliminado',
        offers: o?.offers ?? 0,
        accepted: o?.accepted ?? 0,
        rejected: o?.rejected ?? 0,
        timeout: o?.timeout ?? 0,
        completed: r?.completed ?? 0,
        revenue: round(r?.revenue) ?? 0,
        avgArrivalS: round(r?.avgArrivalS),
        avgRating: round(r?.avgRating, 2),
        rated: r?.rated ?? 0,
      };
    })
    .sort(
      (a, b) => b.completed - a.completed || b.offers - a.offers || a.name.localeCompare(b.name),
    );

  const labels = new Map(paymentMethodsOf(settings).map((m) => [m.key, m.label]));
  const byPayment: ReportPayment[] = result.byPayment
    .map((p) => ({
      key: p._id ?? '',
      label: p._id ? (labels.get(p._id) ?? p._id) : 'Sin especificar',
      completed: p.completed,
      revenue: round(p.revenue) ?? 0,
    }))
    .sort((a, b) => b.revenue - a.revenue);

  return { from: query.from, to: query.to, totals, byDay, byHour, byDriver, byPayment };
}

const minutes = (s: number | null) => (s === null ? null : Math.round(s / 6) / 10);
const pct = (n: number, of: number) => (of ? Math.round((n / of) * 1000) / 10 : null);

/** Desempeño por conductor en CSV (para pagos o comisiones). */
export async function driverReportCsv(raw: unknown) {
  const report = await rideReport(raw);
  const header = [
    'Conductor',
    'Ofertas',
    'Aceptadas',
    'Rechazadas',
    'Sin respuesta',
    '% aceptación',
    'Viajes terminados',
    'Cobrado',
    'Min. para llegar',
    'Calificación',
    'Calificaciones',
  ];
  const lines = [header.join(',')];
  for (const d of report.byDriver) {
    lines.push(
      [
        d.name,
        d.offers,
        d.accepted,
        d.rejected,
        d.timeout,
        pct(d.accepted, d.offers),
        d.completed,
        d.revenue,
        minutes(d.avgArrivalS),
        d.avgRating,
        d.rated,
      ]
        .map(cell)
        .join(','),
    );
  }
  return {
    filename: `conductores_${report.from}_a_${report.to}.csv`,
    body: `\uFEFF${lines.join('\r\n')}\r\n`,
  };
}
