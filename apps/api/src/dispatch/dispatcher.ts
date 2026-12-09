import type { FastifyBaseLogger } from 'fastify';
import { distanceMeters, type RideStatus } from '@radiotaxi/shared';
import { Driver, Ride, Shift, getSettings } from '../models/index.js';
import { HttpError } from '../plugins/errors.js';
import { offerRide, onOfferClosed } from '../rides/lifecycle.js';
import { transitionRide } from '../rides/transition.js';
import type { LatLng, RoutingProvider } from '../routing/types.js';

/**
 * Dispatcher: ofrece el viaje, uno por uno, a la unidad disponible más cercana (ver la nota
 * "Dispatcher" del vault).
 *
 * 1. Candidatos con `$near` (índice 2dsphere): disponibles, con turno abierto, GPS de hace menos
 *    de `gpsStaleS` y sin oferta previa en esta búsqueda. El radio crece (`radiiM`).
 * 2. Se reordenan por tiempo real de llegada con la matriz de rutas (si Google falla, por
 *    distancia).
 * 3. Se le ofrece al primero. Si rechaza, no contesta (`offerTimeoutS`) o suelta el viaje, se
 *    busca otra vez sin él. Sin nadie más → `no_driver` y aviso al cliente.
 */

let routing: RoutingProvider | null = null;
let log: Pick<FastifyBaseLogger, 'error' | 'warn'> | undefined;

/** Lo llama buildApp: conecta el Dispatcher con el fin de cada oferta. */
export function configureDispatcher(opts: {
  routing?: RoutingProvider | null;
  log?: Pick<FastifyBaseLogger, 'error' | 'warn'>;
}) {
  routing = opts.routing ?? null;
  log = opts.log;
  onOfferClosed((rideId) => {
    dispatchNext(rideId).catch((err) => log?.error({ err, ride: rideId }, 'despacho falló'));
  });
}

/** Desde estos estados se puede (re)iniciar la búsqueda. */
const STARTABLE: RideStatus[] = ['pending_review', 'no_driver', 'dispatching'];

/** Velocidad promedio en ciudad para ordenar sin Google (km/h). */
const CITY_KMH = 25;

// Un solo despacho a la vez por viaje (rechazo y vencimiento pueden llegar juntos)
const locks = new Map<string, Promise<unknown>>();
function withRideLock<T>(rideId: string, fn: () => Promise<T>): Promise<T> {
  const run = (locks.get(rideId) ?? Promise.resolve()).catch(() => {}).then(fn);
  const tail = run.catch(() => {});
  locks.set(rideId, tail);
  void tail.then(() => {
    if (locks.get(rideId) === tail) locks.delete(rideId);
  });
  return run;
}

/**
 * Empieza (o reinicia) la búsqueda automática: la operadora aprueba un pedido en revisión,
 * reintenta uno sin unidad, o el bot lo crea en modo automático.
 */
export async function startDispatch(rideId: string, actor: string) {
  const ride = await Ride.findById(rideId);
  if (!ride) throw new HttpError(404, 'Viaje no encontrado');
  if (!STARTABLE.includes(ride.status)) {
    throw new HttpError(409, 'El viaje ya no está buscando unidad');
  }
  if (ride.offers.some((o) => !o.response)) {
    throw new HttpError(409, 'Este viaje ya tiene una oferta esperando respuesta');
  }
  const set = { autoDispatch: true, dispatchStartedAt: new Date() };
  if (ride.status === 'dispatching') {
    await Ride.updateOne({ _id: ride._id, status: 'dispatching' }, set);
  } else if (!(await transitionRide(ride, 'dispatching', actor, undefined, { set }))) {
    throw new HttpError(409, 'El viaje cambió de estado; actualice la lista');
  }
  return dispatchNext(rideId);
}

export type DispatchResult =
  | { result: 'offered'; driverId: string; etaS: number }
  | { result: 'no_driver' }
  | { result: 'skipped' };

