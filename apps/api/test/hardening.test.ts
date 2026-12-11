import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { SystemAlert, SystemStatus } from '@radiotaxi/shared';
import { buildApp } from '../src/app.js';
import { Backup, Driver } from '../src/models/index.js';
import { hashSecret } from '../src/lib/password.js';
import { loggerOptions } from '../src/lib/logging.js';
import { alertPayload, alerts, configureAlerts } from '../src/system/alerts.js';
import { checkBackups } from '../src/system/status.js';
import { WhatsAppClient } from '../src/whatsapp/client.js';
import { bearer, startTestApp, stopTestApp, type TestContext } from './setup.js';

let ctx: TestContext;
/** Tope general bajo (5 por minuto) para probarlo. */
let limited: FastifyInstance;
/** Tope general alto y pocos intentos fallidos, para probar el login. */
let app: FastifyInstance;
const cfg = { JWT_SECRET: 'test-secret-de-al-menos-16', PANEL_ORIGIN: 'http://localhost' };

beforeAll(async () => {
  ctx = await startTestApp();
  // Una app aparte con límites bajos para probarlos
  limited = await buildApp(cfg, false, { rateLimits: { perIpPerMin: 5 } });
  app = await buildApp(cfg, false, {
    rateLimits: { perIpPerMin: 1000, failuresPerAccount: 3, failuresPerIp: 6 },
  });
  await Driver.create({ name: 'Luis', phone: '7710000300', pinHash: await hashSecret('4321') });
});
afterAll(async () => {
  await limited.close();
  await app.close();
  await stopTestApp(ctx);
});
afterEach(() => {
  alerts.reset();
  configureAlerts({ notifier: null, clock: Date.now });
});

const login = (body: object, remoteAddress = '203.0.113.10', url = '/api/v1/auth/login') =>
  app.inject({ method: 'POST', url, payload: body, remoteAddress });

describe('límite de peticiones (Fase 6, parte 4)', () => {
  it('corta por IP con 429 y Retry-After; otra IP sigue', async () => {
    const get = (remoteAddress: string) =>
      limited.inject({ method: 'GET', url: '/api/v1/auth/me', remoteAddress });
    for (let i = 0; i < 5; i++) expect((await get('198.51.100.1')).statusCode).toBe(401);
    const blocked = await get('198.51.100.1');
    expect(blocked.statusCode).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(blocked.json().error).toMatch(/Demasiadas peticiones/);
    expect((await get('198.51.100.2')).statusCode).toBe(401);
    // /health no cuenta
    const health = await limited.inject({
      method: 'GET',
      url: '/health',
      remoteAddress: '198.51.100.1',
    });
    expect(health.statusCode).toBe(200);
  });

  it('la IP real no se puede inventar con X-Forwarded-For', async () => {
    const spoof = (remoteAddress: string, xff: string) =>
      limited.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        remoteAddress,
        headers: { 'x-forwarded-for': xff },
      });
    // Desde internet directo: el encabezado se ignora y cuenta la IP de la conexión
    for (let i = 0; i < 5; i++) await spoof('192.0.2.50', `10.0.0.${i}`);
    expect((await spoof('192.0.2.50', '10.9.9.9')).statusCode).toBe(429);
    // Detrás del proxy (red privada de Docker): cuenta la última IP pública
    for (let i = 0; i < 5; i++) await spoof('172.18.0.5', `1.1.1.${i}, 192.0.2.60`);
    expect((await spoof('172.18.0.5', '8.8.8.8, 192.0.2.60')).statusCode).toBe(429);
    expect((await spoof('172.18.0.5', '192.0.2.61')).statusCode).toBe(401);
  });

  it('bloquea una cuenta tras varios intentos fallidos, aunque luego acierte', async () => {
    for (let i = 0; i < 3; i++) {
      const res = await login({ email: 'admin@test.mx', password: 'mala-clave' }, '203.0.113.20');
      expect(res.statusCode).toBe(401);
    }
    const res = await login({ email: 'admin@test.mx', password: 'password123' }, '203.0.113.21');
    expect(res.statusCode).toBe(429);
    expect(res.json().error).toMatch(/Demasiados intentos\. Espere \d+ minutos/);
    // Otra cuenta no se ve afectada
    expect((await login({ email: 'op@test.mx', password: 'password123' })).statusCode).toBe(200);
  });

  it('el PIN del conductor también tiene tope, y un acierto limpia la cuenta', async () => {
    const pin = (p: string) =>
      login({ phone: '7710000300', pin: p }, '203.0.113.30', '/api/v1/auth/driver-login');
    expect((await pin('0000')).statusCode).toBe(401);
    expect((await pin('0001')).statusCode).toBe(401);
    expect((await pin('4321')).statusCode).toBe(200);
    // El acierto reinició la cuenta: vuelve a tener 3 intentos
    for (const p of ['1111', '2222', '3333']) expect((await pin(p)).statusCode).toBe(401);
    expect((await pin('4321')).statusCode).toBe(429);
  });

  it('tope por IP aunque se cambie de cuenta', async () => {
    const ip = '203.0.113.40';
    for (let i = 0; i < 6; i++) {
      await login({ email: `nadie${i}@test.mx`, password: 'x'.repeat(8) }, ip);
    }
    expect((await login({ email: 'otro@test.mx', password: 'x'.repeat(8) }, ip)).statusCode).toBe(
      429,
    );
  });
});

