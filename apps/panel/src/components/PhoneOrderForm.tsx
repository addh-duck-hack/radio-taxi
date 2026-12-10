import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import {
  normalizePhone,
  type CallerHistoryView,
  type GeocodeView,
  type PaymentMethod,
  type ReverseGeocodeView,
} from '@radiotaxi/shared';
import { api } from '../lib/api';
import { DEFAULT_CENTER } from '../lib/geo';
import { ErrorText } from './ErrorText';
import type { PlaceEdit } from './LiveMap';

type Which = PlaceEdit['which'];
type Point = { lat: number; lng: number };

interface PlaceState {
  text: string;
  point?: Point;
  /** Lo que encontró Google, para avisar si quedó aproximado. */
  found?: GeocodeView;
  /** El texto lo puso Google a partir del pin (no lo escribió la operadora): se actualiza al moverlo. */
  auto?: boolean;
}

const empty = (): PlaceState => ({ text: '' });

/**
 * Pedido por teléfono (Fase 5, parte 3): la operadora captura el viaje mientras habla con el
 * cliente. Las direcciones se buscan en Google o se marcan en el mapa (el pin A/B se arrastra);
 * con el teléfono aparecen el nombre y las direcciones de sus viajes anteriores.
 */
export function PhoneOrderForm({
  edit,
  onEdit,
  onClose,
  onCreated,
}: {
  edit: PlaceEdit | null;
  onEdit: (edit: PlaceEdit | null) => void;
  onClose: () => void;
  onCreated: (rideId: string) => void;
}) {
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [origin, setOrigin] = useState<PlaceState>(empty);
  const [references, setReferences] = useState('');
  const [destination, setDestination] = useState<PlaceState>(empty);
  const [paymentMethod, setPaymentMethod] = useState('');
  const [notes, setNotes] = useState('');
  const [dispatch, setDispatch] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  const places = { origin, destination };
  const setPlace = (which: Which, patch: Partial<PlaceState>) =>
    (which === 'origin' ? setOrigin : setDestination)((p) => ({ ...p, ...patch }));

  const reverse = useMutation({
    mutationFn: ({ point }: { which: Which; point: Point }) =>
      api<ReverseGeocodeView>('/rides/reverse-geocode', { method: 'POST', body: point }),
    onSuccess: ({ address }, { which, point }) =>
      // Solo si el pin sigue ahí y nadie escribió encima mientras tanto
      (which === 'origin' ? setOrigin : setDestination)((p) =>
        address &&
        p.point?.lat === point.lat &&
        p.point?.lng === point.lng &&
        (!p.text.trim() || p.auto)
          ? { ...p, text: address, auto: true }
          : p,
      ),
  });

  // El pin del mapa (clic o arrastre) mueve el punto del lugar que se está marcando; si la
  // operadora no escribió la dirección, se pide a Google la de ese punto
  useEffect(() => {
    if (!edit) return;
    const point = { lat: edit.lat, lng: edit.lng };
    const p = places[edit.which];
    if (p.point?.lat === point.lat && p.point?.lng === point.lng) return;
    setPlace(edit.which, { point });
    if (!p.text.trim() || p.auto) reverse.mutate({ which: edit.which, point });
  }, [edit]);

  const showOnMap = (which: Which, point?: Point) => {
    const p = point ?? places[which].point ?? origin.point ?? DEFAULT_CENTER;
    onEdit({ which, ...p });
  };

  const digits = normalizePhone(phone);
  const caller = useQuery({
    queryKey: ['caller', digits],
    queryFn: () => api<CallerHistoryView>(`/rides/caller?phone=${digits}`),
    enabled: /^\d{10}$/.test(digits),
    staleTime: 60_000,
  });
  useEffect(() => {
    if (caller.data?.name && !name) setName(caller.data.name);
    // Solo al encontrar al cliente: no pisar lo que la operadora ya escribió
  }, [caller.data]);

  const methods = useQuery({
    queryKey: ['payment-methods'],
    queryFn: () => api<PaymentMethod[]>('/payment-methods'),
    staleTime: 5 * 60_000,
  });
  const active = (methods.data ?? []).filter((m) => m.active);

  const geocode = useMutation({
    mutationFn: ({ address }: { which: Which; address: string }) =>
      api<GeocodeView>('/rides/geocode', { method: 'POST', body: { address } }),
    onSuccess: (found, { which }) => {
      setPlace(which, { text: found.address, point: found, found, auto: false });
      showOnMap(which, found);
    },
  });

  const create = useMutation({
    mutationFn: (body: unknown) => api<{ id: string }>('/rides/phone', { method: 'POST', body }),
    onSuccess: (r) => {
      onEdit(null);
      onCreated(r.id);
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!origin.point) return setFormError('Busque la dirección de recogida o márquela en el mapa');
    if (destination.text.trim() && !destination.point) {
      return setFormError('Busque el destino o márquelo en el mapa (o déjelo vacío)');
    }
    // Sin texto (solo marcado en el mapa), el servidor busca la dirección del punto
    const label = (p: PlaceState) => p.text.trim() || undefined;
    create.mutate({
      name,
      phone,
      origin: { ...origin.point, text: label(origin), references },
      destination: destination.point
        ? { ...destination.point, text: label(destination) }
        : undefined,
      paymentMethod: paymentMethod || undefined,
      notes,
      dispatch,
    });
  }

  const placeField = (which: Which, label: string, optional = false) => {
    const p = places[which];
    const marking = edit?.which === which;
    return (
      <fieldset className="place-field">
        <legend>
          <span className="pin-tag">{which === 'origin' ? 'A' : 'B'}</span> {label}
          {optional && <span className="muted small"> (opcional)</span>}
        </legend>
        <div className="row">
          <input
            value={p.text}
            onChange={(e) =>
              setPlace(which, { text: e.target.value, found: undefined, auto: false })
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (p.text.trim().length >= 3) geocode.mutate({ which, address: p.text });
              }
            }}
            placeholder={
              reverse.isPending && reverse.variables?.which === which
                ? 'Buscando la dirección del punto…'
                : 'Calle, número y colonia'
            }
            maxLength={200}
          />
          <button
            type="button"
            className="secondary"
            disabled={p.text.trim().length < 3 || geocode.isPending}
            onClick={() => geocode.mutate({ which, address: p.text })}
          >
            Buscar
          </button>
        </div>
        <div className="small">
          {p.point ? (
            <span className={p.found?.approximate ? 'human-flag' : 'ok'}>
              {p.found?.approximate ? '⚠ Ubicación aproximada: revise el pin' : '✓ En el mapa'}
            </span>
          ) : (
            <span className="muted">Sin punto en el mapa</span>
          )}{' '}
          <button type="button" className="link" onClick={() => showOnMap(which)}>
            {marking
              ? 'Marcando en el mapa…'
              : p.point
                ? 'Ajustar en el mapa'
                : 'Marcar en el mapa'}
          </button>
          {optional && p.point && (
            <>
              {' · '}
              <button
                type="button"
                className="link"
                onClick={() => {
                  setDestination(empty());
                  if (marking) onEdit(null);
                }}
              >
                Quitar
              </button>
            </>
          )}
        </div>
      </fieldset>
    );
  };

  return (
    <aside className="ride-detail phone-order">
      <header>
        <strong>📞 Pedido por teléfono</strong>
        <button className="link" onClick={onClose} aria-label="Cerrar">
          ✕
        </button>
      </header>

      <form onSubmit={submit}>
        <label>
          Teléfono
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="10 dígitos"
            inputMode="tel"
            autoFocus
          />
        </label>
        {caller.data && caller.data.rides > 0 && (
          <div className="caller small">
            <strong>
              Ya ha pedido {caller.data.rides === 1 ? '1 vez' : `${caller.data.rides} veces`}.
            </strong>
            {caller.data.places.length > 0 && ' Recoger en:'}
            {caller.data.places.map((pl, i) => (
              <button
                key={i}
                type="button"
                className="link caller-place"
                onClick={() => {
                  setOrigin({ text: pl.text, point: { lat: pl.lat, lng: pl.lng } });
                  setReferences(pl.references ?? '');
                  showOnMap('origin', pl);
                }}
              >
                {pl.text}
              </button>
            ))}
          </div>
        )}
        <label>
          Nombre
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
        </label>

        {placeField('origin', 'Recoger en')}
        <label>
          Referencias
          <input
            value={references}
            onChange={(e) => setReferences(e.target.value)}
            placeholder="Ej. portón verde, frente a la farmacia"
            maxLength={200}
          />
        </label>
        {placeField('destination', 'Destino', true)}

        {active.length > 1 && (
          <label>
            Forma de pago
            <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
              {active.map((m, i) => (
                <option key={m.key} value={i === 0 ? '' : m.key}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Nota para el conductor
          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Opcional, ej. lleva silla de ruedas"
            maxLength={200}
          />
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={dispatch}
            onChange={(e) => setDispatch(e.target.checked)}
          />
          Buscar unidad al guardar
        </label>

        {formError && <p className="error">{formError}</p>}
        <ErrorText error={geocode.error ?? create.error} />
        <button type="submit" className="block" disabled={create.isPending}>
          {create.isPending
            ? 'Guardando…'
            : dispatch
              ? 'Guardar y buscar unidad'
              : 'Guardar pedido'}
        </button>
      </form>
    </aside>
  );
}
