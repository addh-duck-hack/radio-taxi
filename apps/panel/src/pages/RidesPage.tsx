import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  OPEN_RIDE_STATUSES,
  landmarkLabel,
  type DispatchSettings,
  shortAddress,
  type RideStatus,
} from '@radiotaxi/shared';
import { api } from '../lib/api';
import type { Driver, Ride, RidePlace } from '../lib/types';
import { ErrorText } from '../components/ErrorText';
import { useAuth } from '../lib/auth';

const RIDE_STATUS_LABEL: Record<RideStatus, string> = {
  draft: 'Borrador',
  pending_review: 'Por revisar',
  dispatching: 'Buscando unidad',
  no_driver: 'Sin unidad',
  assigned: 'Asignado',
  driver_arriving: 'En camino',
  arrived: 'Llegó',
  in_progress: 'En viaje',
  completed: 'Terminado',
  cancelled: 'Cancelado',
};

const OFFERABLE: RideStatus[] = ['pending_review', 'dispatching', 'no_driver'];
const CANCELLABLE: RideStatus[] = [...OFFERABLE, 'assigned', 'driver_arriving', 'arrived'];
const OFFER_RESULT = {
  rejected: 'rechazó',
  timeout: 'no contestó',
  accepted: 'aceptó',
  cancelled: 'oferta retirada',
};

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
const money = (n: number) => `$${n.toLocaleString('es-MX')}`;
const minutes = (s: number) => `${Math.max(1, Math.round(s / 60))} min`;

/**
 * Lista de viajes: búsqueda automática de unidad (Fase 4) u oferta manual a un conductor.
 * Se actualiza cada 5 s; la cola en tiempo real con mapa y chat llega en la Fase 5.
 */
