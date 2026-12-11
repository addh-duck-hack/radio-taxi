import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { addDays, type ReportDay, type RideReport } from '@radiotaxi/shared';
import { api, download } from '../lib/api';
import { money } from '../lib/format';
import { ErrorText } from '../components/ErrorText';

/** "2026-12-11" de hoy en la hora del navegador (la misma zona que la central). */
const today = () => new Date().toLocaleDateString('en-CA');
const monthStart = (date: string) => `${date.slice(0, 8)}01`;

const PRESETS: { label: string; range: () => [string, string] }[] = [
  { label: 'Hoy', range: () => [today(), today()] },
  { label: 'Ayer', range: () => [addDays(today(), -1), addDays(today(), -1)] },
  { label: '7 días', range: () => [addDays(today(), -6), today()] },
  { label: '30 días', range: () => [addDays(today(), -29), today()] },
  { label: 'Este mes', range: () => [monthStart(today()), today()] },
  {
    label: 'Mes pasado',
    range: () => {
      const end = addDays(monthStart(today()), -1);
      return [monthStart(end), end];
    },
  },
];

const pct = (n: number, of: number) =>
  of ? `${((n / of) * 100).toLocaleString('es-MX', { maximumFractionDigits: 1 })}%` : '—';
const duration = (s: number | null) =>
  s === null
    ? '—'
    : s < 60
      ? `${Math.round(s)} s`
      : `${(s / 60).toLocaleString('es-MX', { maximumFractionDigits: 1 })} min`;
const dayLabel = (date: string, opts: Intl.DateTimeFormatOptions) =>
  new Date(`${date}T12:00:00`).toLocaleDateString('es-MX', opts);

/**
 * Reportes (Fase 6, parte 2): KPIs de la operación en un rango de días, pedidos por día y por
 * hora, desempeño de cada conductor y lo cobrado por forma de pago. Solo el admin.
 */
