import { useCallback, useEffect, useRef, useState } from 'react';
import type { DriverMeView, DriverRideStep, DriverStatus } from '@radiotaxi/shared';
import { ApiError, OfflineError, api } from '../lib/api';
import { startRinging, stopRinging, unlockAudio } from '../lib/alert';
import { setAnalyticsUser, trackLogin } from '../lib/analytics';
import { ago } from '../lib/format';
import { useGps } from '../lib/gps';
import { flushPending, pendingActions, sendOrQueue } from '../lib/pending';
import { useDriverSocket } from '../lib/socket';
import { useWakeLock } from '../lib/wakeLock';
import { Idle } from './Idle';
import { OfferScreen } from './OfferScreen';
import { RideScreen } from './RideScreen';

/** Pantalla principal mientras hay sesión: decide entre esperar, oferta o viaje en curso. */
export function Shift({ token, onLogout }: { token: string; onLogout: () => void }) {
  const [view, setView] = useState<DriverMeView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(pendingActions().length);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const identifiedDriverId = useRef<string | null>(null);

  useEffect(() => {
    const id = view?.driver.id;
    if (id && identifiedDriverId.current !== id) {
      identifiedDriverId.current = id;
      setAnalyticsUser(id);
      trackLogin();
    }
  }, [view?.driver.id]);

  const refresh = useCallback(async () => {
    try {
      await flushPending();
      const left = pendingActions().length;
      setPending(left);
      // Con acciones sin enviar se conserva la vista local (optimista) hasta recuperar señal
      if (left) return;
      setView(await api<DriverMeView>('/driver/me'));
      setError(null);
    } catch (err) {
      if (err instanceof OfflineError) setError('Sin conexión con la central. Reintentando…');
      else if (err instanceof ApiError) setError(err.message);
    }
  }, []);

  const { connected, lostAt, nextRetryAt, socket, retryNow } = useDriverSocket(token, {
    onChange: refresh,
    onUnauthorized: onLogout,
  });

  // Respaldo por si se pierde un aviso del socket: sin conexión en tiempo real se consulta
  // cada 10 s (una oferta dura poco); conectado, cada 30 s.
  useEffect(() => {
    const poll = setInterval(refresh, connected ? 30_000 : 10_000);
    return () => clearInterval(poll);
  }, [connected, refresh]);

  // Al abrir, al volver a la app o al recuperar señal
  useEffect(() => {
    void refresh();
    const clock = setInterval(() => setNow(Date.now()), 1_000);
    const onVisible = () => document.visibilityState === 'visible' && void refresh();
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', onVisible);
    // Si se reabre la app ya disponible, el primer toque habilita el timbre de ofertas
    document.addEventListener('pointerdown', unlockAudio);
    return () => {
      clearInterval(clock);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', onVisible);
      document.removeEventListener('pointerdown', unlockAudio);
    };
  }, [refresh]);

  const status = view?.driver.status ?? 'offline';
  const working = status !== 'offline';
  const gps = useGps(working, socket);
  const wake = useWakeLock(working);

  const offerId = view?.offer?.rideId;
  const offerRemainingS = view?.offer?.remainingS;
  useEffect(() => {
    if (!offerId || offerRemainingS === undefined) return;
    startRinging(offerRemainingS);
    return stopRinging;
    // Solo al llegar la oferta: los segundos restantes se toman de ese momento
  }, [offerId]);

  /** Ejecuta una acción mostrando el error del servidor, y relee el estado. */
  async function run(
    fn: () => Promise<DriverMeView | null>,
    optimistic?: (v: DriverMeView) => DriverMeView,
  ) {
    setBusy(true);
    setError(null);
    try {
      const next = await fn();
      if (next) setView(next);
      else if (optimistic) setView((v) => (v ? optimistic(v) : v));
    } catch (err) {
      setError(err instanceof ApiError || err instanceof OfflineError ? err.message : 'Error');
      void refresh();
    } finally {
      setPending(pendingActions().length);
      setBusy(false);
    }
  }

  const setStatus = (v: DriverMeView, s: DriverStatus): DriverMeView => ({
    ...v,
    driver: { ...v.driver, status: s },
  });

  function setAvailable(available: boolean) {
    unlockAudio();
    void run(
      () => sendOrQueue('/driver/me/availability', { available }),
      (v) => setStatus(v, available ? 'available' : 'offline'),
    );
  }

  function respond(accept: boolean) {
    stopRinging();
    const id = view?.offer?.rideId;
    if (!id) return;
    void run(() =>
      api<DriverMeView>(`/driver/me/offers/${id}`, { method: 'POST', body: { accept } }),
    );
  }

  function step(to: DriverRideStep, fareFinal?: number) {
    const id = view?.ride?.id;
    if (!id) return;
    void run(
      () => sendOrQueue(`/driver/me/rides/${id}/status`, { to, fareFinal }),
      (v) =>
        to === 'completed'
          ? { ...setStatus(v, 'available'), ride: null }
          : {
              ...setStatus(v, to === 'in_progress' ? 'on_trip' : 'en_route'),
              ride: v.ride && { ...v.ride, status: to },
            },
    );
  }

  function release() {
    const id = view?.ride?.id;
    if (!id) return;
    void run(() =>
      api<DriverMeView>(`/driver/me/rides/${id}/release`, { method: 'POST', body: {} }),
    );
  }

  if (!view) {
    return (
      <main className="center">
        <p>{error ?? 'Cargando…'}</p>
        {error && (
          <button className="link" onClick={onLogout}>
            Salir
          </button>
        )}
      </main>
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <div>
          <strong>{view.driver.name}</strong>
          {view.vehicle && (
            <span className="unit">
              #{view.vehicle.unitNumber} · {view.vehicle.plate}
            </span>
          )}
        </div>
        <span
          className={connected ? 'dot on' : 'dot'}
          title={connected ? 'En línea' : 'Sin conexión'}
        >
          {connected ? 'En línea' : 'Sin conexión'}
        </span>
      </header>

      {lostAt !== null && (
        <div className="banner error lost">
          <span>
            Sin conexión con la central desde hace <strong>{duration(now - lostAt)}</strong>.
            {nextRetryAt &&
              ` Reintento en ${Math.max(0, Math.ceil((nextRetryAt - now) / 1000))} s.`}
          </span>
          <button className="secondary" onClick={retryNow}>
            Reintentar
          </button>
        </div>
      )}
      {error && lostAt === null && <div className="banner error">{error}</div>}
      {pending > 0 && (
        <div className="banner warn">
          Sin señal: {pending === 1 ? '1 acción' : `${pending} acciones`} por enviar. Se mandan
          solas al recuperar la conexión.
        </div>
      )}

      {view.offer ? (
        <OfferScreen
          offer={view.offer}
          position={gps.fix}
          busy={busy}
          onRespond={respond}
          onExpired={refresh}
        />
      ) : view.ride ? (
        <RideScreen
          key={view.ride.id}
          ride={view.ride}
          busy={busy}
          onStep={step}
          onRelease={release}
        />
      ) : (
        <Idle view={view} busy={busy} onAvailable={setAvailable} onLogout={onLogout} />
      )}

      {working && (
        <footer className="status">
          <span className={gps.error ? 'error' : ''}>
            {gps.error ??
              (gps.fix
                ? `GPS ±${Math.round(gps.fix.accuracy)} m · enviado ${ago(gps.lastSentAt, now)}`
                : 'Buscando señal GPS…')}
          </span>
          <span className="muted">
            {wake.active
              ? 'Pantalla siempre encendida'
              : 'Deje la app abierta y la pantalla encendida'}
          </span>
        </footer>
      )}
    </div>
  );
}

/** 75000 → "1:15" */
function duration(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