export function RidesPage() {
  const qc = useQueryClient();
  const rides = useQuery({
    queryKey: ['rides'],
    queryFn: () => api<Ride[]>('/rides'),
    refetchInterval: 5_000,
  });
  const drivers = useQuery({
    queryKey: ['drivers'],
    queryFn: () => api<Driver[]>('/drivers'),
    refetchInterval: 5_000,
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['rides'] });
    void qc.invalidateQueries({ queryKey: ['drivers'] });
  };

  const offer = useMutation({
    mutationFn: ({ rideId, driverId }: { rideId: string; driverId: string }) =>
      api(`/rides/${rideId}/offer`, { method: 'POST', body: { driverId } }),
    onSuccess: refresh,
  });
  const dispatch = useMutation({
    mutationFn: (rideId: string) => api(`/rides/${rideId}/dispatch`, { method: 'POST' }),
    onSuccess: refresh,
  });
  const cancel = useMutation({
    mutationFn: (rideId: string) => api(`/rides/${rideId}/cancel`, { method: 'POST' }),
    onSuccess: refresh,
  });

  const available = drivers.data?.filter((d) => d.live.status === 'available' && d.vehicle) ?? [];
  const open = rides.data?.filter((r) => OPEN_RIDE_STATUSES.includes(r.status)) ?? [];
  const closed = rides.data?.filter((r) => !OPEN_RIDE_STATUSES.includes(r.status)) ?? [];

  return (
    <section>
      <h2>Viajes</h2>
      <p className="muted">
        <strong>Buscar unidad</strong> ofrece el viaje al conductor más cercano y, si lo rechaza o
        no contesta, pasa solo al siguiente. También puede ofrecérselo a mano a un conductor; en ese
        caso, si no lo acepta, el viaje se queda en <em>Buscando unidad</em> hasta que decida.
      </p>
      <DispatchSettingsCard />
      <ErrorText error={offer.error ?? dispatch.error ?? cancel.error ?? rides.error} />

      <table>
        <thead>
          <tr>
            <th>Hora</th>
            <th>Cliente</th>
            <th>Recoger</th>
            <th>Destino</th>
            <th>Tarifa</th>
            <th>Estado</th>
            <th>Conductor</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {open.map((r) => (
            <RideRow
              key={r.id}
              ride={r}
              available={available}
              busy={offer.isPending || dispatch.isPending || cancel.isPending}
              onOffer={(driverId) => offer.mutate({ rideId: r.id, driverId })}
              onDispatch={() => dispatch.mutate(r.id)}
              onCancel={() => {
                if (
                  window.confirm('¿Cancelar este viaje? Se le avisará al cliente por WhatsApp.')
                ) {
                  cancel.mutate(r.id);
                }
              }}
            />
          ))}
        </tbody>
      </table>
      {rides.data && open.length === 0 && <p className="muted">No hay viajes abiertos.</p>}

      {closed.length > 0 && (
        <>
          <h3 className="section-title">Terminados y cancelados (últimas 12 h)</h3>
          <table>
            <thead>
              <tr>
                <th>Hora</th>
                <th>Cliente</th>
                <th>Recoger</th>
                <th>Destino</th>
                <th>Cobrado</th>
                <th>Estado</th>
                <th>Conductor</th>
                <th>Calificación</th>
              </tr>
            </thead>
            <tbody>
              {closed.map((r) => (
                <tr key={r.id} className="inactive">
                  <td>{time(r.createdAt)}</td>
                  <td>{r.customer?.name ?? '—'}</td>
                  <td>{shortAddress(r.origin.text) || 'Ubicación compartida'}</td>
                  <td>{shortAddress(r.destination?.text) || '—'}</td>
                  <td>{r.fareFinal !== undefined ? money(r.fareFinal) : '—'}</td>
                  <td>{RIDE_STATUS_LABEL[r.status]}</td>
                  <td>{r.driver?.name ?? '—'}</td>
                  <td title={r.rating ? `${r.rating} de 5` : undefined}>
                    {r.rating ? '⭐'.repeat(r.rating) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}

function RideRow({
  ride: r,
  available,
  busy,
  onOffer,
  onDispatch,
  onCancel,
}: {
  ride: Ride;
  available: Driver[];
  busy: boolean;
  onOffer: (driverId: string) => void;
  onDispatch: () => void;
  onCancel: () => void;
}) {
  const [driverId, setDriverId] = useState('');
  const pending = r.offers.find((o) => !o.response);
  const last = r.offers.at(-1);
  const accepted = r.offers.find((o) => o.response === 'accepted');
  // Buscando sola: entre una oferta automática y la siguiente.
  const searching = r.status === 'dispatching' && r.autoDispatch;
  const lastNote =
    !pending && last?.response && OFFERABLE.includes(r.status)
      ? `${last.driver?.name ?? 'Conductor'}: ${OFFER_RESULT[last.response]}`
      : null;

  return (
    <tr className={r.status === 'no_driver' ? 'alert' : undefined}>
      <td>{time(r.createdAt)}</td>
      <td>{r.customer?.name ?? r.customer?.waId ?? '—'}</td>
      <td>
        <Place place={r.origin} />
      </td>
      <td>
        {r.destination ? (
          <Place place={r.destination} />
        ) : (
          <span className="muted">Sin destino</span>
        )}
      </td>
      <td>{r.fareEstimate !== undefined ? `~${money(r.fareEstimate)}` : '—'}</td>
      <td>
        <span className={`badge ride-${r.status}`}>{RIDE_STATUS_LABEL[r.status]}</span>
        {lastNote && <div className="small muted">{lastNote}</div>}
      </td>
      <td>
        {r.driver ? (
          <>
            {r.driver.name}
            {r.vehicle ? ` · #${r.vehicle.unitNumber}` : ''}
            {accepted?.etaS !== undefined && r.status === 'assigned' && (
              <div className="small muted">Llega en ~{minutes(accepted.etaS)}</div>
            )}
          </>
        ) : pending ? (
          <span className="muted">
            Esperando a {pending.driver?.name ?? 'conductor'}
            {pending.etaS !== undefined ? ` (a ${minutes(pending.etaS)})` : ''}…
          </span>
        ) : searching ? (
          <span className="muted">Buscando el siguiente conductor…</span>
        ) : OFFERABLE.includes(r.status) ? (
          <div className="offer-picker">
            <button disabled={busy} onClick={onDispatch}>
              {r.status === 'no_driver' ? 'Buscar de nuevo' : 'Buscar unidad'}
            </button>
            <select value={driverId} onChange={(e) => setDriverId(e.target.value)}>
              <option value="">{available.length ? 'Elegir conductor' : 'Nadie disponible'}</option>
              {available.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                  {d.vehicle ? ` · #${d.vehicle.unitNumber}` : ''}
                </option>
              ))}
            </select>
            <button
              disabled={!driverId || busy}
              onClick={() => {
                onOffer(driverId);
                setDriverId('');
              }}
            >
              Ofrecer a
            </button>
          </div>
        ) : (
          '—'
        )}
      </td>
      <td className="actions">
        {CANCELLABLE.includes(r.status) && (
          <button className="link" disabled={busy} onClick={onCancel}>
            Cancelar
          </button>
        )}
      </td>
    </tr>
  );
}

/** Dirección corta + lugar conocido cercano; la completa queda en el tooltip. */
function Place({ place }: { place: RidePlace }) {
  return (
    <div title={place.text}>
      {shortAddress(place.text) || 'Ubicación compartida'}
      {place.landmark && <div className="small">{landmarkLabel(place.landmark)}</div>}
      {place.references && <div className="small muted">{place.references}</div>}
    </div>
  );
}

/** Solo el admin cambia el modo; la operadora lo ve para saber si debe aprobar los pedidos. */
function DispatchSettingsCard() {
  const qc = useQueryClient();
  const isAdmin = useAuth().user?.role === 'admin';
  const settings = useQuery({
    queryKey: ['settings', 'dispatch'],
    queryFn: () => api<DispatchSettings>('/settings/dispatch'),
  });
  const save = useMutation({
    mutationFn: (body: Partial<DispatchSettings>) =>
      api<DispatchSettings>('/settings/dispatch', { method: 'PUT', body }),
    onSuccess: (data) => qc.setQueryData(['settings', 'dispatch'], data),
  });
  const s = settings.data;
  if (!s) return <ErrorText error={settings.error} />;

  const modeText =
    s.dispatchMode === 'auto'
      ? 'Automático: los pedidos del bot buscan unidad solos.'
      : 'Revisión: los pedidos del bot esperan a que la central pulse «Buscar unidad».';

  if (!isAdmin) {
    return (
      <p className="small muted">
        Despacho {modeText} Cada conductor tiene {s.offerTimeoutS} s para aceptar.
      </p>
    );
  }
  return (
    <div className="card inline dispatch-settings">
      <label>
        Despacho de pedidos del bot
        <select
          value={s.dispatchMode}
          disabled={save.isPending}
          onChange={(e) =>
            save.mutate({ dispatchMode: e.target.value as DispatchSettings['dispatchMode'] })
          }
        >
          <option value="review">Revisión (la central aprueba)</option>
          <option value="auto">Automático</option>
        </select>
      </label>
      <label>
        Segundos para aceptar
        <input
          type="number"
          min={15}
          max={120}
          defaultValue={s.offerTimeoutS}
          key={s.offerTimeoutS}
          disabled={save.isPending}
          onBlur={(e) => {
            const n = Number(e.target.value);
            if (n !== s.offerTimeoutS && Number.isInteger(n) && n >= 15 && n <= 120) {
              save.mutate({ offerTimeoutS: n });
            } else {
              e.target.value = String(s.offerTimeoutS);
            }
          }}
        />
      </label>
      <p className="small muted">{modeText}</p>
      <ErrorText error={save.error} />
    </div>
  );
}