export function ReportsPage() {
  const [range, setRange] = useState<[string, string]>(() => PRESETS[2]!.range());
  const [channel, setChannel] = useState('');
  const [from, to] = range;

  const params = new URLSearchParams({ from, to, ...(channel ? { channel } : {}) }).toString();
  const report = useQuery({
    queryKey: ['report', params],
    queryFn: () => api<RideReport>(`/reports/rides?${params}`),
    placeholderData: (prev) => prev,
  });
  const csv = useMutation({
    mutationFn: () => download(`/reports/drivers.csv?${params}`, 'conductores.csv'),
  });
  const data = report.data;

  return (
    <div className="reports">
      <h2>Reportes</h2>
      <div className="card inline history-filters">
        {PRESETS.map((p) => {
          const [f, t] = p.range();
          return (
            <button
              key={p.label}
              className={f === from && t === to ? undefined : 'secondary'}
              onClick={() => setRange([f, t])}
            >
              {p.label}
            </button>
          );
        })}
        <label>
          Desde
          <input
            type="date"
            value={from}
            max={to}
            onChange={(e) => e.target.value && setRange([e.target.value, to])}
          />
        </label>
        <label>
          Hasta
          <input
            type="date"
            value={to}
            min={from}
            onChange={(e) => e.target.value && setRange([from, e.target.value])}
          />
        </label>
        <select value={channel} onChange={(e) => setChannel(e.target.value)}>
          <option value="">WhatsApp y teléfono</option>
          <option value="whatsapp">WhatsApp</option>
          <option value="phone">Teléfono</option>
        </select>
      </div>
      <ErrorText error={report.error ?? csv.error} />

      {data && (
        <div className={report.isFetching ? 'loading-fade' : undefined}>
          <Kpis report={data} />

          {data.totals.rides === 0 ? (
            <p className="muted">No hay pedidos en estas fechas.</p>
          ) : (
            <>
              <div className="report-charts">
                <DayChart days={data.byDay} />
                <HourChart hours={data.byHour} />
              </div>

              <section className="card">
                <div className="report-section-head">
                  <h3>Conductores</h3>
                  <button
                    className="secondary"
                    onClick={() => csv.mutate()}
                    disabled={csv.isPending || data.byDriver.length === 0}
                  >
                    {csv.isPending ? 'Descargando…' : 'Descargar CSV'}
                  </button>
                </div>
                <DriverTable report={data} />
              </section>

              {data.byPayment.length > 0 && (
                <section className="card">
                  <h3>Cobrado por forma de pago</h3>
                  <table>
                    <thead>
                      <tr>
                        <th>Forma de pago</th>
                        <th className="num">Viajes</th>
                        <th className="num">Cobrado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byPayment.map((p) => (
                        <tr key={p.key}>
                          <td>{p.label}</td>
                          <td className="num">{p.completed}</td>
                          <td className="num">{money(p.revenue)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Kpis({ report: { totals: t } }: { report: RideReport }) {
  const tiles: { label: string; value: string; note: string }[] = [
    {
      label: 'Pedidos',
      value: t.rides.toLocaleString('es-MX'),
      note: t.phone ? `${t.phone} por teléfono` : 'todos por WhatsApp',
    },
    {
      label: 'Terminados',
      value: t.completed.toLocaleString('es-MX'),
      note: `${pct(t.completed, t.rides)} de los pedidos`,
    },
    {
      label: 'Cobrado',
      value: money(t.revenue),
      note: t.completed ? `${money(Math.round(t.revenue / t.completed))} por viaje` : '—',
    },
    {
      label: 'Tiempo para asignar',
      value: duration(t.avgAssignS),
      note: 'del pedido a que un conductor acepta',
    },
    {
      label: 'Tiempo para llegar',
      value: duration(t.avgArrivalS),
      note: 'de que acepta a que llega por el cliente',
    },
    {
      label: 'Cancelados',
      value: pct(t.cancelled, t.rides),
      note: t.cancelled
        ? `cliente ${t.cancelledBy.customer} · operadora ${t.cancelledBy.operator} · sistema ${t.cancelledBy.system}`
        : 'ninguno',
    },
    {
      label: 'Sin unidad',
      value: pct(t.noDriver, t.rides),
      note: `${t.noDriver} pedidos se quedaron sin conductor al menos una vez`,
    },
    {
      label: 'Calificación',
      value: t.avgRating === null ? '—' : `${t.avgRating.toLocaleString('es-MX')} ⭐`,
      note: `${t.rated} calificaciones`,
    },
  ];
  return (
    <div className="kpis">
      {tiles.map((k) => (
        <div key={k.label} className="kpi card">
          <span className="small muted">{k.label}</span>
          <strong>{k.value}</strong>
          <span className="small muted">{k.note}</span>
        </div>
      ))}
    </div>
  );
}

/** Barras verticales de una sola serie; cada barra trae su detalle al pasar el mouse. */
function Bars({
  items,
  label,
}: {
  items: { key: string; value: number; tip: string; tick?: string }[];
  label: string;
}) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="bars" role="img" aria-label={label}>
      <span className="bars-max small muted">{max.toLocaleString('es-MX')}</span>
      <div className="bars-plot">
        {items.map((i) => (
          <div key={i.key} className="bar" data-tip={i.tip}>
            <span style={{ height: `${(i.value / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <div className="bars-ticks small muted">
        {items.map((i) => (
          <span key={i.key}>{i.tick ?? ''}</span>
        ))}
      </div>
    </div>
  );
}

function DayChart({ days }: { days: ReportDay[] }) {
  const [metric, setMetric] = useState<'rides' | 'revenue'>('rides');
  // Con muchos días se rotula uno de cada N para que no se encimen
  const every = Math.ceil(days.length / 10);
  return (
    <section className="card">
      <div className="report-section-head">
        <h3>Por día</h3>
        <select value={metric} onChange={(e) => setMetric(e.target.value as typeof metric)}>
          <option value="rides">Pedidos</option>
          <option value="revenue">Cobrado</option>
        </select>
      </div>
      <Bars
        label={metric === 'rides' ? 'Pedidos por día' : 'Cobrado por día'}
        items={days.map((d, i) => ({
          key: d.date,
          value: d[metric],
          tick: i % every === 0 ? dayLabel(d.date, { day: 'numeric', month: 'short' }) : undefined,
          tip:
            `${dayLabel(d.date, { weekday: 'short', day: 'numeric', month: 'short' })}: ` +
            `${d.rides} pedidos · ${d.completed} terminados · ${d.cancelled} cancelados` +
            `${d.noDriver ? ` · ${d.noDriver} sin unidad` : ''} · ${money(d.revenue)}`,
        }))}
      />
    </section>
  );
}

function HourChart({ hours }: { hours: number[] }) {
  return (
    <section className="card">
      <div className="report-section-head">
        <h3>Pedidos por hora del día</h3>
      </div>
      <Bars
        label="Pedidos por hora del día"
        items={hours.map((n, h) => ({
          key: String(h),
          value: n,
          tick: h % 3 === 0 ? `${h}h` : undefined,
          tip: `${h}:00 a ${h}:59 · ${n} pedidos`,
        }))}
      />
    </section>
  );
}

function DriverTable({ report }: { report: RideReport }) {
  if (report.byDriver.length === 0) {
    return <p className="small muted">Ningún conductor recibió ofertas en estas fechas.</p>;
  }
  return (
    <table>
      <thead>
        <tr>
          <th>Conductor</th>
          <th className="num" title="Ofertas que recibió">
            Ofertas
          </th>
          <th className="num" title="Aceptadas · rechazadas · sin respuesta">
            Aceptó
          </th>
          <th className="num">Terminados</th>
          <th className="num">Cobrado</th>
          <th className="num" title="Promedio de que acepta a que llega por el cliente">
            Llegada
          </th>
          <th className="num">Calificación</th>
        </tr>
      </thead>
      <tbody>
        {report.byDriver.map((d) => (
          <tr key={d.id}>
            <td>{d.name}</td>
            <td className="num">{d.offers}</td>
            <td className="num">
              {pct(d.accepted, d.offers)}
              {d.offers > 0 && (
                <div className="small muted">
                  {d.rejected} rechazó · {d.timeout} sin resp.
                </div>
              )}
            </td>
            <td className="num">{d.completed}</td>
            <td className="num">{money(d.revenue)}</td>
            <td className="num">{duration(d.avgArrivalS)}</td>
            <td className="num">
              {d.avgRating === null ? '—' : `${d.avgRating.toLocaleString('es-MX')} ⭐`}
              {d.rated > 0 && <div className="small muted">{d.rated} calif.</div>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
