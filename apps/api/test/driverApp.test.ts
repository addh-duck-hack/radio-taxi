import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import {
  DRIVER_EVENTS,
  SOCKET_PATH,
  type DriverMeView,
  type DriverStatus,
} from '@radiotaxi/shared';
import { hashSecret } from '../src/lib/password.js';
import { Customer, Driver, Ride, Shift, Vehicle } from '../src/models/index.js';
import { expireOffers } from '../src/rides/lifecycle.js';
import { buildApp } from '../src/app.js';
import { bearer, startTestApp, stopTestApp, type TestContext } from './setup.js';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await startTestApp();
});
afterAll(async () => {
  await stopTestApp(ctx);
});

let seq = 0;
interface TestDriver {
  id: string;
  token: string;
  vehicleId?: string;
}

async function makeDriver({
  shift = true,
  status = 'offline' as DriverStatus,
} = {}): Promise<TestDriver> {
  seq++;
  const driver = await Driver.create({
    name: `Conductor ${seq}`,
    phone: `55990000${String(seq).padStart(2, '0')}`,
    pinHash: await hashSecret('1234'),
    live: { status },
  });
  let vehicleId: string | undefined;
  if (shift) {
    const vehicle = await Vehicle.create({
      plate: `TST${String(seq).padStart(4, '0')}`,
      unitNumber: `T${seq}`,
      model: 'Nissan Versa',
      color: 'Blanco',
    });
    await Shift.create({ driver: driver._id, vehicle: vehicle._id });
    vehicleId = vehicle.id;
  }
  return { id: driver.id, token: ctx.app.jwt.sign({ sub: driver.id, role: 'driver' }), vehicleId };
}

async function makeRide(status: 'pending_review' | 'no_driver' = 'pending_review') {
  const customer = await Customer.create({ waId: `52155000099${seq++}`, name: 'Ana' });
  const ride = await Ride.create({
    customer: customer._id,
    origin: {
      text: 'Av. Juárez 10, Pachuca',
      references: 'Portón azul',
      location: { type: 'Point', coordinates: [-98.73, 20.12] },
    },
    destination: {
      text: 'Galerías Pachuca',
      location: { type: 'Point', coordinates: [-98.77, 20.09] },
    },
    fareEstimate: 95,
    distanceM: 4200,
    paymentMethod: 'cash',
    status,
  });
  return ride.id as string;
}

const req = (token: string) => ({
  get: (url: string) =>
    ctx.app.inject({ method: 'GET', url: `/api/v1${url}`, headers: bearer(token) }),
  post: (url: string, payload: object = {}) =>
    ctx.app.inject({ method: 'POST', url: `/api/v1${url}`, headers: bearer(token), payload }),
});
const me = async (d: TestDriver) => (await req(d.token).get('/driver/me')).json() as DriverMeView;
const driverStatus = async (d: TestDriver) => (await Driver.findById(d.id))!.live.status;

describe('disponibilidad del conductor', () => {
  it('sin turno abierto no puede ponerse disponible', async () => {
    const d = await makeDriver({ shift: false });
    const res = await req(d.token).post('/driver/me/availability', { available: true });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/unidad asignada/);
  });

  it('con turno se pone disponible y luego no disponible', async () => {
    const d = await makeDriver();
    let res = await req(d.token).post('/driver/me/availability', { available: true });
    expect(res.statusCode).toBe(200);
    const view = res.json() as DriverMeView;
    expect(view.driver.status).toBe('available');
    expect(view.vehicle?.unitNumber).toMatch(/^T/);

    res = await req(d.token).post('/driver/me/availability', { available: false });
    expect(res.json().driver.status).toBe('offline');
  });

  it('una operadora no puede usar las rutas del conductor', async () => {
    const res = await req(ctx.operatorToken).get('/driver/me');
    expect(res.statusCode).toBe(403);
  });
});

