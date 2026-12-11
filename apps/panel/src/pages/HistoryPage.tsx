import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  CANCELLED_BY_LABEL,
  RIDE_STATUSES,
  addDays,
  type RideHistoryPage,
  type RideHistoryRow,
  type RideTimelineEntry,
} from '@radiotaxi/shared';
import { api, download } from '../lib/api';
import { RIDE_STATUS_LABEL, km, money, time } from '../lib/format';
import type { Driver } from '../lib/types';
import { ErrorText } from '../components/ErrorText';

/** "2026-12-11" de hoy en la hora del navegador (la misma zona que la central). */
const today = () => new Date().toLocaleDateString('en-CA');

interface Filters {
  from: string;
  to: string;
  status: string;
  driver: string;
  channel: string;
  q: string;
}

const STATUS_OPTIONS = RIDE_STATUSES.filter((s) => s !== 'draft');

/**
 * Historial de viajes (Fase 6): busca por fechas, estado, conductor, canal o cliente; exporta a
 * CSV para Excel y muestra la línea de tiempo de cada viaje (quién hizo qué y cuándo).
 */
export function HistoryPage() {
  const [filters, setFilters] = useState<Filters>(() => ({
    from: addDays(today(), -6),
    to: today(),
    status: '',
    driver: '',
    channel: '',
    q: '',
  }));
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<RideHistoryRow | null>(null);

  // La búsqueda por texto espera a que dejen de escribir
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => ({ ...f, q })), 400);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => setPage(1), [filters]);

  const params = new URLSearchParams(
    Object.entries(filters).filter(([, v]) => v.trim() !== ''),
  ).toString();
  const history = useQuery({
    queryKey: ['history', params, page],
    queryFn: () => api<RideHistoryPage>(`/rides/history?${params}&page=${page}`),
    placeholderData: (prev) => prev,
  });
  const drivers = useQuery({
    queryKey: ['drivers'],
    queryFn: () => api<Driver[]>('/drivers'),
    staleTime: 60_000,
  });
  const csv = useMutation({
    mutationFn: () => download(`/rides/history.csv?${params}`, 'viajes.csv'),
  });

  const set = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));
  const data = history.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className={`history${selected ? ' with-detail' : ''}`}>
      <section>
        <h2>Historial de viajes</h2>
        <div className="card inline history-filters">
          <label>
            Desde
            <input
              type="date"
              value={filters.from}
              max={filters.to}
              onChange={(e) => e.target.value && set({ from: e.target.value })}
            />
          </label>
          <label>
            Hasta
            <input
              type="date"
              value={filters.to}
              min={filters.from}
              onChange={(e) => e.target.value && set({ to: e.target.value })}
            />
          </label>
          <select value={filters.status} onChange={(e) => set({ status: e.target.value })}>
            <option value="">Todos los estados</option>
            {STATUS_OPTIONS.map((s) => (
              <option key={s} value={s}>
                {RIDE_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
          <select value={filters.driver} onChange={(e) => set({ driver: e.target.value })}>
            <option value="">Todos los conductores</option>
            {drivers.data?.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <select value={filters.channel} onChange={(e) => set({ channel: e.target.value })}>
            <option value="">WhatsApp y teléfono</option>
            <option value="whatsapp">WhatsApp</option>
            <option value="phone">Teléfono</option>
          </select>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Cliente, teléfono o dirección"
          />
          <button
            className="secondary"
            onClick={() => csv.mutate()}
            disabled={csv.isPending || !data?.total}
          >
            {csv.isPending ? 'Descargando…' : 'Descargar CSV'}
          </button>
        </div>
        <ErrorText error={history.error ?? csv.error} />

        {data && (
          <p className="small muted">
            {data.total === 0
              ? 'No hay viajes con estos filtros.'
              : `${data.total} viajes${pages > 1 ? ` · página ${data.page} de ${pages}` : ''}`}
          </p>
        )}
        {data && data.items.length > 0 && (
          <table className="history-table">
            <thead>
              <tr>
                <th>Folio</th>
                <th>Fecha</th>
                <th>Cliente</th>
                <th>Origen → destino</th>
                <th>Estado</th>
                <th>Conductor</th>
                <th>Importe</th>
                <th title="Minutos para asignar · minutos para llegar">Tiempos</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((r) => (
                <tr
                  key={r.id}
                  className={`clickable${selected?.id === r.id ? ' selected' : ''}`}
                  onClick={() => setSelected(r)}
                >
                  <td className="mono">{r.folio}</td>
                  <td>
                    {shortDate(r.createdAt)} {time(r.createdAt)}
                  </td>
                  <td>
                    {r.channel === 'phone' && <span title="Pedido por teléfono">📞 </span>}
                    {r.customerName ?? r.customerPhone ?? '—'}
                  </td>
                  <td className="small">
                    {r.origin}
                    {r.destination && <span className="muted"> → {r.destination}</span>}
                  </td>
                  <td>
                    <span className={`badge ride-${r.status}`}>{RIDE_STATUS_LABEL[r.status]}</span>
                    {r.cancelledBy && (
                      <div className="small muted">por {CANCELLED_BY_LABEL[r.cancelledBy]}</div>
                    )}
                  </td>
                  <td>
                    {r.driverName ?? '—'}
                    {r.unitNumber && <span className="muted"> · #{r.unitNumber}</span>}
                  </td>
                  <td>
                    {r.fareFinal !== null
                      ? money(r.fareFinal)
                      : r.fareEstimate !== null && (
                          <span className="muted">~{money(r.fareEstimate)}</span>
                        )}
                    {r.rating && <div className="small">{'⭐'.repeat(r.rating)}</div>}
                  </td>
                  <td className="small">
                    {mins(r.assignS)} · {mins(r.arrivalS)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {pages > 1 && (
          <div className="pager">
            <button className="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              ← Anterior
            </button>
            <span className="small muted">
              {page} / {pages}
            </span>
            <button
              className="secondary"
              disabled={page >= pages}
              onClick={() => setPage(page + 1)}
            >
              Siguiente →
            </button>
          </div>
        )}
      </section>

      {selected && <HistoryDetail ride={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
const mins = (s: number | null) => (s === null ? '—' : `${Math.max(1, Math.round(s / 60))} min`);

const EVENT_LABEL: Record<string, string> = {
  created: 'Pedido creado',
  offer: 'Se le ofreció',
  'offer:rejected': 'Rechazó',
  'offer:timeout': 'No contestó',
  'place:origin': 'Se corrigió la recogida',
  'place:destination': 'Se corrigió el destino',
};

function eventLabel(e: RideTimelineEntry) {
  if (e.type.startsWith('status:')) {
    const status = e.type.slice(7) as keyof typeof RIDE_STATUS_LABEL;
    return `Estado: ${RIDE_STATUS_LABEL[status] ?? status}`;
  }
  return EVENT_LABEL[e.type] ?? e.type;
}

function HistoryDetail({ ride: r, onClose }: { ride: RideHistoryRow; onClose: () => void }) {
  const timeline = useQuery({
    queryKey: ['timeline', r.id],
    queryFn: () => api<RideTimelineEntry[]>(`/rides/${r.id}/timeline`),
  });
  return (
    <aside className="ride-detail">
      <header>
        <span className={`badge ride-${r.status}`}>{RIDE_STATUS_LABEL[r.status]}</span>
        <span className="small muted">
          Folio {r.folio} · {shortDate(r.createdAt)} {time(r.createdAt)}
        </span>
        <button className="link" onClick={onClose} aria-label="Cerrar">
          ✕
        </button>
      </header>
      <h3>
        {r.channel === 'phone' && '📞 '}
        {r.customerName ?? 'Cliente'}
      </h3>
      {r.customerPhone && <div className="small">{r.customerPhone}</div>}
      <div className="label">Recoger</div>
      <div>{r.origin}</div>
      {r.destination && (
        <>
          <div className="label">Destino</div>
          <div>{r.destination}</div>
        </>
      )}
      <div className="facts">
        {r.distanceM !== null && <span>{km(r.distanceM)}</span>}
        {r.fareEstimate !== null && <span>Estimado {money(r.fareEstimate)}</span>}
        {r.fareFinal !== null && <span>Cobrado {money(r.fareFinal)}</span>}
        {r.rating && <span>{'⭐'.repeat(r.rating)}</span>}
      </div>
      {r.driverName && (
        <>
          <div className="label">Conductor</div>
          <div>
            {r.driverName}
            {r.unitNumber && ` · #${r.unitNumber}`}
          </div>
        </>
      )}
      <div className="label">Línea de tiempo</div>
      <ErrorText error={timeline.error} />
      <ol className="timeline">
        {timeline.data?.map((e, i) => (
          <li key={i}>
            <span className="muted small">{time(e.at)}</span> {eventLabel(e)}
            {e.driver && ` a ${e.driver}`}
            {e.actor && <span className="muted small"> · {e.actor}</span>}
          </li>
        ))}
      </ol>
    </aside>
  );
}
