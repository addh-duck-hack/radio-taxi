import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DriverCandidateView } from '@radiotaxi/shared';
import { hashSecret } from '../src/lib/password.js';
import { Customer, Driver, Ride, Settings, Shift, Vehicle } from '../src/models/index.js';
import { configureDispatcher } from '../src/dispatch/dispatcher.js';
import { respondOffer } from '../src/rides/lifecycle.js';
import { editRidePlace } from '../src/rides/editPlace.js';
import { configureNotifier, flushNotifications } from '../src/notify/customer.js';
import type { OutgoingMessage } from '../src/whatsapp/client.js';
import type { LandmarkFinder, RoutingProvider } from '../src/routing/types.js';
import { bearer, startTestApp, stopTestApp, type TestContext } from './setup.js';

let ctx: TestContext;
let outbox: OutgoingMessage[] = [];
const sender = { send: async (_to: string, msg: OutgoingMessage) => void outbox.push(msg) };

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

const ORIGIN = { lat: 20.12, lng: -98.73 };
const north = (km: number) => ({ lat: ORIGIN.lat + km / 111, lng: ORIGIN.lng });

let seq = 0;
async function driverAt(pos: { lat: number; lng: number }, { gpsAgeS = 5 } = {}) {
  seq++;
  const d = await Driver.create({
    name: `Conductor ${seq}`,
    phone: `55770000${String(seq).padStart(2, '0')}`,
    pinHash: await hashSecret('1234'),
    live: {
      status: 'available',
      location: { type: 'Point', coordinates: [pos.lng, pos.lat] },
      updatedAt: new Date(Date.now() - gpsAgeS * 1000),
    },
  });
  const v = await Vehicle.create({
    plate: `OPR${String(seq).padStart(4, '0')}`,
    unitNumber: `U${seq}`,
    model: 'Nissan Versa',
    color: 'Blanco',
  });
  await Shift.create({ driver: d._id, vehicle: v._id });
  return d.id as string;
}

async function makeRide(extra: Record<string, unknown> = {}) {
  const customer = await Customer.create({ waId: `52177200000${seq++}`, name: 'Ana' });
  const ride = await Ride.create({
    customer: customer._id,
    origin: {
      text: 'Av. Juárez 10',
      location: { type: 'Point', coordinates: [ORIGIN.lng, ORIGIN.lat] },
      landmark: { name: 'Lugar viejo', distanceM: 50 },
    },
    fareEstimate: 95,
    status: 'pending_review',
    ...extra,
  });
  return ride.id as string;
}

const call = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
  ctx.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: bearer(ctx.operatorToken),
    ...(payload && { payload }),
  });

/** Viaje ya aceptado por un conductor (asignado). */
async function assignedRide() {
  const driverId = await driverAt(north(0.5));
  const rideId = await makeRide();
  expect((await call('POST', `/rides/${rideId}/offer`, { driverId })).statusCode).toBe(200);
  await respondOffer(rideId, driverId, true);
  await flushNotifications();
  outbox = [];
  return { rideId, driverId };
}

describe('Asignar a mano: conductores por tiempo de llegada', () => {
  it('lista solo libres con turno y GPS reciente, del más cercano al más lejano', async () => {
    const far = await driverAt(north(6));
    const near = await driverAt(north(0.4));
    await driverAt(north(0.2), { gpsAgeS: 300 }); // GPS viejo
    const rideId = await makeRide();

    const res = await call('GET', `/rides/${rideId}/candidates`);
    expect(res.statusCode).toBe(200);
    const list = res.json() as DriverCandidateView[];
    expect(list.map((c) => c.driverId)).toEqual([near, far]);
    expect(list[0]).toMatchObject({ name: expect.any(String), unitNumber: expect.any(String) });
    expect(list[0]!.etaSource).toBe('line');
    expect(list[0]!.distanceM).toBeGreaterThan(300);
  });

  it('con Google ordena por tiempo real de manejo, no por distancia', async () => {
    const near = await driverAt(north(0.4));
    const far = await driverAt(north(1.5));
    const routing: RoutingProvider = {
      route: async () => null,
      // El cercano está del otro lado de una barranca: tarda más
      matrix: async (origins) =>
        origins.map((o) => ({ distanceM: 1, durationS: o.lat < north(1).lat ? 900 : 300 })),
    };
    configureDispatcher({ routing });
    const rideId = await makeRide();

    const list = (await call('GET', `/rides/${rideId}/candidates`)).json() as DriverCandidateView[];
    expect(list.map((c) => c.driverId)).toEqual([far, near]);
    expect(list[0]).toMatchObject({ etaS: 300, etaSource: 'route' });
  });
});