describe('oferta manual y viaje completo', () => {
  let d: TestDriver;
  let rideId: string;
  beforeEach(async () => {
    d = await makeDriver({ status: 'available' });
    rideId = await makeRide();
  });

  it('la operadora ofrece, el conductor acepta y recorre todos los estados', async () => {
    const offer = await req(ctx.operatorToken).post(`/rides/${rideId}/offer`, { driverId: d.id });
    expect(offer.statusCode).toBe(200);
    expect(offer.json().status).toBe('dispatching');
    expect(await driverStatus(d)).toBe('offered');

    const pending = await me(d);
    expect(pending.offer?.rideId).toBe(rideId);
    expect(pending.offer?.origin).toMatchObject({ text: 'Av. Juárez 10, Pachuca', lat: 20.12 });
    expect(pending.offer?.paymentLabel).toBe('Efectivo');
    expect(pending.offer?.timeoutS).toBe(45);

    let res = await req(d.token).post(`/driver/me/offers/${rideId}`, { accept: true });
    expect(res.statusCode).toBe(200);
    let view = res.json() as DriverMeView;
    expect(view.offer).toBeNull();
    expect(view.ride).toMatchObject({ id: rideId, status: 'assigned' });
    expect(view.ride?.customer).toEqual({ name: 'Ana', phone: expect.stringMatching(/^\+52/) });
    expect(view.driver.status).toBe('en_route');

    let ride = await Ride.findById(rideId);
    expect(String(ride!.driver)).toBe(d.id);
    expect(String(ride!.vehicle)).toBe(d.vehicleId);
    expect(ride!.offers[0]!.response).toBe('accepted');

    // No se puede desconectar con un viaje
    res = await req(d.token).post('/driver/me/availability', { available: false });
    expect(res.statusCode).toBe(409);

    for (const to of ['driver_arriving', 'arrived', 'in_progress'] as const) {
      res = await req(d.token).post(`/driver/me/rides/${rideId}/status`, { to });
      expect(res.statusCode).toBe(200);
      expect(res.json().ride.status).toBe(to);
    }
    expect(await driverStatus(d)).toBe('on_trip');

    // Reintento de la misma acción (sin señal): no falla
    res = await req(d.token).post(`/driver/me/rides/${rideId}/status`, { to: 'in_progress' });
    expect(res.statusCode).toBe(200);

    // Terminar exige el monto
    res = await req(d.token).post(`/driver/me/rides/${rideId}/status`, { to: 'completed' });
    expect(res.statusCode).toBe(400);
    res = await req(d.token).post(`/driver/me/rides/${rideId}/status`, {
      to: 'completed',
      fareFinal: 110,
    });
    view = res.json();
    expect(view.ride).toBeNull();
    expect(view.driver.status).toBe('available');

    ride = await Ride.findById(rideId);
    expect(ride!.status).toBe('completed');
    expect(ride!.fareFinal).toBe(110);
    expect([...ride!.statusTimes.keys()]).toEqual(
      expect.arrayContaining([
        'assigned',
        'driver_arriving',
        'arrived',
        'in_progress',
        'completed',
      ]),
    );
  });

  it('no se puede saltar pasos', async () => {
    await req(ctx.operatorToken).post(`/rides/${rideId}/offer`, { driverId: d.id });
    await req(d.token).post(`/driver/me/offers/${rideId}`, { accept: true });
    const res = await req(d.token).post(`/driver/me/rides/${rideId}/status`, { to: 'in_progress' });
    expect(res.statusCode).toBe(409);
  });

  it('otro conductor no puede mover el viaje', async () => {
    const other = await makeDriver({ status: 'available' });
    await req(ctx.operatorToken).post(`/rides/${rideId}/offer`, { driverId: d.id });
    await req(d.token).post(`/driver/me/offers/${rideId}`, { accept: true });
    const res = await req(other.token).post(`/driver/me/rides/${rideId}/status`, {
      to: 'driver_arriving',
    });
    expect(res.statusCode).toBe(404);
  });

  it('si rechaza, el conductor queda libre y se puede ofrecer a otro', async () => {
    await req(ctx.operatorToken).post(`/rides/${rideId}/offer`, { driverId: d.id });
    const res = await req(d.token).post(`/driver/me/offers/${rideId}`, { accept: false });
    expect(res.json().offer).toBeNull();
    expect(await driverStatus(d)).toBe('available');

    const other = await makeDriver({ status: 'available' });
    const again = await req(ctx.operatorToken).post(`/rides/${rideId}/offer`, {
      driverId: other.id,
    });
    expect(again.statusCode).toBe(200);
    const ride = await Ride.findById(rideId);
    expect(ride!.offers.map((o) => o.response)).toEqual(['rejected', undefined]);
  });

  it('solo una oferta pendiente por viaje y solo a conductores disponibles', async () => {
    const other = await makeDriver({ status: 'available' });
    await req(ctx.operatorToken).post(`/rides/${rideId}/offer`, { driverId: d.id });
    let res = await req(ctx.operatorToken).post(`/rides/${rideId}/offer`, { driverId: other.id });
    expect(res.statusCode).toBe(409);
    expect(await driverStatus(other)).toBe('available'); // no queda apartado

    const offline = await makeDriver();
    const ride2 = await makeRide();
    res = await req(ctx.operatorToken).post(`/rides/${ride2}/offer`, { driverId: offline.id });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/no está disponible/);
  });

  it('la oferta vence: el conductor queda libre y ya no puede aceptar', async () => {
    await req(ctx.operatorToken).post(`/rides/${rideId}/offer`, { driverId: d.id });
    await Ride.updateOne({ _id: rideId }, { 'offers.0.expiresAt': new Date(Date.now() - 1000) });

    expect(await expireOffers()).toBeGreaterThanOrEqual(1);
    expect(await driverStatus(d)).toBe('available');
    const res = await req(d.token).post(`/driver/me/offers/${rideId}`, { accept: true });
    expect(res.statusCode).toBe(409);
    expect((await Ride.findById(rideId))!.offers[0]!.response).toBe('timeout');
  });

  it('el conductor suelta el viaje: vuelve a buscar unidad', async () => {
    await req(ctx.operatorToken).post(`/rides/${rideId}/offer`, { driverId: d.id });
    await req(d.token).post(`/driver/me/offers/${rideId}`, { accept: true });
    const res = await req(d.token).post(`/driver/me/rides/${rideId}/release`);
    expect(res.statusCode).toBe(200);
    expect(res.json().ride).toBeNull();
    expect(await driverStatus(d)).toBe('available');
    const ride = await Ride.findById(rideId);
    expect(ride!.status).toBe('dispatching');
    expect(ride!.driver).toBeUndefined();
  });

  it('la operadora cancela: se retira la oferta pendiente', async () => {
    await req(ctx.operatorToken).post(`/rides/${rideId}/offer`, { driverId: d.id });
    const res = await req(ctx.operatorToken).post(`/rides/${rideId}/cancel`);
    expect(res.json().status).toBe('cancelled');
    expect(await driverStatus(d)).toBe('available');
    expect((await me(d)).offer).toBeNull();
    expect((await Ride.findById(rideId))!.offers[0]!.response).toBe('cancelled');
  });

  it('la operadora cancela un viaje asignado: el conductor queda libre', async () => {
    await req(ctx.operatorToken).post(`/rides/${rideId}/offer`, { driverId: d.id });
    await req(d.token).post(`/driver/me/offers/${rideId}`, { accept: true });
    await req(ctx.operatorToken).post(`/rides/${rideId}/cancel`);
    expect(await driverStatus(d)).toBe('available');
    expect((await me(d)).ride).toBeNull();
  });

  it('el panel lista los viajes abiertos con conductor y unidad', async () => {
    await req(ctx.operatorToken).post(`/rides/${rideId}/offer`, { driverId: d.id });
    await req(d.token).post(`/driver/me/offers/${rideId}`, { accept: true });
    const list = (await req(ctx.operatorToken).get('/rides')).json();
    const row = list.find((r: { id: string }) => r.id === rideId);
    expect(row.status).toBe('assigned');
    expect(row.driver.name).toMatch(/Conductor/);
    expect(row.vehicle.unitNumber).toMatch(/^T/);
    expect(row.customer.name).toBe('Ana');
    expect(row.events).toBeUndefined();
  });
});

