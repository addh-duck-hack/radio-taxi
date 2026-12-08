import { useState } from 'react';
import {
  DRIVER_RELEASABLE,
  MAX_FARE,
  NEXT_DRIVER_STEP,
  type DriverRideStep,
  type DriverRideView,
  type RideStatus,
} from '@radiotaxi/shared';
import { km, money, navigationLinks } from '../lib/format';

const TITLES: Partial<Record<RideStatus, string>> = {
  assigned: 'Viaje aceptado',
  driver_arriving: 'En camino al cliente',
  arrived: 'Esperando al cliente',
  in_progress: 'En viaje',
};

/** Viaje en curso: datos del cliente, navegación y el botón del siguiente paso. */
export function RideScreen({
  ride,
  busy,
  onStep,
  onRelease,
}: {
  ride: DriverRideView;
  busy: boolean;
  onStep: (to: DriverRideStep, fareFinal?: number) => void;
  onRelease: () => void;
}) {
  const [confirmRelease, setConfirmRelease] = useState(false);
  const [fare, setFare] = useState(ride.fareEstimate !== null ? String(ride.fareEstimate) : '');

  const next = NEXT_DRIVER_STEP[ride.status];
  const onBoard = ride.status === 'in_progress';
  // Antes de subir al cliente se navega al punto de recogida; después, al destino
  const target = onBoard ? ride.destination : ride.origin;
  const links =
    target && (target.lat !== undefined || target.text) ? navigationLinks(target) : null;
  const phone = ride.customer.phone;
  const fareValue = Number(fare);
  const fareOk =
    fare.trim() !== '' && Number.isFinite(fareValue) && fareValue >= 0 && fareValue <= MAX_FARE;

  return (
    <main className="ride">
      <h1>{TITLES[ride.status] ?? ride.status}</h1>

      <section className={onBoard ? 'place done' : 'place'}>
        <span className="tag">Recoger</span>
        <strong>{ride.origin.text ?? 'Ubicación compartida por el cliente'}</strong>
        {ride.origin.references && <span>{ride.origin.references}</span>}
      </section>
      <section className="place">
        <span className="tag">Destino</span>
        <strong>{ride.destination?.text ?? 'Sin destino: pregunte al cliente'}</strong>
      </section>

      {links && (
        <div className="row">
          <a className="button secondary" href={links.google} target="_blank" rel="noreferrer">
            Navegar (Maps)
          </a>
          <a className="button secondary" href={links.waze} target="_blank" rel="noreferrer">
            Waze
          </a>
        </div>
      )}

      <section className="customer">
        <div>
          <span className="tag">Cliente</span>
          <strong>{ride.customer.name ?? 'Cliente'}</strong>
        </div>
        {phone && (
          <div className="row">
            <a className="button secondary" href={`tel:${phone}`}>
              Llamar
            </a>
            <a
              className="button secondary"
              href={`https://wa.me/${phone.replace(/\D/g, '')}`}
              target="_blank"
              rel="noreferrer"
            >
              WhatsApp
            </a>
          </div>
        )}
      </section>

      <dl className="facts">
        <div>
          <dt>Tarifa estimada</dt>
          <dd>{ride.fareEstimate !== null ? `~${money(ride.fareEstimate)}` : 'Taxímetro'}</dd>
        </div>
        {ride.distanceM !== null && (
          <div>
            <dt>Recorrido</dt>
            <dd>{km(ride.distanceM)}</dd>
          </div>
        )}
        {ride.paymentLabel && (
          <div>
            <dt>Pago</dt>
            <dd>{ride.paymentLabel}</dd>
          </div>
        )}
      </dl>

      {next?.to === 'completed' ? (
        <div className="finish">
          <label>
            Monto cobrado
            <div className="money-input">
              <span>$</span>
              <input
                inputMode="decimal"
                value={fare}
                onChange={(e) => setFare(e.target.value.replace(/[^\d.]/g, ''))}
                placeholder="0"
              />
            </div>
          </label>
          <button
            className="primary big"
            disabled={busy || !fareOk}
            onClick={() => onStep('completed', fareValue)}
          >
            Terminar y cobrar {fareOk ? money(fareValue) : ''}
          </button>
        </div>
      ) : (
        next && (
          <button className="primary big" disabled={busy} onClick={() => onStep(next.to)}>
            {next.label}
          </button>
        )
      )}

      {DRIVER_RELEASABLE.includes(ride.status) &&
        (confirmRelease ? (
          <div className="confirm">
            <p>¿Seguro que no puede ir? El viaje regresa a la central para otra unidad.</p>
            <div className="row">
              <button className="secondary" onClick={() => setConfirmRelease(false)}>
                No, sí voy
              </button>
              <button className="danger" disabled={busy} onClick={onRelease}>
                Soltar viaje
              </button>
            </div>
          </div>
        ) : (
          <button className="link" onClick={() => setConfirmRelease(true)}>
            No puedo ir (soltar viaje)
          </button>
        ))}
    </main>
  );
}