describe('Reasignar', () => {
  it('le quita el viaje al conductor, lo deja libre y avisa al cliente', async () => {
    const { rideId, driverId } = await assignedRide();

    const res = await call('POST', `/rides/${rideId}/reassign`);
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('dispatching');

    const ride = await Ride.findById(rideId);
    expect(ride!.driver).toBeUndefined();
    expect(ride!.vehicle).toBeUndefined();
    expect(ride!.autoDispatch).toBe(false);
    expect((await Driver.findById(driverId))!.live.status).toBe('available');

    await flushNotifications();
    expect(outbox).toHaveLength(1);
    expect('body' in outbox[0]! && outbox[0].body).toMatch(/imprevisto/i);

    // Después se le puede ofrecer a otro
    const other = await driverAt(north(1));
    expect((await call('POST', `/rides/${rideId}/offer`, { driverId: other })).statusCode).toBe(
      200,
    );
  });

  it('no se puede si el conductor ya llegó o si nadie lo ha aceptado', async () => {
    const { rideId } = await assignedRide();
    await Ride.updateOne({ _id: rideId }, { status: 'arrived' });
    expect((await call('POST', `/rides/${rideId}/reassign`)).statusCode).toBe(409);

    const pending = await makeRide();
    expect((await call('POST', `/rides/${pending}/reassign`)).statusCode).toBe(409);
  });
});

describe('Corregir dirección en el mapa', () => {
  it('mueve el punto de recogida, cambia el texto y quita el lugar de referencia viejo', async () => {
    const rideId = await makeRide();
    const to = north(0.3);

    const res = await call('PATCH', `/rides/${rideId}/place`, {
      which: 'origin',
      ...to,
      text: 'Av. Juárez 120',
      references: 'Portón negro',
    });
    expect(res.statusCode).toBe(200);
    const ride = await Ride.findById(rideId);
    expect(ride!.origin.location!.coordinates).toEqual([to.lng, to.lat]);
    expect(ride!.origin.text).toBe('Av. Juárez 120');
    expect(ride!.origin.references).toBe('Portón negro');
    expect(ride!.origin.landmark).toBeUndefined();
    expect(ride!.events.at(-1)!.type).toBe('place:origin');
  });

  it('con Google busca el lugar nuevo y recalcula la tarifa con la ruta', async () => {
    const rideId = await makeRide({
      destination: {
        text: 'Basílica',
        location: { type: 'Point', coordinates: [-98.74, 20.13] },
      },
    });
    const routing: RoutingProvider = {
      route: async () => ({ distanceM: 10_000, durationS: 1_200 }),
      matrix: async () => [],
    };
    const landmarks: LandmarkFinder = {
      near: async () => ({ name: 'Club de Golf', distanceM: 80 }),
    };

    await editRidePlace(rideId, { which: 'origin', ...north(0.5) }, 'user:test', {
      routing,
      landmarks,
    });
    const ride = await Ride.findById(rideId);
    expect(ride!.origin.landmark?.name).toBe('Club de Golf');
    expect(ride!.origin.text).toBe('Av. Juárez 10'); // sin texto nuevo se conserva
    expect(ride!.distanceM).toBe(10_000);
    expect(ride!.fareEstimate).not.toBe(95);
  });

  it('se puede mientras el conductor va en camino, pero no después de que llegó', async () => {
    const { rideId } = await assignedRide();
    expect(
      (await call('PATCH', `/rides/${rideId}/place`, { which: 'origin', ...north(0.1) }))
        .statusCode,
    ).toBe(200);

    await Ride.updateOne({ _id: rideId }, { status: 'arrived' });
    expect(
      (await call('PATCH', `/rides/${rideId}/place`, { which: 'origin', ...north(0.2) }))
        .statusCode,
    ).toBe(409);
  });

  it('un destino nuevo necesita texto; coordenadas inválidas se rechazan', async () => {
    const rideId = await makeRide();
    expect(
      (await call('PATCH', `/rides/${rideId}/place`, { which: 'destination', ...north(2) }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await call('PATCH', `/rides/${rideId}/place`, {
          which: 'destination',
          ...north(2),
          text: 'Mineral del Monte',
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (await call('PATCH', `/rides/${rideId}/place`, { which: 'origin', lat: 200, lng: 0 }))
        .statusCode,
    ).toBe(400);
  });
});
