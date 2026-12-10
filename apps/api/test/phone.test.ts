import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CallerHistoryView } from '@radiotaxi/shared';
import { hashSecret } from '../src/lib/password.js';
import { Customer, Driver, Ride, Settings, Shift, Vehicle } from '../src/models/index.js';
import { configureDispatcher } from '../src/dispatch/dispatcher.js';
import { respondOffer } from '../src/rides/lifecycle.js';
import { createPhoneRide, geocodeAddress } from '../src/rides/phoneOrder.js';
import { driverMe } from '../src/drivers/views.js';
import { configureNotifier, flushNotifications } from '../src/notify/customer.js';
import type { OutgoingMessage } from '../src/whatsapp/client.js';
import type { Geocoder, LandmarkFinder, RoutingProvider } from '../src/routing/types.js';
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
const DEST = { lat: 20.08, lng: -98.76 };

async function driverNearby() {
  const d = await Driver.create({
    name: 'Conductor Uno',
    phone: '7770000001',
    pinHash: await hashSecret('1234'),
    live: {
      status: 'available',
      location: { type: 'Point', coordinates: [ORIGIN.lng, ORIGIN.lat + 0.005] },
      updatedAt: new Date(),
    },
  });
  const v = await Vehicle.create({
    plate: 'TEL0001',
    unitNumber: 'T1',
    model: 'Nissan Versa',
    color: 'Blanco',
  });
  await Shift.create({ driver: d._id, vehicle: v._id });
  return d.id as string;
}

const order = (extra: Record<string, unknown> = {}) => ({
  name: 'Doña Rosa',
  phone: '+52 771 123 4567',
  origin: { ...ORIGIN, text: 'Av. Revolución 100, Centro', references: 'Portón verde' },
  notes: 'Lleva silla de ruedas',
  ...extra,
});

const call = (method: 'GET' | 'POST', url: string, payload?: object) =>
  ctx.app.inject({
    method,
    url: `/api/v1/rides${url}`,
    headers: bearer(ctx.operatorToken),
    ...(payload && { payload }),
  });

