import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SettingsView } from '@radiotaxi/shared';
import { Settings, getSettings } from '../src/models/index.js';
import { bearer, startTestApp, stopTestApp, type TestContext } from './setup.js';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await startTestApp();
  await Settings.deleteMany({});
});
afterAll(() => stopTestApp(ctx));

const call = (method: 'GET' | 'PUT', payload?: object, token = ctx.adminToken) =>
  ctx.app.inject({ method, url: '/api/v1/settings', headers: bearer(token), payload });

const fare = {
  base: 20,
  perKm: 10,
  perMin: 1.5,
  minimum: 50,
  nightSurcharge: 0.25,
  nightStart: '23:00',
  nightEnd: '05:30',
  roundTo: 10,
};

describe('configuración (Fase 6, parte 3)', () => {
  it('lee los valores de fábrica', async () => {
    const res = await call('GET');
    expect(res.statusCode).toBe(200);
    const s = res.json<SettingsView>();
    expect(s.fare.base).toBe(15);
    expect(s.radiiM).toEqual([2000, 5000, 10000]);
    expect(s.dispatchMode).toBe('review');
    expect(s.serviceBounds).toBeNull();
    expect(s.timezone).toBe('America/Mexico_City');
  });

  it('guarda tarifas, despacho y zona, y aplica de inmediato', async () => {
    const bounds = { south: 20, west: -98.85, north: 20.2, east: -98.58 };
    const res = await call('PUT', {
      fare,
      dispatchMode: 'auto',
      offerTimeoutS: 30,
      radiiM: [1500, 4000],
      maxCandidates: 3,
      gpsStaleS: 90,
      requireDestination: true,
      serviceArea: ' Hidalgo ',
      serviceBounds: bounds,
    });
    expect(res.statusCode).toBe(200);
    const s = res.json<SettingsView>();
    expect(s.fare).toEqual(fare);
    expect(s.radiiM).toEqual([1500, 4000]);
    expect(s.serviceArea).toBe('Hidalgo');
    expect(s.serviceBounds).toEqual(bounds);

    const db = await getSettings();
    expect(db.fare!.perKm).toBe(10);
    expect(db.dispatchMode).toBe('auto');
    expect(db.requireDestination).toBe(true);

    // El widget de despacho de Viajes ve el mismo valor
    const dispatch = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/settings/dispatch',
      headers: bearer(ctx.operatorToken),
    });
    expect(dispatch.json()).toEqual({ dispatchMode: 'auto', offerTimeoutS: 30 });
  });

  it('cambios parciales no tocan lo demás; null quita la zona', async () => {
    const res = await call('PUT', { gpsStaleS: 120, serviceBounds: null });
    const s = res.json<SettingsView>();
    expect(s.gpsStaleS).toBe(120);
    expect(s.serviceBounds).toBeNull();
    expect(s.fare).toEqual(fare);
    expect(s.radiiM).toEqual([1500, 4000]);
  });

  it('rechaza valores inválidos sin guardar nada', async () => {
    const bad = [
      { radiiM: [5000, 2000] },
      { radiiM: [] },
      { fare: { ...fare, nightStart: '25:00' } },
      { fare: { ...fare, base: -1 } },
      { offerTimeoutS: 5 },
      { serviceBounds: { south: 21, west: -98, north: 20, east: -97 } },
    ];
    for (const body of bad) {
      expect((await call('PUT', body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect((await getSettings()).radiiM).toEqual([1500, 4000]);
  });

  it('solo el admin', async () => {
    expect((await call('GET', undefined, ctx.operatorToken)).statusCode).toBe(403);
    expect((await call('PUT', { gpsStaleS: 60 }, ctx.operatorToken)).statusCode).toBe(403);
  });
});
