import { useQuery } from '@tanstack/react-query';
import { Suspense, lazy, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { landmarkLabel, shortAddress, type RideStatus } from '@radiotaxi/shared';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { RIDE_STATUS_LABEL, minutes, money, time, useNow } from '../lib/format';
import type { Driver, Ride } from '../lib/types';
import { ErrorText } from '../components/ErrorText';
import { DispatchSettings } from '../components/DispatchSettings';
import type { PlaceEdit } from '../components/LiveMap';
import { RideDetail } from '../components/RideDetail';
import { PhoneOrderForm } from '../components/PhoneOrderForm';

// MapLibre pesa ~1 MB: se carga aparte para que la cola aparezca de inmediato
const LiveMap = lazy(() => import('../components/LiveMap').then((m) => ({ default: m.LiveMap })));

/** Columnas de la cola, en el orden en que la operadora las atiende. */
const COLUMNS: { title: string; statuses: RideStatus[]; alert?: boolean }[] = [
  { title: 'Sin unidad', statuses: ['no_driver'], alert: true },
  { title: 'Por revisar', statuses: ['pending_review'] },
  { title: 'Buscando unidad', statuses: ['dispatching'] },
  { title: 'En curso', statuses: ['assigned', 'driver_arriving', 'arrived', 'in_progress'] },
];
const CLOSED: RideStatus[] = ['completed', 'cancelled'];

/**
 * Centro de operación (Fase 5): cola de pedidos en tiempo real, mapa en vivo de unidades y
 * pedidos, y el detalle del viaje elegido con sus acciones. Los datos llegan por Socket.IO;
 * la consulta cada 30 s es solo un respaldo.
 */
export function RidesPage({ connected }: { connected: boolean }) {
  const { can } = useAuth();
  const rides = useQuery({
    queryKey: ['rides'],
    queryFn: () => api<Ride[]>('/rides'),
    refetchInterval: 30_000,
  });
  const drivers = useQuery({
    queryKey: ['drivers'],
    queryFn: () => api<Driver[]>('/drivers'),
    refetchInterval: 30_000,
  });
  // ?ride=<id> abre ese viaje (ej. desde el chat del cliente)
  const [params, setParams] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string | null>(params.get('ride'));
  useEffect(() => {
    const fromUrl = params.get('ride');
    if (fromUrl) {
      setSelectedId(fromUrl);
      setParams({}, { replace: true });
    }
  }, [params, setParams]);
  const [edit, setEdit] = useState<PlaceEdit | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  /** Capturando un pedido por teléfono (ocupa la columna del detalle). */
  const [creating, setCreating] = useState(false);

  const all = rides.data ?? [];
  const open = all.filter((r) => !CLOSED.includes(r.status));
  const closed = all.filter((r) => CLOSED.includes(r.status));
  const selected = all.find((r) => r.id === selectedId) ?? null;
  const select = (id: string | null) => {
    setEdit(null);
    setCreating(false);
    setSelectedId(id);
  };
  const startPhoneOrder = () => {
    setEdit(null);
    setSelectedId(null);
    setCreating(true);
  };

  // Esc cierra la corrección de dirección y, si no hay, el detalle
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (edit) setEdit(null);
      else if (creating) setCreating(false);
      else setSelectedId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [edit, creating]);

  const liveDrivers = (drivers.data ?? []).filter((d) => d.active && d.live.status !== 'offline');
  const free = liveDrivers.filter((d) => d.live.status === 'available').length;

  return (
    <div className={`ops${selected || creating ? ' with-detail' : ''}`}>
      <div className="queue">
        <div className="queue-head">
          <h2>Viajes</h2>
          <span className={`live-dot${connected ? ' on' : ''}`}>
            {connected ? 'En vivo' : 'Reconectando…'}
          </span>
          <span className="spacer" />
          <button className="link small" onClick={() => setShowSettings((v) => !v)}>
            ⚙ Despacho
          </button>
        </div>
        {can('phoneOrders') && (
          <button className="block phone-button" onClick={startPhoneOrder} disabled={creating}>
            📞 Pedido por teléfono
          </button>
        )}
        {showSettings && <DispatchSettings />}
        <p className="small muted">
          {liveDrivers.length} unidades conectadas · {free} libres
        </p>
        <ErrorText error={rides.error ?? drivers.error} />

        {COLUMNS.map((col) => {
          const list = open.filter((r) => col.statuses.includes(r.status));
          if (col.alert && !list.length) return null;
          return (
            <section key={col.title} className={`queue-col${col.alert ? ' alert' : ''}`}>
              <h3>
                {col.title} <span className="count">{list.length}</span>
              </h3>
              {list.map((r) => (
                <RideCard
                  key={r.id}
                  ride={r}
                  selected={r.id === selectedId}
                  onClick={() => select(r.id)}
                />
              ))}
            </section>
          );
        })}

        {closed.length > 0 && (
          <section className="queue-col">
            <h3>
              <button className="link" onClick={() => setShowClosed((v) => !v)}>
                {showClosed ? '▾' : '▸'} Terminados y cancelados (12 h)
              </button>{' '}
              <span className="count">{closed.length}</span>
            </h3>
            {showClosed &&
              closed.map((r) => (
                <RideCard
                  key={r.id}
                  ride={r}
                  selected={r.id === selectedId}
                  onClick={() => select(r.id)}
                />
              ))}
          </section>
        )}
      </div>

      <Suspense fallback={<div className="live-map center muted">Cargando mapa…</div>}>
        <LiveMap
          drivers={drivers.data ?? []}
          rides={selected && CLOSED.includes(selected.status) ? [...open, selected] : open}
          selectedId={selectedId}
          onSelect={select}
          edit={edit}
          onEditMove={(p) => setEdit((e) => (e ? { ...e, ...p } : e))}
        />
      </Suspense>

      {creating ? (
        <PhoneOrderForm
          edit={edit}
          onEdit={setEdit}
          onClose={() => {
            setEdit(null);
            setCreating(false);
          }}
          onCreated={(id) => {
            void rides.refetch();
            select(id);
          }}
        />
      ) : (
        selected && (
          <RideDetail ride={selected} onClose={() => select(null)} edit={edit} onEdit={setEdit} />
        )
      )}
    </div>
  );
}