describe('logs', () => {
  it('cada respuesta trae su X-Request-Id (respeta el del proxy si es válido)', async () => {
    const own = await app.inject({ method: 'GET', url: '/health' });
    expect(own.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    const given = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-request-id': 'npm-abc12345' },
    });
    expect(given.headers['x-request-id']).toBe('npm-abc12345');
    const bad = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-request-id': 'x\ninyectado' },
    });
    expect(bad.headers['x-request-id']).not.toContain('inyectado');
  });

  it('la URL se registra sin query (teléfonos, tokens)', () => {
    const { serializers } = loggerOptions();
    const out = serializers.req({
      method: 'GET',
      url: '/webhooks/whatsapp?hub.verify_token=secreto',
      ip: '1.2.3.4',
    } as never);
    expect(out).toEqual({ method: 'GET', url: '/webhooks/whatsapp', ip: '1.2.3.4' });
  });
});

describe('alertas', () => {
  it('se activa al llegar al umbral, cuenta, se resuelve y avisa al webhook', async () => {
    const sent: string[] = [];
    configureAlerts({ notifier: async (text) => void sent.push(text) });
    const raise = () =>
      alerts.raise('wa.signature', {
        level: 'warning',
        title: 'Firma inválida',
        detail: 'Revise el secreto',
        threshold: 3,
      });
    raise();
    raise();
    expect(alerts.active()).toEqual([]);
    raise();
    expect(alerts.active()).toMatchObject([{ code: 'wa.signature', count: 3, level: 'warning' }]);
    raise();
    expect(alerts.active()[0]!.count).toBe(4);
    expect(sent).toEqual(['⚠️ RadioTaxi: Firma inválida\nRevise el secreto']);

    alerts.resolve('wa.signature');
    expect(alerts.active()).toEqual([]);
    expect(sent[1]).toBe('✅ RadioTaxi: resuelto — Firma inválida');
  });

  it('se apaga sola tras 30 min sin repetirse; las críticas van primero', () => {
    let t = Date.parse('2026-12-11T10:00:00Z');
    configureAlerts({ clock: () => t });
    alerts.raise('wa.delivery', { level: 'warning', title: 'No entrega' });
    alerts.raise('redis', { level: 'critical', title: 'Redis' });
    expect(alerts.active().map((a: SystemAlert) => a.code)).toEqual(['redis', 'wa.delivery']);
    t += 31 * 60_000;
    expect(alerts.active()).toEqual([]);
  });

  it('el formato del aviso depende del servicio', () => {
    const a = alerts.active()[0] ?? ({} as SystemAlert);
    expect(alertPayload('https://chat.googleapis.com/v1/spaces/x', 'hola', a, false)).toEqual({
      text: 'hola',
    });
    expect(alertPayload('https://discord.com/api/webhooks/1/x', 'hola', a, false)).toEqual({
      content: 'hola',
    });
    expect(alertPayload('https://relay.example.com/x', 'hola', a, true)).toMatchObject({
      text: 'hola',
      content: 'hola',
      resolved: true,
    });
  });

  it('token de WhatsApp rechazado = alerta crítica; un envío correcto la apaga', async () => {
    let status = 401;
    const http = (async () =>
      new Response(
        JSON.stringify(
          status === 200
            ? { messages: [{ id: 'wamid.ok' }] }
            : { error: { code: 190, message: 'expired' } },
        ),
        { status },
      )) as unknown as typeof fetch;
    const client = new WhatsAppClient(
      { phoneNumberId: 'P', accessToken: 'T', graphVersion: 'v25.0' },
      http,
      [],
    );
    await expect(client.send('5217715550000', { type: 'text', body: 'Hola' })).rejects.toThrow();
    expect(alerts.active()).toMatchObject([{ code: 'wa.auth', level: 'critical' }]);
    status = 200;
    await client.send('5217715550000', { type: 'text', body: 'Hola' });
    expect(alerts.active()).toEqual([]);
  });
});

describe('estado del sistema y respaldos', () => {
  it('sin respaldos avisa; con uno reciente se apaga; si el último falló es crítica', async () => {
    await Backup.deleteMany({});
    await checkBackups();
    expect(alerts.active().map((a) => a.code)).toEqual(['backup.stale']);

    await Backup.create({
      at: new Date(),
      ok: true,
      file: 'radiotaxi-2026-12-11.gz',
      sizeBytes: 1234,
    });
    await checkBackups();
    expect(alerts.active()).toEqual([]);

    await Backup.create({ at: new Date(Date.now() + 1000), ok: false, error: 'mongodump: auth' });
    await checkBackups();
    expect(alerts.active()).toMatchObject([{ code: 'backup.failed', detail: 'mongodump: auth' }]);

    // Local bien pero la copia externa falló: aviso, no crítica
    alerts.reset();
    await Backup.create({
      at: new Date(Date.now() + 2000),
      ok: true,
      file: 'radiotaxi_2026-12-12_0330.archive.gz',
      error: 'copia fuera del servidor: 403',
    });
    await checkBackups();
    expect(alerts.active()).toMatchObject([{ code: 'backup.failed', level: 'warning' }]);
    await Backup.deleteMany({ ok: true, error: { $exists: true } });
  });

  it('GET /system/status solo para el admin', async () => {
    alerts.raise('redis', { level: 'critical', title: 'Redis' });
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/system/status',
      headers: bearer(ctx.adminToken),
    });
    expect(res.statusCode).toBe(200);
    const s = res.json<SystemStatus>();
    expect(s.checks.mongo).toBe(true);
    expect(s.checks.redis).toBeNull();
    expect(s.alerts.map((a) => a.code)).toEqual(['redis']);
    expect(s.lastBackup).toMatchObject({ ok: false, error: 'mongodump: auth' });
    expect(s.lastOkBackup).toMatchObject({ ok: true, sizeBytes: 1234 });

    const op = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/system/alerts',
      headers: bearer(ctx.operatorToken),
    });
    expect(op.statusCode).toBe(403);
  });
});
