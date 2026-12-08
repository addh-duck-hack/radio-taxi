import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  OPEN_RIDE_STATUSES,
  landmarkLabel,
  shortAddress,
  type RideStatus,
} from '@radiotaxi/shared';
import { api } from '../lib/api';
import type { Driver, Ride, RidePlace } from '../lib/types';
import { ErrorText } from '../components/ErrorText';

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

/**
 * Fase 3: lista mínima para operar a mano (ofrecer el viaje a un conductor y cancelar).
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
        Ofrezca el viaje a un conductor disponible: le suena en su app y tiene unos segundos para
        aceptarlo. Si lo rechaza o no contesta, el viaje queda en <em>Buscando unidad</em> para
        ofrecérselo a otro.
      </p>
      <ErrorText error={offer.error ?? cancel.error ?? rides.error} />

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
              busy={offer.isPending || cancel.isPending}
              onOffer={(driverId) => offer.mutate({ rideId: r.id, driverId })}
              onCancel={() => {
                if (window.confirm('¿Cancelar este viaje? Al cliente todavía no se le avisa.')) {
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
  onCancel,
}: {
  ride: Ride;
  available: Driver[];
  busy: boolean;
  onOffer: (driverId: string) => void;
  onCancel: () => void;
}) {
  const [driverId, setDriverId] = useState('');
  const pending = r.offers.find((o) => !o.response);
  const last = r.offers.at(-1);
  const lastNote =
    !pending && last?.response && OFFERABLE.includes(r.status)
      ? `${last.driver?.name ?? 'Conductor'}: ${OFFER_RESULT[last.response]}`
      : null;

  return (
    <tr>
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
          `${r.driver.name}${r.vehicle ? ` · #${r.vehicle.unitNumber}` : ''}`
        ) : pending ? (
          <span className="muted">Esperando a {pending.driver?.name ?? 'conductor'}…</span>
        ) : OFFERABLE.includes(r.status) ? (
          <div className="offer-picker">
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
              Ofrecer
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
