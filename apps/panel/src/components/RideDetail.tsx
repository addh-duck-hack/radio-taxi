import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  PLACE_EDITABLE,
  REASSIGNABLE,
  landmarkLabel,
  shortAddress,
  type DriverCandidateView,
  type PaymentMethod,
  type RideStatus,
} from '@radiotaxi/shared';
import { api } from '../lib/api';
import {
  OFFER_RESULT,
  RIDE_STATUS_LABEL,
  dialable,
  km,
  minutes,
  money,
  time,
  useNow,
} from '../lib/format';
import type { Ride, RidePlace } from '../lib/types';
import type { PlaceEdit } from './LiveMap';
import { ErrorText } from './ErrorText';

const OFFERABLE: RideStatus[] = ['pending_review', 'dispatching', 'no_driver'];
const CANCELLABLE: RideStatus[] = [...OFFERABLE, 'assigned', 'driver_arriving', 'arrived'];

interface Props {
  ride: Ride;
  onClose: () => void;
  edit: PlaceEdit | null;
  onEdit: (edit: PlaceEdit | null) => void;
}

export function RideDetail({ ride: r, onClose, edit, onEdit }: Props) {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['rides'] });
    void qc.invalidateQueries({ queryKey: ['drivers'] });
    void qc.invalidateQueries({ queryKey: ['candidates', r.id] });
  };
  const post = (path: string, body?: object) =>
    api(`/rides/${r.id}/${path}`, { method: 'POST', body });

  const dispatch = useMutation({ mutationFn: () => post('dispatch'), onSuccess: refresh });
  const offer = useMutation({
    mutationFn: (driverId: string) => post('offer', { driverId }),
    onSuccess: refresh,
  });
  const reassign = useMutation({ mutationFn: () => post('reassign'), onSuccess: refresh });
  const cancel = useMutation({ mutationFn: () => post('cancel'), onSuccess: refresh });
  const busy = dispatch.isPending || offer.isPending || reassign.isPending || cancel.isPending;

  const pending = r.offers.find((o) => !o.response);
  const accepted = r.offers.findLast((o) => o.response === 'accepted');
  const searching = r.status === 'dispatching' && r.autoDispatch && !pending;
  const canOffer = OFFERABLE.includes(r.status) && !pending && !searching;
  const editable = PLACE_EDITABLE.includes(r.status);
  const phone = r.contact ? `+52${r.contact.phone}` : dialable(r.customer?.waId);
  const methods = useQuery({
    queryKey: ['payment-methods'],
    queryFn: () => api<PaymentMethod[]>('/payment-methods'),
    staleTime: 5 * 60_000,
  });
  const payment = methods.data?.find((m) => m.key === r.paymentMethod)?.label ?? r.paymentMethod;

  return (
    <aside className="ride-detail">
      <header>
        <div>
          <span className={`badge ride-${r.status}`}>{RIDE_STATUS_LABEL[r.status]}</span>{' '}
          <span className="small muted">
            {time(r.createdAt)} · {r.channel === 'phone' ? 'Teléfono' : 'WhatsApp'}
          </span>
        </div>
        <button className="link" onClick={onClose} aria-label="Cerrar">
          ✕
        </button>
      </header>

      <section>
        <strong>{r.customer?.name ?? r.contact?.name ?? 'Cliente sin nombre'}</strong>
        {phone && (
          <div className="small">
            <a href={`tel:${phone}`}>{phone}</a>
          </div>
        )}
        {r.notes && <p className="ride-notes small">📝 {r.notes}</p>}
        {r.customer?.needsHuman && (
          <p className="human-flag small">🙋 Pide hablar con una operadora</p>
        )}
        {r.customer && (
          <Link className="button secondary block" to={`/chats/${r.customer.id}`}>
            Abrir chat de WhatsApp
          </Link>
        )}
      </section>

      {edit ? (
        <PlaceEditor ride={r} edit={edit} onDone={() => onEdit(null)} />
      ) : (
        <>
          <PlaceBlock
            label="Recoger"
            place={r.origin}
            onEdit={
              editable && r.origin.location
                ? () => onEdit(placeEdit('origin', r.origin.location!.coordinates))
                : undefined
            }
          />
          <PlaceBlock
            label="Destino"
            place={r.destination}
            onEdit={
              editable
                ? () =>
                    onEdit(
                      placeEdit(
                        'destination',
                        r.destination?.location?.coordinates ?? r.origin.location?.coordinates,
                      ),
                    )
                : undefined
            }
          />
        </>
      )}

      <section className="facts">
        <span>
          {r.fareFinal !== undefined
            ? `Cobrado ${money(r.fareFinal)}`
            : r.fareEstimate !== undefined
              ? `Tarifa ~${money(r.fareEstimate)}`
              : 'Sin tarifa'}
        </span>
        {r.distanceM !== undefined && <span>{km(r.distanceM)}</span>}
        {payment && <span>Pago: {payment}</span>}
        {r.rating && <span title={`${r.rating} de 5`}>{'⭐'.repeat(r.rating)}</span>}
      </section>

      {r.driver && (
        <section className="assigned">
          <div className="label">Conductor</div>
          <strong>
            {r.driver.name}
            {r.vehicle && ` · #${r.vehicle.unitNumber}`}
          </strong>
          {r.vehicle && (
            <div className="small">
              {r.vehicle.model} {r.vehicle.color.toLowerCase()}{' '}
              <span className="muted">· Placas {r.vehicle.plate}</span>
            </div>
          )}
          <div className="small">
            <a href={`tel:${r.driver.phone}`}>{r.driver.phone}</a>
            {accepted?.etaS !== undefined && r.status === 'assigned' && (
              <span className="muted"> · llega en ~{minutes(accepted.etaS)}</span>
            )}
          </div>
          {REASSIGNABLE.includes(r.status) && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(
                    `¿Quitarle el viaje a ${r.driver!.name}? Queda libre y el viaje vuelve a buscar unidad. Al cliente se le avisa.`,
                  )
                ) {
                  reassign.mutate();
                }
              }}
            >
              Reasignar
            </button>
          )}
        </section>
      )}

      {pending && <PendingOffer name={pending.driver?.name} expiresAt={pending.expiresAt} />}
      {searching && <p className="muted">Buscando el siguiente conductor…</p>}
      {canOffer && (
        <section>
          <button className="block" disabled={busy} onClick={() => dispatch.mutate()}>
            {r.status === 'no_driver' ? 'Buscar de nuevo' : 'Buscar unidad'}
          </button>
          <p className="small muted">
            Se ofrece solo al más cercano y, si no acepta, al siguiente. O elija uno:
          </p>
          <Candidates rideId={r.id} busy={busy} onOffer={(id) => offer.mutate(id)} />
        </section>
      )}

      <ErrorText error={dispatch.error ?? offer.error ?? reassign.error ?? cancel.error ?? null} />

      {r.offers.length > 0 && (
        <section>
          <div className="label">Ofertas</div>
          <ul className="offers">
            {r.offers.map((o, i) => (
              <li key={i}>
                {time(o.sentAt)} · {o.driver?.name ?? 'Conductor'}
                {o.etaS !== undefined && ` (a ${minutes(o.etaS)})`} —{' '}
                {o.response ? OFFER_RESULT[o.response] : 'esperando'}
              </li>
            ))}
          </ul>
        </section>
      )}

      {CANCELLABLE.includes(r.status) && (
        <footer>
          <button
            className="link danger"
            disabled={busy}
            onClick={() => {
              if (window.confirm('¿Cancelar este viaje? Se le avisará al cliente por WhatsApp.')) {
                cancel.mutate();
              }
            }}
          >
            Cancelar viaje
          </button>
        </footer>
      )}
    </aside>
  );
}

