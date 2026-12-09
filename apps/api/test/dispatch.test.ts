import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DriverStatus } from '@radiotaxi/shared';
import { hashSecret } from '../src/lib/password.js';
import { Customer, Driver, Ride, Settings, Shift, Vehicle } from '../src/models/index.js';
import { configureDispatcher, dispatchNext, startDispatch } from '../src/dispatch/dispatcher.js';
import { expireOffers } from '../src/rides/lifecycle.js';
import { updateDriverLocation } from '../src/drivers/location.js';
import { configureNotifier, flushNotifications } from '../src/notify/customer.js';
import { handleIncomingMessage } from '../src/bot/engine.js';
import { MemorySessionStore } from '../src/bot/session.js';
import type { OutgoingMessage } from '../src/whatsapp/client.js';
import type { RoutingProvider } from '../src/routing/types.js';
import { bearer, startTestApp, stopTestApp, type TestContext } from './setup.js';

let ctx: TestContext;
/** Mensajes que el cliente recibió por WhatsApp. */
let outbox: { to: string; msg: OutgoingMessage }[] = [];
const sender = { send: async (to: string, msg: OutgoingMessage) => void outbox.push({ to, msg }) };

beforeAll(async () => {
  ctx = await startTestApp();
  configureNotifier({ sender });
});
afterAll(async () => {
  configureNotifier({ sender: null });
  await stopTestApp(ctx);
});
beforeEach(async () => {
  await Promise.all([
    Driver.deleteMany({}),
    Shift.deleteMany({}),
    Vehicle.deleteMany({}),
    Ride.deleteMany({}),
    Customer.deleteMany({}),
    Settings.deleteMany({}),
  ]);
  configureDispatcher({ routing: null });
  outbox = [];
});

// Punto de recogida en Pachuca; 0.01° de latitud ≈ 1.1 km
const ORIGIN = { lat: 20.12, lng: -98.73 };
const north = (km: number) => ({ lat: ORIGIN.lat + km / 111, lng: ORIGIN.lng });

let seq = 0;
async function driverAt(
  pos: { lat: number; lng: number },
  { status = 'available' as DriverStatus, shift = true, gpsAgeS = 5 } = {},
) {
  seq++;
  const d = await Driver.create({
    name: `Conductor ${seq}`,
    phone: `55880000${String(seq).padStart(2, '0')}`,
    pinHash: await hashSecret('1234'),
    live: {
      status,
      location: { type: 'Point', coordinates: [pos.lng, pos.lat] },
      updatedAt: new Date(Date.now() - gpsAgeS * 1000),
    },
  });
  if (shift) {
    const v = await Vehicle.create({
      plate: `DSP${String(seq).padStart(4, '0')}`,
      unitNumber: String(seq),
      model: 'Nissan Versa',
      color: 'Blanco',
    });
    await Shift.create({ driver: d._id, vehicle: v._id });
  }
  return { id: d.id as string, token: ctx.app.jwt.sign({ sub: d.id, role: 'driver' }) };
}

async function makeRide() {
  const customer = await Customer.create({ waId: `52177100000${seq++}`, name: 'Ana' });
  const ride = await Ride.create({
    customer: customer._id,
    origin: {
      text: 'Av. Juárez 10',
      location: { type: 'Point', coordinates: [ORIGIN.lng, ORIGIN.lat] },
    },
    fareEstimate: 95,
    status: 'pending_review',
  });
  return { rideId: ride.id as string, waId: customer.waId };
}

const pendingDriver = async (rideId: string) =>
  String((await Ride.findById(rideId))!.offers.find((o) => !o.response)?.driver ?? '');
const post = (token: string, url: string, payload: object = {}) =>
  ctx.app.inject({ method: 'POST', url: `/api/v1${url}`, headers: bearer(token), payload });
const bodies = () => outbox.map((o) => ('body' in o.msg ? o.msg.body : ''));
/** Espera a que el Dispatcher (que corre sin bloquear) termine lo pendiente. */
const settle = async (rideId: string) => {
  await dispatchNext(rideId);
  await flushNotifications();
};

