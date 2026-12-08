/**
 * Simulador de flota: conductores falsos que mandan GPS y contestan ofertas, para probar el
 * panel y (en la Fase 4) el Dispatcher sin salir a la calle. Corre en el servidor, dentro del
 * contenedor de la API (usa la API real por localhost):
 *
 *   docker compose exec radiotaxi.api npm run simulate                # 5 conductores
 *   docker compose exec radiotaxi.api npm run simulate -- --drivers 3 --accept 0.5
 *   docker compose exec radiotaxi.api npm run simulate -- --remove    # los da de baja
 *
 * Opciones:
 *   --drivers N   cuántos conductores (máx. 20). Se llaman "Simulado 01", "Simulado 02"...
 *   --accept P    probabilidad de aceptar una oferta (0 a 1, default 0.8)
 *   --speed S     segundos entre cada paso del viaje (default 15)
 *   --remove      cierra sus turnos, los desactiva y termina
 *
 * Ctrl+C los deja "No disponible". Usan teléfonos 55000000NN y unidades S01, S02...
 */
import mongoose from 'mongoose';
import { parseArgs } from 'node:util';
import { randomInt } from 'node:crypto';
import { io, type Socket } from 'socket.io-client';
import {
  DRIVER_EVENTS,
  LOCATION_EVENT,
  NEXT_DRIVER_STEP,
  SOCKET_PATH,
  type DriverMeView,
} from '@radiotaxi/shared';
import { loadConfig } from '../src/config.js';
import { hashSecret } from '../src/lib/password.js';
import { Driver, Shift, Vehicle, getSettings } from '../src/models/index.js';

const { values: opts } = parseArgs({
  options: {
    drivers: { type: 'string', default: '5' },
    accept: { type: 'string', default: '0.8' },
    speed: { type: 'string', default: '15' },
    remove: { type: 'boolean', default: false },
  },
});
const COUNT = Math.min(20, Math.max(1, Number(opts.drivers) || 5));
const ACCEPT = Math.min(1, Math.max(0, Number(opts.accept)));
const STEP_S = Math.max(3, Number(opts.speed) || 15);
const PIN = '0000';

const config = loadConfig();
const BASE = `http://127.0.0.1:${config.PORT}`;
await mongoose.connect(config.MONGODB_URI);

const pad = (n: number) => String(n).padStart(2, '0');
const phoneOf = (i: number) => `55000000${pad(i)}`;
const log = (who: string, msg: string) =>
  console.log(`${new Date().toLocaleTimeString('es-MX')} ${who}: ${msg}`);

// ── Baja ────────────────────────────────────────────────────────────────────
if (opts.remove) {
  const drivers = await Driver.find({ phone: /^55000000\d\d$/, name: /^Simulado/ });
  const ids = drivers.map((d) => d._id);
  await Shift.updateMany(
    { driver: { $in: ids }, open: true },
    { open: false, endedAt: new Date() },
  );
  await Driver.updateMany({ _id: { $in: ids } }, { active: false, 'live.status': 'offline' });
  await Vehicle.updateMany({ plate: /^SIM\d{3}$/ }, { active: false });
  console.log(`${drivers.length} conductores simulados dados de baja.`);
  await mongoose.disconnect();
  process.exit(0);
}

// ── Alta (idempotente) ──────────────────────────────────────────────────────
const settings = await getSettings();
const b = settings.serviceBounds;
// Zona de servicio, o Pachuca si no está configurada
const bounds =
  b?.south != null && b.north != null && b.west != null && b.east != null
    ? { south: b.south, north: b.north, west: b.west, east: b.east }
    : { south: 20.05, north: 20.15, west: -98.8, east: -98.68 };

const pinHash = await hashSecret(PIN);
for (let i = 1; i <= COUNT; i++) {
  const driver = await Driver.findOneAndUpdate(
    { phone: phoneOf(i) },
    { $set: { active: true, pinHash }, $setOnInsert: { name: `Simulado ${pad(i)}` } },
    { upsert: true, returnDocument: 'after' },
  );
  const vehicle = await Vehicle.findOneAndUpdate(
    { plate: `SIM${String(i).padStart(3, '0')}` },
    {
      $set: { active: true },
      $setOnInsert: { unitNumber: `S${pad(i)}`, model: 'Simulado', color: 'Gris' },
    },
    { upsert: true, returnDocument: 'after' },
  );
  const open = await Shift.findOne({ driver: driver._id, open: true });
  if (!open && !(await Shift.exists({ vehicle: vehicle._id, open: true }))) {
    await Shift.create({ driver: driver._id, vehicle: vehicle._id });
  }
}