describe('Socket.IO', () => {
  let url: string;
  const sockets: Socket[] = [];
  beforeAll(async () => {
    await ctx.app.listen({ port: 0, host: '127.0.0.1' });
    url = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
  });
  afterAll(() => sockets.forEach((s) => s.close()));

  const open = (token: string) =>
    new Promise<Socket>((resolve, reject) => {
      const s = connect(url, { path: SOCKET_PATH, auth: { token }, transports: ['websocket'] });
      sockets.push(s);
      s.on('connect', () => resolve(s));
      s.on('connect_error', reject);
    });

  it('rechaza conexiones sin token válido', async () => {
    await expect(open('basura')).rejects.toThrow(/No autenticado/);
  });

  it('guarda la ubicación del conductor disponible y la ignora si está desconectado', async () => {
    const d = await makeDriver({ status: 'available' });
    const s = await open(d.token);
    const ack = await s.emitWithAck('location', { lat: 20.1, lng: -98.75, heading: 90 });
    expect(ack).toEqual({ ok: true });
    const driver = await Driver.findById(d.id);
    expect(driver!.live.location?.coordinates).toEqual([-98.75, 20.1]);
    expect(driver!.live.updatedAt).toBeInstanceOf(Date);

    const off = await makeDriver();
    const s2 = await open(off.token);
    expect(await s2.emitWithAck('location', { lat: 20.1, lng: -98.75 })).toEqual({ ok: false });
    expect(await s2.emitWithAck('location', { lat: 200 })).toMatchObject({ ok: false });
  });

  it('el conductor recibe la oferta y el panel el cambio del viaje', async () => {
    const d = await makeDriver({ status: 'available' });
    const rideId = await makeRide();
    const driverSocket = await open(d.token);
    const panelSocket = await open(ctx.operatorToken);
    const gotOffer = new Promise((r) => driverSocket.once(DRIVER_EVENTS.offerNew, r));
    const gotUpdate = new Promise((r) => panelSocket.once('ride:updated', r));

    await req(ctx.operatorToken).post(`/rides/${rideId}/offer`, { driverId: d.id });
    expect(await gotOffer).toEqual({ rideId });
    expect(await gotUpdate).toMatchObject({ rideId, status: 'dispatching' });
  });
});