function RideCard({
  ride: r,
  selected,
  onClick,
}: {
  ride: Ride;
  selected: boolean;
  onClick: () => void;
}) {
  const now = useNow(30_000);
  const pending = r.offers.find((o) => !o.response);
  const isOpen = !CLOSED.includes(r.status);
  const waitMin = Math.floor((now - Date.parse(r.createdAt)) / 60_000);
  let note: string | null = null;
  if (r.driver) {
    note = `${r.driver.name}${r.vehicle ? ` · #${r.vehicle.unitNumber}` : ''}`;
  } else if (pending) {
    const eta = pending.etaS !== undefined ? ` (${minutes(pending.etaS)})` : '';
    note = `Ofrecido a ${pending.driver?.name ?? 'conductor'}${eta}`;
  } else if (r.status === 'dispatching' && r.autoDispatch) {
    note = 'Buscando el siguiente…';
  }

  return (
    <button className={`ride-card${selected ? ' selected' : ''}`} onClick={onClick}>
      <div className="ride-card-top">
        <strong>
          {r.customer?.needsHuman && (
            <span className="human-flag" title="Pide hablar con una operadora">
              🙋{' '}
            </span>
          )}
          {r.channel === 'phone' && <span title="Pedido por teléfono">📞 </span>}
          {r.customer?.name ?? r.contact?.name ?? r.customer?.waId ?? 'Cliente'}
        </strong>
        <span className="small muted">
          {time(r.createdAt)}
          {isOpen && waitMin >= 1 && ` · hace ${waitMin} min`}
        </span>
      </div>
      <div className="small">
        {shortAddress(r.origin.text) || 'Ubicación compartida'}
        {r.origin.landmark && <span className="muted"> · {landmarkLabel(r.origin.landmark)}</span>}
      </div>
      <div className="ride-card-bottom small">
        <span className={`badge ride-${r.status}`}>{RIDE_STATUS_LABEL[r.status]}</span>
        {note && <span className="muted">{note}</span>}
        <span className="spacer" />
        <span>
          {r.fareFinal !== undefined
            ? money(r.fareFinal)
            : r.fareEstimate !== undefined && `~${money(r.fareEstimate)}`}
          {r.rating ? ` ${'⭐'.repeat(r.rating)}` : ''}
        </span>
      </div>
    </button>
  );
}