// ── Cada conductor ──────────────────────────────────────────────────────────
interface Sim {
  name: string;
  token: string;
  socket: Socket;
  lat: number;
  lng: number;
  /** Hacia dónde va (cliente o destino), si tiene viaje. */
  target: { lat: number; lng: number } | null;
  busy: boolean;
}

async function call<T>(sim: Pick<Sim, 'token'>, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}/api/v1${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      authorization: `Bearer ${sim.token}`,
      ...(body !== undefined && { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? res.statusText);
  return data as T;
}

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));

/** Avanza hacia el objetivo (~150 m por paso) o da vueltas al azar dentro de la zona. */
function move(sim: Sim) {
  if (sim.target) {
    const dLat = sim.target.lat - sim.lat;
    const dLng = sim.target.lng - sim.lng;
    const dist = Math.hypot(dLat, dLng);
    const stepDeg = 0.0015;
    if (dist <= stepDeg) Object.assign(sim, sim.target);
    else {
      sim.lat += (dLat / dist) * stepDeg;
      sim.lng += (dLng / dist) * stepDeg;
    }
  } else {
    sim.lat = Math.min(bounds.north, Math.max(bounds.south, sim.lat + rand(-0.0008, 0.0008)));
    sim.lng = Math.min(bounds.east, Math.max(bounds.west, sim.lng + rand(-0.0008, 0.0008)));
  }
}

async function handleState(sim: Sim) {
  if (sim.busy) return;
  sim.busy = true;
  try {
    let me = await call<DriverMeView>(sim, '/driver/me');
    if (me.offer) {
      const offer = me.offer;
      await sleep(rand(2, Math.min(8, offer.remainingS - 2)));
      const accept = Math.random() < ACCEPT;
      try {
        me = await call<DriverMeView>(sim, `/driver/me/offers/${offer.rideId}`, { accept });
        log(
          sim.name,
          `${accept ? 'aceptó' : 'rechazó'} el viaje a ${offer.origin.text ?? 'ubicación'}`,
        );
      } catch (err) {
        log(sim.name, `no pudo contestar: ${(err as Error).message}`);
      }
    }
    // Recorre el viaje paso a paso
    while (me.ride) {
      const ride = me.ride;
      const next = NEXT_DRIVER_STEP[ride.status];
      if (!next) break;
      const goal = ride.status === 'in_progress' ? ride.destination : ride.origin;
      sim.target =
        goal?.lat !== undefined && goal.lng !== undefined ? { lat: goal.lat, lng: goal.lng } : null;
      await sleep(STEP_S);
      me = await call<DriverMeView>(sim, `/driver/me/rides/${ride.id}/status`, {
        to: next.to,
        ...(next.to === 'completed' && { fareFinal: ride.fareEstimate ?? randomInt(50, 150) }),
      });
      log(sim.name, next.label.toLowerCase());
    }
    sim.target = null;
  } catch (err) {
    log(sim.name, `error: ${(err as Error).message}`);
  } finally {
    sim.busy = false;
  }
}

const sims: Sim[] = [];
for (let i = 1; i <= COUNT; i++) {
  const name = `Simulado ${pad(i)}`;
  const login = await fetch(`${BASE}/api/v1/auth/driver-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ phone: phoneOf(i), pin: PIN }),
  });
  if (!login.ok) throw new Error(`${name}: no pudo iniciar sesión (${login.status})`);
  const { token } = (await login.json()) as { token: string };

  const socket = io(BASE, { path: SOCKET_PATH, auth: { token }, transports: ['websocket'] });
  const sim: Sim = {
    name,
    token,
    socket,
    lat: rand(bounds.south, bounds.north),
    lng: rand(bounds.west, bounds.east),
    target: null,
    busy: false,
  };
  sims.push(sim);

  socket.on(DRIVER_EVENTS.offerNew, () => {
    log(name, 'recibió una oferta');
    void handleState(sim);
  });
  socket.on('connect_error', (err) => log(name, `sin conexión: ${err.message}`));

  await call(sim, '/driver/me/availability', { available: true });
  void handleState(sim); // por si ya tenía oferta o viaje
}
console.log(
  `${COUNT} conductores simulados disponibles (acepta ${Math.round(ACCEPT * 100)} % de las ofertas). Ctrl+C para terminar.`,
);

const gps = setInterval(() => {
  for (const sim of sims) {
    move(sim);
    if (sim.socket.connected) {
      sim.socket.emit(LOCATION_EVENT, { lat: sim.lat, lng: sim.lng, accuracy: 10 });
    }
  }
}, 5_000);

async function shutdown() {
  clearInterval(gps);
  for (const sim of sims) {
    await call(sim, '/driver/me/availability', { available: false }).catch(() => {});
    sim.socket.close();
  }
  await mongoose.disconnect();
  console.log('Conductores simulados: No disponible.');
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