describe('sesión del conductor', () => {
  it('un conductor desactivado queda fuera aunque su token siga vigente', async () => {
    const d = await makeDriver({ status: 'available' });
    await Driver.updateOne({ _id: d.id }, { active: false });
    const res = await req(d.token).post('/driver/me/availability', { available: false });
    expect(res.statusCode).toBe(401);
  });
});

// Al final del archivo: otra instancia de la API toma el emisor global de Socket.IO
describe('reinicio de la API', () => {
  it('el conductor se reconecta solo (no queda desconectado "por el servidor")', async () => {
    const cfg = { JWT_SECRET: 'test-secret-de-al-menos-16', PANEL_ORIGIN: 'http://localhost' };
    let api = await buildApp(cfg, false);
    await api.listen({ port: 0, host: '127.0.0.1' });
    const port = (api.server.address() as AddressInfo).port;

    const d = await makeDriver({ status: 'available' });
    const s = connect(`http://127.0.0.1:${port}`, {
      path: SOCKET_PATH,
      auth: { token: d.token },
      transports: ['websocket'],
      reconnectionDelay: 100,
      reconnectionDelayMax: 200,
    });
    await new Promise<void>((r) => s.once('connect', () => r()));

    const reason = new Promise((r) => s.once('disconnect', r));
    await api.close();
    expect(await reason).not.toBe('io server disconnect');

    api = await buildApp(cfg, false);
    await api.listen({ port, host: '127.0.0.1' });
    await new Promise<void>((r) => s.once('connect', () => r()));
    expect(s.connected).toBe(true);

    s.close();
    await api.close();
  });
});
