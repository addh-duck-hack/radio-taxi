import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RideReport } from '@radiotaxi/shared';
import { Driver, Ride, Settings, User } from '../src/models/index.js';
import { hashSecret } from '../src/lib/password.js';
import { bearer, startTestApp, stopTestApp, type TestContext } from './setup.js';

let ctx: TestContext;
let pedro: string;
let lucia: string;

const point = { type: 'Point', coordinates: [-98.73, 20.12] };
const at = (iso: string) => new Date(iso);
const plus = (iso: string, s: number) => new Date(at(iso).getTime() + s * 1000);
/** Viajes de prueba con fechas fijas (el constructor acepta el documento sin tipos estrictos). */
const saveAll = (docs: object[]) => Promise.all(docs.map((d) => new Ride(d).save()));
const origin = { text: 'Centro', location: point };

beforeAll(async () => {
  ctx = await startTestApp();
  await Settings.deleteMany({});
  const pinHash = await hashSecret('1234');
  const [a, b] = await Driver.create([
    { name: 'Pedro Ruiz', phone: '7710000101', pinHash },
    { name: 'Lucía Gómez', phone: '7710000102', pinHash },
  ]);
  pedro = a!.id;
  lucia = b!.id;
  const op = await User.findOne({ email: 'op@test.mx' });

  const r1 = '2026-12-11T05:30:00Z'; // 10 dic 23:30 en CDMX
  const r2 = '2026-12-11T18:00:00Z'; // 11 dic 12:00
  await saveAll([
    {
      origin,
      status: 'completed',
      driver: a!._id,
      fareEstimate: 90,
      fareFinal: 95,
      paymentMethod: 'cash',
      rating: 5,
      createdAt: at(r1),
      statusTimes: { assigned: plus(r1, 90), arrived: plus(r1, 90 + 480) },
      offers: [{ driver: a!._id, response: 'accepted' }],
    },
    {
      // Se quedó sin unidad un rato y luego Pedro lo tomó; sin monto capturado
      origin,
      status: 'completed',
      driver: a!._id,
      fareEstimate: 120,
      paymentMethod: 'card',
      rating: 3,
      createdAt: at(r2),
      statusTimes: { no_driver: plus(r2, 60), assigned: plus(r2, 150), arrived: plus(r2, 390) },
      offers: [
        { driver: b!._id, response: 'timeout' },
        { driver: a!._id, response: 'accepted' },
      ],
    },
    {
      origin,
      status: 'cancelled',
      createdAt: at('2026-12-11T18:30:00Z'),
      offers: [{ driver: b!._id, response: 'rejected' }],
      events: [{ type: 'status:cancelled', actor: 'customer' }],
    },
    {
      origin,
      channel: 'phone',
      contact: { name: 'Ana', phone: '7711234567' },
      status: 'cancelled',
      createdAt: at('2026-12-11T20:00:00Z'),
      events: [{ type: 'status:cancelled', actor: `user:${op!.id}` }],
    },
    {
      origin,
      status: 'cancelled',
      createdAt: at('2026-12-11T21:00:00Z'),
      statusTimes: { no_driver: at('2026-12-11T21:01:00Z') },
      events: [{ type: 'status:cancelled', actor: 'system' }],
    },
    // No cuentan: borrador y fuera del rango
    { origin, status: 'draft', createdAt: at('2026-12-11T19:00:00Z') },
    { origin, status: 'completed', fareFinal: 500, createdAt: at('2026-12-12T07:00:00Z') },
  ]);
});
afterAll(() => stopTestApp(ctx));

const get = (url: string, token = ctx.adminToken) =>
  ctx.app.inject({ method: 'GET', url: `/api/v1/reports${url}`, headers: bearer(token) });

