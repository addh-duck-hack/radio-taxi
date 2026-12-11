import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_OPERATOR_MODULES, OPERATOR_MODULES } from '@radiotaxi/shared';
import { User } from '../src/models/index.js';
import { bearer, startTestApp, stopTestApp, type TestContext } from './setup.js';

let ctx: TestContext;
let opId: string;

beforeAll(async () => {
  ctx = await startTestApp();
  opId = (await User.findOne({ email: 'op@test.mx' }))!.id;
});
afterAll(() => stopTestApp(ctx));

const as = (token: string) => (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: bearer(token), payload });
const setModules = (modules: string[]) =>
  as(ctx.adminToken)('PATCH', `/users/${opId}`, { modules });

/** Rutas representativas de cada módulo. */
const PROBES: [string, string][] = [
  ['rides', '/rides'],
  ['phoneOrders', '/rides/caller?phone=7711234567'],
  ['chats', '/chats'],
  ['history', '/rides/history?from=2026-12-01&to=2026-12-11'],
  ['shifts', '/shifts'],
  ['vehicles', '/vehicles'],
  ['reports', '/reports/rides?from=2026-12-01&to=2026-12-11'],
];

describe('permisos por módulo', () => {
  it('una operadora de antes tiene los de fábrica: todo menos reportes', async () => {
    const me = await as(ctx.operatorToken)('GET', '/auth/me');
    expect(me.json().profile.modules).toEqual(DEFAULT_OPERATOR_MODULES);
    for (const [module, url] of PROBES) {
      const res = await as(ctx.operatorToken)('GET', url);
      expect(res.statusCode, module).toBe(module === 'reports' ? 403 : 200);
    }
  });

  it('el admin quita módulos y aplica en la siguiente petición', async () => {
    const res = await setModules(['chats', 'history']);
    expect(res.statusCode).toBe(200);
    expect(res.json().modules).toEqual(['chats', 'history']);

    const op = as(ctx.operatorToken);
    for (const [module, url] of PROBES) {
      const allowed = module === 'chats' || module === 'history';
      expect((await op('GET', url)).statusCode, module).toBe(allowed ? 200 : 403);
    }
    const denied = await op('GET', '/rides');
    expect(denied.json().error).toMatch(/no tiene permiso para este módulo/);
    // La lista de conductores la necesita Historial (filtro); las unidades no
    expect((await op('GET', '/drivers')).statusCode).toBe(200);
    expect((await op('GET', '/vehicles')).statusCode).toBe(403);
    // Lo que va con Viajes también queda bloqueado
    expect((await op('POST', '/rides/000000000000000000000000/cancel', {})).statusCode).toBe(403);
    expect((await op('POST', '/rides/phone', {})).statusCode).toBe(403);
  });

  it('se le pueden dar reportes; nunca lo que es solo del admin', async () => {
    await setModules(['reports']);
    const op = as(ctx.operatorToken);
    expect((await op('GET', PROBES[6]![1])).statusCode).toBe(200);
    for (const url of ['/users', '/settings', '/system/status', '/bot-messages']) {
      expect((await op('GET', url)).statusCode, url).toBe(403);
    }
  });

  it('sin módulos solo entra a su cuenta', async () => {
    await setModules([]);
    const op = as(ctx.operatorToken);
    const me = await op('GET', '/auth/me');
    expect(me.statusCode).toBe(200);
    expect(me.json().profile.modules).toEqual([]);
    for (const [module, url] of PROBES) {
      expect((await op('GET', url)).statusCode, module).toBe(403);
    }
  });

  it('el admin siempre tiene todos y valida los nombres', async () => {
    const me = await as(ctx.adminToken)('GET', '/auth/me');
    expect(me.json().profile.modules).toEqual(OPERATOR_MODULES);
    expect((await setModules(['users'])).statusCode).toBe(400);
    // Se guardan en orden y sin repetir
    const res = await setModules(['chats', 'rides', 'chats']);
    expect(res.json().modules).toEqual(['rides', 'chats']);

    const created = await as(ctx.adminToken)('POST', '/users', {
      name: 'Nueva',
      email: 'nueva@test.mx',
      password: 'password123',
      role: 'operator',
    });
    expect(created.json().modules).toEqual(DEFAULT_OPERATOR_MODULES);
  });
});