describe('pedidos por teléfono', () => {
  it('se guarda con quien llamó y se busca unidad de inmediato', async () => {
    const driverId = await driverNearby();
    const res = await call('POST', '/phone', order());
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body).toMatchObject({
      status: 'dispatching',
      dispatch: { result: 'offered', driverId },
    });

    const ride = await Ride.findById(body.id);
    expect(ride).toMatchObject({
      channel: 'phone',
      contact: { name: 'Doña Rosa', phone: '7711234567' },
      notes: 'Lleva silla de ruedas',
      paymentMethod: 'cash',
    });
    expect(ride!.customer).toBeUndefined();
    expect(ride!.origin.references).toBe('Portón verde');

    // El conductor ve nombre, teléfono y nota; al cliente no se le manda WhatsApp
    await respondOffer(body.id, driverId, true);
    await flushNotifications();
    expect(outbox).toHaveLength(0);
    const me = await driverMe(driverId);
    expect(me.ride).toMatchObject({
      customer: { name: 'Doña Rosa', phone: '+527711234567' },
      notes: 'Lleva silla de ruedas',
    });

    // Aparece en la lista del panel con su contacto
    const list = (await call('GET', '/')).json() as { id: string; contact?: unknown }[];
    expect(list.find((r) => r.id === body.id)?.contact).toEqual({
      name: 'Doña Rosa',
      phone: '7711234567',
    });
  });

  it('sin buscar unidad queda por revisar', async () => {
    const res = await call('POST', '/phone', order({ dispatch: false }));
    expect(res.json()).toMatchObject({ status: 'pending_review', dispatch: null });
  });

  it('valida teléfono, punto de recogida y método de pago', async () => {
    expect((await call('POST', '/phone', order({ phone: '12345' }))).statusCode).toBe(400);
    expect(
      (await call('POST', '/phone', order({ origin: { text: 'Sin punto en el mapa' } })))
        .statusCode,
    ).toBe(400);
    const badPay = await call('POST', '/phone', order({ paymentMethod: 'bitcoin' }));
    expect(badPay.statusCode).toBe(400);
    expect(await Ride.countDocuments()).toBe(0);
  });

  it('con destino calcula ruta, tarifa y lugares de referencia', async () => {
    const routing: RoutingProvider = {
      route: async () => ({ distanceM: 5000, durationS: 600 }),
      matrix: async () => [],
    };
    const landmarks: LandmarkFinder = {
      near: async () => ({ name: 'Reloj Monumental', distanceM: 80 }),
    };
    const created = await createPhoneRide(
      order({ destination: { ...DEST, text: 'Galerías Pachuca' }, dispatch: false }),
      'user:test',
      { routing, landmarks },
    );
    expect(created.fareEstimate).toBeGreaterThan(0);
    const ride = await Ride.findById(created.id);
    expect(ride).toMatchObject({ distanceM: 5000, durationS: 600 });
    expect(ride!.origin.landmark?.name).toBe('Reloj Monumental');
    expect(ride!.destination?.text).toBe('Galerías Pachuca');
  });

  it('busca la dirección escrita en Google (y avisa si no hay Google)', async () => {
    expect((await call('POST', '/geocode', { address: 'Av. Revolución 100' })).statusCode).toBe(
      503,
    );
    const geocoder: Geocoder = {
      geocode: async (address) =>
        address.includes('nada')
          ? null
          : { location: ORIGIN, formattedAddress: `${address}, Pachuca`, approximate: false },
      reverse: async () => null,
    };
    await expect(geocodeAddress('Av. Revolución 100', { geocoder })).resolves.toEqual({
      ...ORIGIN,
      address: 'Av. Revolución 100, Pachuca',
      approximate: false,
    });
    await expect(geocodeAddress('nada por aquí', { geocoder })).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it('un punto marcado solo en el mapa se guarda con la dirección que da Google', async () => {
    const geocoder: Geocoder = {
      geocode: async () => null,
      reverse: async (p) => (p.lat === ORIGIN.lat ? 'Av. Revolución 100, Centro, Pachuca' : null),
    };
    const created = await createPhoneRide(
      order({ origin: ORIGIN, destination: DEST, dispatch: false }),
      'user:test',
      { geocoder },
    );
    const ride = await Ride.findById(created.id);
    expect(ride!.origin.text).toBe('Av. Revolución 100, Centro, Pachuca');
    // Sin calle (o sin Google) queda la etiqueta genérica
    expect(ride!.destination?.text).toBe('Punto marcado en el mapa');

    // Lo escrito por la operadora no se reemplaza
    const typed = await createPhoneRide(order({ dispatch: false }), 'user:test', { geocoder });
    expect((await Ride.findById(typed.id))!.origin.text).toBe('Av. Revolución 100, Centro');

    // Endpoint del panel: sin Google en el servidor responde null (no falla)
    const res = await call('POST', '/reverse-geocode', ORIGIN);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ address: null });
  });

  it('recuerda el nombre y las direcciones de quien vuelve a llamar', async () => {
    await call('POST', '/phone', order({ dispatch: false }));
    await call(
      'POST',
      '/phone',
      order({ dispatch: false, origin: { ...DEST, text: 'Galerías Pachuca' } }),
    );
    await call('POST', '/phone', order({ dispatch: false })); // misma dirección: no se repite
    // También cuenta si antes pidió por WhatsApp con el mismo número
    const wa = await Customer.create({ waId: '5217711234567', name: 'Rosa M.' });
    await Ride.create({
      customer: wa._id,
      origin: {
        text: 'Hospital General',
        location: { type: 'Point', coordinates: [-98.74, 20.1] },
      },
      status: 'completed',
      createdAt: new Date(Date.now() - 86_400_000),
    });

    const res = await call('GET', '/caller?phone=771-123-4567');
    const h = res.json() as CallerHistoryView;
    expect(h.name).toBe('Doña Rosa');
    expect(h.rides).toBe(4);
    expect(h.places.map((p) => p.text)).toEqual([
      'Av. Revolución 100, Centro',
      'Galerías Pachuca',
      'Hospital General',
    ]);
    expect((await call('GET', '/caller?phone=123')).statusCode).toBe(400);
  });
});
