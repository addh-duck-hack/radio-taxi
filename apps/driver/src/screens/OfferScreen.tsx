import { useEffect, useMemo, useState } from 'react';
import { distanceMeters, type DriverOfferView } from '@radiotaxi/shared';
import { km, money } from '../lib/format';

/** Oferta a pantalla completa con cuenta regresiva. */
export function OfferScreen({
  offer,
  position,
  busy,
  onRespond,
  onExpired,
}: {
  offer: DriverOfferView;
  position: { lat: number; lng: number } | null;
  busy: boolean;
  onRespond: (accept: boolean) => void;
  onExpired: () => void;
}) {
  // Plazo según el servidor, medido con el reloj del teléfono desde que llegó la oferta
  const deadline = useMemo(() => Date.now() + offer.remainingS * 1000, [offer]);
  const [left, setLeft] = useState(offer.remainingS);

  useEffect(() => {
    const t = setInterval(() => {
      const s = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setLeft(s);
      if (s === 0) {
        clearInterval(t);
        setTimeout(onExpired, 1500);
      }
    }, 250);
    return () => clearInterval(t);
  }, [deadline, onExpired]);

  const { origin, destination } = offer;
  const toPickup =
    position && origin.lat !== undefined && origin.lng !== undefined
      ? distanceMeters(position, { lat: origin.lat, lng: origin.lng })
      : null;
  const expired = left === 0;

  return (
    <main className="offer">
      <div className="offer-head">
        <h1>¡Nuevo viaje!</h1>
        <span className="countdown">{left}s</span>
      </div>
      <div className="bar">
        <span style={{ width: `${(left / offer.timeoutS) * 100}%` }} />
      </div>

      <section className="place">
        <span className="tag">Recoger</span>
        <strong>{origin.text ?? 'Ubicación compartida por el cliente'}</strong>
        {origin.references && <span>{origin.references}</span>}
        {toPickup !== null && (
          <span className="muted">A {km(toPickup)} de usted (en línea recta)</span>
        )}
      </section>

      <section className="place">
        <span className="tag">Destino</span>
        <strong>{destination?.text ?? 'Sin destino: se cobra por taxímetro'}</strong>
      </section>

      <dl className="facts">
        <div>
          <dt>Tarifa</dt>
          <dd>{offer.fareEstimate !== null ? `~${money(offer.fareEstimate)}` : 'Taxímetro'}</dd>
        </div>
        {offer.distanceM !== null && (
          <div>
            <dt>Recorrido</dt>
            <dd>{km(offer.distanceM)}</dd>
          </div>
        )}
        {offer.paymentLabel && (
          <div>
            <dt>Pago</dt>
            <dd>{offer.paymentLabel}</dd>
          </div>
        )}
      </dl>

      {expired ? (
        <p className="center muted">Se acabó el tiempo.</p>
      ) : (
        <div className="offer-actions">
          <button className="secondary big" disabled={busy} onClick={() => onRespond(false)}>
            Rechazar
          </button>
          <button className="accept big" disabled={busy} onClick={() => onRespond(true)}>
            Aceptar
          </button>
        </div>
      )}
    </main>
  );
}