describe('Dispatcher: candidatos', () => {
  it('ofrece a la unidad disponible más cercana e ignora GPS viejo, desconectados y sin turno', async () => {
    const near = await driverAt(north(0.8));
    await driverAt(north(0.3), { gpsAgeS: 120 }); // GPS viejo
    await driverAt(north(0.2), { status: 'offline' });
    await driverAt(north(0.1), { shift: false });
    await driverAt(north(1.5));
    const { rideId } = await makeRide();

    const result = await startDispatch(rideId, 'user:test');
    expect(result).toMatchObject({ result: 'offered', driverId: near.id });
    const ride = await Ride.findById(rideId);
    expect(ride!.status).toBe('dispatching');
    expect(ride!.autoDispatch).toBe(true);
    expect(ride!.offers[0]!.etaS).toBeGreaterThan(0);
    expect((await Driver.findById(near.id))!.live.status).toBe('offered');
  });

  it('agranda el radio si no hay nadie cerca', async () => {
    const far = await driverAt(north(4)); // fuera de 2 km, dentro de 5 km
    await driverAt(north(30)); // fuera de 10 km
    const { rideId } = await makeRide();
    expect(await startDispatch(rideId, 'system')).toMatchObject({ driverId: far.id });
  });

  it('reordena por tiempo real de llegada si hay matriz de rutas', async () => {
    const close = await driverAt(north(0.5));
    const fast = await driverAt(north(1.5));
    const routing: RoutingProvider = {
      route: async () => null,
      // El más cercano en línea recta tarda más (río, sentido de las calles…)
      matrix: async (origins) =>
        origins.map((o) => ({ distanceM: 0, durationS: o.lat > north(1).lat ? 120 : 600 })),
    };
    configureDispatcher({ routing });
    const { rideId } = await makeRide();
    expect(await startDispatch(rideId, 'system')).toMatchObject({ driverId: fast.id, etaS: 120 });
    expect(close.id).not.toBe(fast.id);
  });
});

describe('Dispatcher: rechazos, vencimientos y sin unidad', () => {
  it('si rechaza pasa al siguiente; si no contesta, al otro; sin más → no_driver y aviso', async () => {
    const a = await driverAt(north(0.3));
    const b = await driverAt(north(0.6));
    const c = await driverAt(north(0.9));
    const { rideId, waId } = await makeRide();
    await startDispatch(rideId, 'system');
    expect(await pendingDriver(rideId)).toBe(a.id);

    await post(a.token, `/driver/me/offers/${rideId}`, { accept: false });
    await settle(rideId);
    expect(await pendingDriver(rideId)).toBe(b.id);

    await Ride.updateOne(
      { _id: rideId, 'offers.driver': b.id },
      { 'offers.$.expiresAt': new Date(Date.now() - 1000) },
    );
    await expireOffers();
    await settle(rideId);
    expect(await pendingDriver(rideId)).toBe(c.id);

    await post(c.token, `/driver/me/offers/${rideId}`, { accept: false });
    await settle(rideId);
    const ride = await Ride.findById(rideId);
    expect(ride!.status).toBe('no_driver');
    expect(ride!.offers.map((o) => o.response)).toEqual(['rejected', 'timeout', 'rejected']);
    expect(outbox.at(-1)!.to).toBe(waId);
    expect(bodies().at(-1)).toContain('no hay unidades disponibles');

    // Reintentar desde el panel: vuelve a considerar a todos
    const retry = await post(ctx.operatorToken, `/rides/${rideId}/dispatch`);
    expect(retry.json()).toMatchObject({
      status: 'dispatching',
      result: 'offered',
      driverId: a.id,
    });
  });

  it('sin nadie disponible pasa directo a no_driver', async () => {
    const { rideId } = await makeRide();
    expect(await startDispatch(rideId, 'system')).toEqual({ result: 'no_driver' });
    expect((await Ride.findById(rideId))!.status).toBe('no_driver');
  });

  it('una oferta hecha a mano por la operadora no sigue sola si la rechazan', async () => {
    const a = await driverAt(north(0.3));
    await driverAt(north(0.6));
    const { rideId } = await makeRide();
    await post(ctx.operatorToken, `/rides/${rideId}/offer`, { driverId: a.id });
    await post(a.token, `/driver/me/offers/${rideId}`, { accept: false });
    await settle(rideId);
    const ride = await Ride.findById(rideId);
    expect(ride!.status).toBe('dispatching');
    expect(ride!.offers.some((o) => !o.response)).toBe(false);
  });

  it('dos despachos al mismo tiempo dejan una sola oferta', async () => {
    await driverAt(north(0.3));
    await driverAt(north(0.6));
    const { rideId } = await makeRide();
    await Ride.updateOne(
      { _id: rideId },
      { status: 'dispatching', autoDispatch: true, dispatchStartedAt: new Date() },
    );
    await Promise.all([dispatchNext(rideId), dispatchNext(rideId), dispatchNext(rideId)]);
    const ride = await Ride.findById(rideId);
    expect(ride!.offers).toHaveLength(1);
    expect(await Driver.countDocuments({ 'live.status': 'offered' })).toBe(1);
  });

  it('aceptar y cancelar al mismo tiempo: gana uno y el conductor no queda colgado', async () => {
    const a = await driverAt(north(0.3));
    const { rideId } = await makeRide();
    await startDispatch(rideId, 'system');
    const [accept, cancel] = await Promise.all([
      post(a.token, `/driver/me/offers/${rideId}`, { accept: true }),
      post(ctx.operatorToken, `/rides/${rideId}/cancel`),
    ]);
    const ride = await Ride.findById(rideId);
    const status = (await Driver.findById(a.id))!.live.status;
    if (ride!.status === 'cancelled') {
      expect(status).toBe('available');
      expect(cancel.statusCode).toBe(200);
    } else {
      expect(ride!.status).toBe('assigned');
      expect(accept.statusCode).toBe(200);
      expect(status).toBe('en_route');
    }
  });
});