/** Ofrece el viaje al siguiente candidato. No hace nada si no le toca (ver condiciones). */
export function dispatchNext(rideId: string): Promise<DispatchResult> {
  return withRideLock(rideId, async () => {
    const ride = await Ride.findById(rideId);
    if (!ride || ride.status !== 'dispatching' || !ride.autoDispatch) return { result: 'skipped' };
    // Ya hay una oferta esperando (la vencida la cierra el barrido y vuelve a llamar aquí)
    if (ride.offers.some((o) => !o.response)) return { result: 'skipped' };

    const [lng, lat] = ride.origin.location?.coordinates ?? [];
    if (lat === undefined || lng === undefined) {
      await transitionRide(ride, 'no_driver', 'dispatcher', { reason: 'no_location' });
      return { result: 'no_driver' };
    }
    const origin = { lat, lng };

    for (const c of await candidates(ride, origin)) {
      try {
        await offerRide(rideId, c.id, 'dispatcher', { auto: true, etaS: c.etaS });
        return { result: 'offered', driverId: c.id, etaS: c.etaS };
      } catch (err) {
        // Se ocupó o se desconectó justo ahora: al siguiente
        if (!(err instanceof HttpError) || err.statusCode !== 409) throw err;
      }
    }

    const current = await Ride.findById(rideId);
    if (current?.status === 'dispatching' && !current.offers.some((o) => !o.response)) {
      await transitionRide(current, 'no_driver', 'dispatcher', { reason: 'no_candidates' });
      return { result: 'no_driver' };
    }
    return { result: 'skipped' };
  });
}

interface Candidate {
  id: string;
  etaS: number;
}

async function candidates(
  ride: {
    offers: { driver: unknown; sentAt?: Date | null }[];
    dispatchStartedAt?: Date | null;
  },
  origin: LatLng,
): Promise<Candidate[]> {
  const settings = await getSettings();
  const since = ride.dispatchStartedAt ?? new Date(0);
  const already = new Set(
    ride.offers.filter((o) => o.sentAt && o.sentAt >= since).map((o) => String(o.driver)),
  );
  const onShift = (await Shift.distinct('driver', { open: true })).filter(
    (id) => !already.has(String(id)),
  );
  if (!onShift.length) return [];

  const fresh = new Date(Date.now() - settings.gpsStaleS * 1000);
  let found: { id: string; lat: number; lng: number }[] = [];
  for (const radius of settings.radiiM) {
    const drivers = await Driver.find({
      _id: { $in: onShift },
      active: true,
      'live.status': 'available',
      'live.updatedAt': { $gte: fresh },
      'live.location': {
        $near: {
          $geometry: { type: 'Point', coordinates: [origin.lng, origin.lat] },
          $maxDistance: radius,
        },
      },
    })
      .limit(settings.maxCandidates)
      .select('live.location');
    if (drivers.length) {
      found = drivers.map((d) => {
        const [lng, lat] = d.live.location!.coordinates;
        return { id: d.id as string, lat: lat!, lng: lng! };
      });
      break;
    }
  }
  if (!found.length) return [];

  // Por distancia (ya vienen así de $near), con una llegada estimada en línea recta
  const byDistance = found.map((d) => ({
    id: d.id,
    etaS: Math.round((distanceMeters(d, origin) * 1.4) / ((CITY_KMH * 1000) / 3600)),
  }));
  if (!routing || found.length === 1) {
    if (routing && found.length === 1) {
      const leg = await routing.route(found[0]!, origin).catch(() => null);
      if (leg) return [{ id: found[0]!.id, etaS: leg.durationS }];
    }
    return byDistance;
  }

  // Reordenar por tiempo real de llegada: una sola llamada de matriz (N orígenes → 1 destino)
  try {
    const legs = await routing.matrix(found, origin);
    const routed = found
      .map((d, i) => ({ id: d.id, etaS: legs[i]?.durationS }))
      .filter((c): c is Candidate => c.etaS !== undefined)
      .sort((a, b) => a.etaS - b.etaS);
    // Los que Google no pudo calcular van al final, por distancia
    const rest = byDistance.filter((b) => !routed.some((r) => r.id === b.id));
    return [...routed, ...rest];
  } catch (err) {
    log?.warn({ err }, 'matriz de rutas falló; se ordena por distancia');
    return byDistance;
  }
}