function placeEdit(which: PlaceEdit['which'], c?: [number, number]): PlaceEdit {
  const [lng, lat] = c ?? [-98.7333, 20.1167];
  return { which, lat, lng };
}

function PlaceBlock({
  label,
  place,
  onEdit,
}: {
  label: string;
  place?: RidePlace;
  onEdit?: () => void;
}) {
  return (
    <section className="place">
      <div className="label">
        {label}
        {onEdit && (
          <button className="link small" onClick={onEdit}>
            Corregir en el mapa
          </button>
        )}
      </div>
      {place ? (
        <div title={place.text}>
          {shortAddress(place.text) || 'Ubicación compartida'}
          {place.landmark && <div className="small">{landmarkLabel(place.landmark)}</div>}
          {place.references && <div className="small muted">{place.references}</div>}
        </div>
      ) : (
        <span className="muted">Sin destino</span>
      )}
    </section>
  );
}

/** Corregir recogida o destino: el pin se mueve en el mapa; aquí el texto y guardar. */
function PlaceEditor({ ride, edit, onDone }: { ride: Ride; edit: PlaceEdit; onDone: () => void }) {
  const qc = useQueryClient();
  const current = edit.which === 'origin' ? ride.origin : ride.destination;
  const [text, setText] = useState(current?.text ?? '');
  const [references, setReferences] = useState(current?.references ?? '');
  const save = useMutation({
    mutationFn: () =>
      api(`/rides/${ride.id}/place`, {
        method: 'PATCH',
        body: {
          which: edit.which,
          lat: edit.lat,
          lng: edit.lng,
          ...(text.trim() !== (current?.text ?? '') && { text: text.trim() }),
          ...(references.trim() !== (current?.references ?? '') && {
            references: references.trim(),
          }),
        },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['rides'] });
      onDone();
    },
  });

  return (
    <section className="place-editor">
      <div className="label">
        {edit.which === 'origin' ? 'Corregir recogida' : 'Corregir destino'}
      </div>
      <p className="small muted">
        Arrastre el pin o haga clic en el mapa donde está el cliente. Se recalculan el lugar de
        referencia y la tarifa; si ya hay conductor, su app se actualiza.
      </p>
      <label>
        Dirección
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={200} />
      </label>
      {edit.which === 'origin' && (
        <label>
          Referencias
          <input
            value={references}
            onChange={(e) => setReferences(e.target.value)}
            maxLength={200}
            placeholder="Portón negro, frente a la tienda…"
          />
        </label>
      )}
      <div className="row">
        <button disabled={save.isPending} onClick={() => save.mutate()}>
          Guardar
        </button>
        <button className="link" onClick={onDone}>
          Cancelar
        </button>
      </div>
      <ErrorText error={save.error} />
    </section>
  );
}