describe('avisos al cliente', () => {
  it('asignado, cerca (una vez), llegó, terminado con calificación', async () => {
    const a = await driverAt(north(2));
    const { rideId, waId } = await makeRide();
    await startDispatch(rideId, 'system');
    await post(a.token, `/driver/me/offers/${rideId}`, { accept: true });
    await flushNotifications();
    expect(bodies().at(-1)).toMatch(
      /Su taxi va en camino[\s\S]*#\d+[\s\S]*DSP\d{4}[\s\S]*Conductor \d+[\s\S]*\d+ min/,
    );

    await post(a.token, `/driver/me/rides/${rideId}/status`, { to: 'driver_arriving' });
    await updateDriverLocation(a.id, north(1)); // aún lejos
    await updateDriverLocation(a.id, north(0.3)); // a 300 m
    await updateDriverLocation(a.id, north(0.1)); // ya avisado
    await flushNotifications();
    expect(bodies().filter((b) => b.includes('por llegar'))).toHaveLength(1);

    await post(a.token, `/driver/me/rides/${rideId}/status`, { to: 'arrived' });
    await flushNotifications();
    expect(bodies().at(-1)).toMatch(/Su taxi llegó/);

    await post(a.token, `/driver/me/rides/${rideId}/status`, { to: 'in_progress' });
    await post(a.token, `/driver/me/rides/${rideId}/status`, { to: 'completed', fareFinal: 110 });
    await flushNotifications();
    const done = outbox.at(-1)!.msg;
    expect(done.type).toBe('list');
    if (done.type !== 'list') return;
    expect(done.body).toContain('$110');
    expect(done.rows).toHaveLength(5);
    expect(done.rows[0]!.id).toBe(`rate:${rideId}:5`);

    // El cliente elige 4 estrellas
    const deps = { sessions: new MemorySessionStore(), sender, routing: null, geocoder: null };
    const rate = (id: string, n: string) =>
      handleIncomingMessage(
        {
          id,
          from: waId,
          timestamp: Date.now(),
          content: { kind: 'reply', id: `rate:${rideId}:${n}`, title: n },
          raw: {},
        },
        deps,
      );
    await rate('wamid.rate.1', '4');
    await rate('wamid.rate.2', '1'); // solo cuenta la primera
    expect((await Ride.findById(rideId))!.rating).toBe(4);
    expect(bodies().at(-1)).toContain('Gracias por su calificación');
  });

  it('el conductor suelta el viaje: se avisa al cliente y se busca otro sin él', async () => {
    const a = await driverAt(north(0.3));
    const b = await driverAt(north(0.6));
    const { rideId } = await makeRide();
    await startDispatch(rideId, 'system');
    await post(a.token, `/driver/me/offers/${rideId}`, { accept: true });
    await post(a.token, `/driver/me/rides/${rideId}/release`);
    await settle(rideId);
    expect(bodies().at(-1)).toContain('imprevisto');
    expect(await pendingDriver(rideId)).toBe(b.id);
  });

  it('la central cancela: se avisa al cliente', async () => {
    const { rideId } = await makeRide();
    await post(ctx.operatorToken, `/rides/${rideId}/cancel`);
    await flushNotifications();
    expect(bodies()).toEqual([expect.stringContaining('cancelado por la central')]);
  });
});

describe('configuración del despacho', () => {
  it('el admin cambia el modo y el tiempo de oferta; la operadora solo lo ve', async () => {
    const put = (token: string, payload: object) =>
      ctx.app.inject({
        method: 'PUT',
        url: '/api/v1/settings/dispatch',
        headers: bearer(token),
        payload,
      });
    expect((await put(ctx.operatorToken, { dispatchMode: 'auto' })).statusCode).toBe(403);
    expect((await put(ctx.adminToken, { offerTimeoutS: 5 })).statusCode).toBe(400);
    const res = await put(ctx.adminToken, { dispatchMode: 'auto', offerTimeoutS: 60 });
    expect(res.json()).toEqual({ dispatchMode: 'auto', offerTimeoutS: 60 });
    const got = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/settings/dispatch',
      headers: bearer(ctx.operatorToken),
    });
    expect(got.json()).toEqual({ dispatchMode: 'auto', offerTimeoutS: 60 });
  });
});
