import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addDays,
  localDate,
  startOfLocalDay,
  type RideHistoryPage,
  type RideTimelineEntry,
} from '@radiotaxi/shared';
import { Customer, Driver, Ride, Settings, User, Vehicle } from '../src/models/index.js';
import { hashSecret } from '../src/lib/password.js';
import { bearer, startTestApp, stopTestApp, type TestContext } from './setup.js';

let ctx: TestContext;
const TZ = 'America/Mexico_City';
let driverId: string;

const point = { type: 'Point', coordinates: [-98.73, 20.12] };
const at = (iso: string) => new Date(iso);
/** Viajes de prueba con fechas fijas (el constructor acepta el documento sin tipos estrictos). */
const saveAll = (docs: object[]) => Promise.all(docs.map((d) => new Ride(d).save()));

beforeAll(async () => {
  ctx = await startTestApp();
  await Settings.deleteMany({});
  const driver = await Driver.create({
    name: 'Pedro Ruiz',
    phone: '7710000099',
    pinHash: await hashSecret('1234'),
  });
  driverId = driver.id;
  const vehicle = await Vehicle.create({
    plate: 'HIS0001',
    unitNumber: '012',
    model: 'Versa',
    color: 'Blanco',
  });
  const wa = await Customer.create({ waId: '5217715550000', name: 'María López' });
  const op = await User.findOne({ email: 'op@test.mx' });

  await saveAll([
    {
      // 10 dic 23:30 en CDMX = 11 dic 05:30 UTC: cuenta como día 10
      customer: wa._id,
      origin: { text: 'Av. Juárez 10, Centro', location: point },
      destination: { text: 'Galerías Pachuca', location: point },
      status: 'completed',
      driver: driver._id,
      vehicle: vehicle._id,
      distanceM: 5300,
      fareEstimate: 90,
      fareFinal: 95,
      paymentMethod: 'cash',
      rating: 5,
      createdAt: at('2026-12-11T05:30:00Z'),
      statusTimes: {
        assigned: at('2026-12-11T05:31:30Z'),
        arrived: at('2026-12-11T05:39:30Z'),
      },
      events: [
        { type: 'created', actor: 'customer', at: at('2026-12-11T05:30:00Z') },
        {
          type: 'offer',
          actor: 'system',
          payload: { driver: driver._id },
          at: at('2026-12-11T05:30:10Z'),
        },
        {
          type: 'status:assigned',
          actor: `driver:${driver.id}`,
          at: at('2026-12-11T05:31:30Z'),
        },
      ],
    },
    {
      channel: 'phone',
      contact: { name: '=Pedido raro', phone: '7711234567' },
      origin: { text: 'Hospital General, "entrada 2"', location: point },
      status: 'cancelled',
      createdAt: at('2026-12-11T18:00:00Z'),
      events: [{ type: 'status:cancelled', actor: `user:${op!.id}`, at: new Date() }],
    },
    {
      origin: { text: 'Fuera del rango', location: point },
      status: 'completed',
      createdAt: at('2026-12-01T18:00:00Z'),
    },
    {
      origin: { text: 'Borrador', location: point },
      status: 'draft',
      createdAt: at('2026-12-10T18:00:00Z'),
    },
  ]);
});
afterAll(async () => {
  await stopTestApp(ctx);
});

const get = (url: string, token = ctx.operatorToken) =>
  ctx.app.inject({ method: 'GET', url: `/api/v1/rides${url}`, headers: bearer(token) });

describe('fechas locales', () => {
  it('el día local empieza a las 00:00 de la central, no de UTC', () => {
    expect(startOfLocalDay('2026-12-10', TZ).toISOString()).toBe('2026-12-10T06:00:00.000Z');
    expect(localDate(at('2026-12-11T05:30:00Z'), TZ)).toBe('2026-12-10');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('historial de viajes', () => {
  it('filtra por días locales, sin borradores, con tiempos y quién canceló', async () => {
    const res = await get('/history?from=2026-12-10&to=2026-12-11');
    expect(res.statusCode).toBe(200);
    const page = res.json() as RideHistoryPage;
    expect(page.total).toBe(2);
    const [cancelled, done] = page.items;
    expect(cancelled).toMatchObject({
      channel: 'phone',
      customerName: '=Pedido raro',
      customerPhone: '7711234567',
      cancelledBy: 'operator',
    });
    expect(done).toMatchObject({
      channel: 'whatsapp',
      customerName: 'María López',
      customerPhone: '+5217715550000',
      driverName: 'Pedro Ruiz',
      unitNumber: '012',
      assignS: 90,
      arrivalS: 480,
      cancelledBy: null,
    });
    expect(done!.folio).toHaveLength(6);

    // Solo el día 10 (local): queda el de las 23:30
    const only10 = (await get('/history?from=2026-12-10&to=2026-12-10')).json() as RideHistoryPage;
    expect(only10.items.map((r) => r.customerName)).toEqual(['María López']);
  });

  it('filtros: estado, conductor, canal y búsqueda por nombre, teléfono o dirección', async () => {
    const q = (extra: string) =>
      get(`/history?from=2026-12-01&to=2026-12-11&${extra}`).then(
        (r) => (r.json() as RideHistoryPage).total,
      );
    expect(await q('status=cancelled')).toBe(1);
    expect(await q(`driver=${driverId}`)).toBe(1);
    expect(await q('channel=phone')).toBe(1);
    expect(await q('channel=whatsapp')).toBe(2);
    expect(await q('q=maría')).toBe(1);
    expect(await q('q=771555')).toBe(1); // teléfono de WhatsApp
    expect(await q('q=771-123')).toBe(1); // con guiones también: se comparan solo los dígitos
    expect(await q('q=45')).toBe(0); // menos de 4 dígitos: no busca por teléfono
    expect(await q('q=7711234')).toBe(1); // teléfono del pedido por llamada
    expect(await q('q=galerías')).toBe(1);
    expect(await q('q=(')).toBe(0); // caracteres especiales no rompen la búsqueda

    expect((await get('/history?from=2026-12-11&to=2026-12-10')).statusCode).toBe(400);
    expect((await get('/history?from=ayer&to=hoy')).statusCode).toBe(400);
  });

  it('CSV para Excel: BOM, comillas y sin fórmulas', async () => {
    const res = await get('/history.csv?from=2026-12-10&to=2026-12-11');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('viajes_2026-12-10_a_2026-12-11.csv');
    expect(res.body.startsWith('\uFEFFFolio,Fecha,Hora,Canal')).toBe(true);
    const lines = res.body.trim().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain(`'=Pedido raro`);
    expect(lines[1]).toContain('"Hospital General, ""entrada 2"""');
    expect(lines[1]).toContain('Cancelado,Operadora');
    expect(lines[2]).toContain('2026-12-10,23:30,WhatsApp,María López');
    expect(lines[2]).toContain('Pedro Ruiz,012,5.3,90,95,Efectivo,5,1.5,8');
  });

  it('línea de tiempo con nombres de quién hizo cada paso', async () => {
    const page = (await get('/history?from=2026-12-10&to=2026-12-10')).json() as RideHistoryPage;
    const res = await get(`/${page.items[0]!.id}/timeline`);
    const steps = res.json() as RideTimelineEntry[];
    expect(steps.map((s) => [s.type, s.actor, s.driver])).toEqual([
      ['created', 'Cliente', null],
      ['offer', 'Sistema', 'Pedro Ruiz'],
      ['status:assigned', 'Pedro Ruiz', null],
    ]);
    expect((await get('/000000000000000000000000/timeline')).statusCode).toBe(404);
  });
});