function PendingOffer({ name, expiresAt }: { name?: string; expiresAt?: string }) {
  const now = useNow();
  const left = expiresAt ? Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1000)) : null;
  return (
    <p className="pending-offer">
      Esperando respuesta de <strong>{name ?? 'conductor'}</strong>
      {left !== null && <> · quedan {left} s</>}
    </p>
  );
}

function Candidates({
  rideId,
  busy,
  onOffer,
}: {
  rideId: string;
  busy: boolean;
  onOffer: (driverId: string) => void;
}) {
  const list = useQuery({
    queryKey: ['candidates', rideId],
    queryFn: () => api<DriverCandidateView[]>(`/rides/${rideId}/candidates`),
  });
  if (list.error) return <ErrorText error={list.error} />;
  if (!list.data) return <p className="small muted">Buscando conductores libres…</p>;
  if (!list.data.length) {
    return <p className="small muted">No hay conductores libres con GPS en la zona.</p>;
  }
  return (
    <ul className="candidates">
      {list.data.map((c) => (
        <li key={c.driverId}>
          <span>
            <strong>{c.unitNumber ? `#${c.unitNumber}` : ''}</strong> {c.name}
            <span className="small muted">
              {' '}
              · {c.etaSource === 'line' ? '≈' : ''}
              {minutes(c.etaS)} · {km(c.distanceM)}
            </span>
          </span>
          <button className="secondary" disabled={busy} onClick={() => onOffer(c.driverId)}>
            Ofrecer
          </button>
        </li>
      ))}
    </ul>
  );
}