describe('reportes (Fase 6, parte 2)', () => {
  it('totales, tiempos promedio y quién canceló', async () => {
    const res = await get('/rides?from=2026-12-10&to=2026-12-11');
    expect(res.statusCode).toBe(200);
    const { totals } = res.json<RideReport>();
    expect(totals).toEqual({
      rides: 5,
      completed: 2,
      cancelled: 3,
      cancelledBy: { customer: 1, operator: 1, system: 1 },
      noDriver: 2,
      revenue: 215,
      avgAssignS: 120,
      avgArrivalS: 360,
      avgRating: 4,
      rated: 2,
      phone: 1,
    });
  });

  it('por día (con días en hora local), por hora, por conductor y por forma de pago', async () => {
    const report = (await get('/rides?from=2026-12-09&to=2026-12-11')).json<RideReport>();
    expect(report.byDay).toEqual([
      { date: '2026-12-09', rides: 0, completed: 0, cancelled: 0, noDriver: 0, revenue: 0 },
      { date: '2026-12-10', rides: 1, completed: 1, cancelled: 0, noDriver: 0, revenue: 95 },
      { date: '2026-12-11', rides: 4, completed: 1, cancelled: 3, noDriver: 2, revenue: 120 },
    ]);
    expect(report.byHour).toHaveLength(24);
    expect(report.byHour[23]).toBe(1);
    expect(report.byHour[12]).toBe(2);
    expect(report.byHour[14]).toBe(1);

    expect(report.byDriver).toEqual([
      {
        id: pedro,
        name: 'Pedro Ruiz',
        offers: 2,
        accepted: 2,
        rejected: 0,
        timeout: 0,
        completed: 2,
        revenue: 215,
        avgArrivalS: 360,
        avgRating: 4,
        rated: 2,
      },
      {
        id: lucia,
        name: 'Lucía Gómez',
        offers: 2,
        accepted: 0,
        rejected: 1,
        timeout: 1,
        completed: 0,
        revenue: 0,
        avgArrivalS: null,
        avgRating: null,
        rated: 0,
      },
    ]);
    expect(report.byPayment).toEqual([
      { key: 'card', label: 'Tarjeta', completed: 1, revenue: 120 },
      { key: 'cash', label: 'Efectivo', completed: 1, revenue: 95 },
    ]);
  });

  it('filtra por canal y responde vacío sin viajes', async () => {
    const phone = (
      await get('/rides?from=2026-12-10&to=2026-12-11&channel=phone')
    ).json<RideReport>();
    expect(phone.totals.rides).toBe(1);
    expect(phone.totals.cancelledBy.operator).toBe(1);

    const empty = (await get('/rides?from=2026-01-01&to=2026-01-02')).json<RideReport>();
    expect(empty.totals.rides).toBe(0);
    expect(empty.totals.avgAssignS).toBeNull();
    expect(empty.byDay).toHaveLength(2);
    expect(empty.byDriver).toEqual([]);
  });

  it('CSV de conductores', async () => {
    const res = await get('/drivers.csv?from=2026-12-10&to=2026-12-11');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toContain('conductores_2026-12-10_a_2026-12-11.csv');
    const lines = res.body.replace('\uFEFF', '').trim().split('\r\n');
    expect(lines[0]).toBe(
      'Conductor,Ofertas,Aceptadas,Rechazadas,Sin respuesta,% aceptación,Viajes terminados,Cobrado,Min. para llegar,Calificación,Calificaciones',
    );
    expect(lines[1]).toBe('Pedro Ruiz,2,2,0,0,100,2,215,6,4,2');
    expect(lines[2]).toBe('Lucía Gómez,2,0,1,1,0,0,0,,,0');
  });

  it('solo el admin, y con un rango válido', async () => {
    expect((await get('/rides?from=2026-12-10&to=2026-12-11', ctx.operatorToken)).statusCode).toBe(
      403,
    );
    expect((await get('/rides?from=2026-12-11&to=2026-12-10')).statusCode).toBe(400);
    expect((await get('/rides?from=2025-01-01&to=2026-12-11')).statusCode).toBe(400);
  });
});
