import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bearer, startTestApp, stopTestApp, type TestContext } from './setup.js';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await startTestApp();
});
afterAll(async () => {
  await stopTestApp(ctx);
});

describe('auth', () => {
  it('rechaza una contraseña incorrecta', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'admin@test.mx', password: 'mala' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('no expone el hash de la contraseña', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: bearer(ctx.adminToken),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().profile.passwordHash).toBeUndefined();
    expect(res.json().profile.id).toBeDefined();
  });

  it('exige token en rutas protegidas', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/drivers' });
    expect(res.statusCode).toBe(401);
  });

  it('una operadora no puede crear usuarios', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: bearer(ctx.operatorToken),
      payload: { name: 'X', email: 'x@test.mx', password: 'password123', role: 'admin' },
    });
    expect(res.statusCode).toBe(403);
  });
});

describe('conductores, unidades y turnos', () => {
  let driverId: string;
  let vehicleId: string;

  it('el admin da de alta un conductor y este puede iniciar sesión con su PIN', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/drivers',
      headers: bearer(ctx.adminToken),
      payload: { name: 'Juan', phone: '5511112222', pin: '4321' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().pinHash).toBeUndefined();
    expect(res.json().live.status).toBe('offline');
    driverId = res.json().id;

    const login = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/driver-login',
      payload: { phone: '5511112222', pin: '4321' },
    });
    expect(login.statusCode).toBe(200);
    expect(login.json().token).toBeTypeOf('string');
  });

  it('un conductor no puede usar rutas del panel', async () => {
    const login = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/driver-login',
      payload: { phone: '5511112222', pin: '4321' },
    });
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/drivers',
      headers: bearer(login.json().token),
    });
    expect(res.statusCode).toBe(403);
  });

  it('rechaza teléfonos duplicados con 409', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/drivers',
      headers: bearer(ctx.adminToken),
      payload: { name: 'Otro', phone: '5511112222', pin: '1111' },
    });
    expect(res.statusCode).toBe(409);
  });

  it('valida los datos de entrada', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/vehicles',
      headers: bearer(ctx.adminToken),
      payload: { plate: 'A', unitNumber: '', model: 'Versa' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('asigna una unidad a un conductor y no permite dos turnos abiertos', async () => {
    const v = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/vehicles',
      headers: bearer(ctx.adminToken),
      payload: { plate: 'abc1234', unitNumber: '07', model: 'Nissan Versa', color: 'Blanco' },
    });
    expect(v.statusCode).toBe(201);
    expect(v.json().plate).toBe('ABC1234');
    vehicleId = v.json().id;

    const start = () =>
      ctx.app.inject({
        method: 'POST',
        url: '/api/v1/shifts',
        headers: bearer(ctx.operatorToken),
        payload: { driverId, vehicleId },
      });
    const first = await start();
    expect(first.statusCode).toBe(201);
    expect((await start()).statusCode).toBe(409);

    const list = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/drivers',
      headers: bearer(ctx.operatorToken),
    });
    expect(list.json()[0].vehicle.unitNumber).toBe('07');

    const end = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/shifts/${first.json().id}/end`,
      headers: bearer(ctx.operatorToken),
    });
    expect(end.statusCode).toBe(200);
    expect((await start()).statusCode).toBe(201);
  });
});
