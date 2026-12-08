import type { DriverMeView } from '@radiotaxi/shared';

/** Sin oferta ni viaje: interruptor Disponible / No disponible. */
export function Idle({
  view,
  busy,
  onAvailable,
  onLogout,
}: {
  view: DriverMeView;
  busy: boolean;
  onAvailable: (available: boolean) => void;
  onLogout: () => void;
}) {
  const available = view.driver.status === 'available';

  if (!view.vehicle && !available) {
    return (
      <main className="idle">
        <div className="state off">Sin unidad asignada</div>
        <p className="muted">
          Pida a la operadora que abra su turno con la unidad que va a manejar. Esta pantalla se
          actualiza sola.
        </p>
        <button className="link" onClick={onLogout}>
          Cerrar sesión
        </button>
      </main>
    );
  }

  return (
    <main className="idle">
      {available ? (
        <>
          <div className="state on">
            <span className="pulse" /> Disponible
          </div>
          <p className="muted">
            Esperando viajes. Cuando llegue uno va a sonar y vibrar: tiene unos segundos para
            aceptarlo.
          </p>
          <button className="secondary big" disabled={busy} onClick={() => onAvailable(false)}>
            Ponerme no disponible
          </button>
        </>
      ) : (
        <>
          <div className="state off">No disponible</div>
          <p className="muted">No recibe viajes y no se comparte su ubicación.</p>
          <button className="primary big" disabled={busy} onClick={() => onAvailable(true)}>
            Ponerme disponible
          </button>
          <button className="link" onClick={onLogout}>
            Cerrar sesión
          </button>
        </>
      )}
    </main>
  );
}
