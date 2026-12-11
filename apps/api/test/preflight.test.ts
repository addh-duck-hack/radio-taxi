import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { Backup, Driver, Settings, User } from '../src/models/index.js';
import { hashSecret } from '../src/lib/password.js';
import { runPreflight, type CheckResult, type PreflightDeps } from '../src/preflight/checks.js';
import { startTestApp, stopTestApp, type TestContext } from './setup.js';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await startTestApp();
  await Settings.deleteMany({});
});
afterAll(() => stopTestApp(ctx));

const baseEnv = {
  MONGODB_URI: 'mongodb://u:p@db:27017/radiotaxi?authSource=admin',
  JWT_SECRET: 'x'.repeat(64),
  PANEL_ORIGIN: 'https://panel.taxis.mx',
  PUBLIC_API_URL: 'https://api.taxis.mx',
  REDIS_URL: 'redis://default:p@redis:6379/0',
  GOOGLE_MAPS_API_KEY: 'k',
  WA_PHONE_NUMBER_ID: 'PHONE',
  WA_ACCESS_TOKEN: 'TOKEN',
  WA_APP_SECRET: 'SECRET',
  WA_VERIFY_TOKEN: 'VERIFY',
  ALERT_WEBHOOK_URL: 'https://hooks.slack.com/services/x',
  BACKUP_REMOTE: 'offsite:respaldos',
};

/** Meta y el webhook público simulados: responde según la URL. */
function fakeHttp(opts: { number?: string; expiresAt?: number; webhookEcho?: boolean } = {}) {
  return (async (input: string | URL) => {
    const url = String(input);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.includes('/debug_token')) {
      return json({
        data: { is_valid: true, expires_at: opts.expiresAt ?? 0, type: 'SYSTEM_USER' },
      });
    }
    if (url.includes('graph.facebook.com')) {
      return json({
        display_phone_number: opts.number ?? '+52 771 555 0000',
        verified_name: 'Radio Taxi',
        quality_rating: 'GREEN',
        name_status: 'APPROVED',
      });
    }
    if (url.endsWith('/health')) return json({ ok: true });
    if (url.includes('/webhooks/whatsapp')) {
      const challenge = new URL(url).searchParams.get('hub.challenge') ?? '';
      return new Response(opts.webhookEcho === false ? 'Forbidden' : challenge, {
        status: opts.webhookEcho === false ? 403 : 200,
      });
    }
    throw new Error(`URL no simulada: ${url}`);
  }) as typeof fetch;
}

const google: NonNullable<PreflightDeps['google']> = {
  geocoder: {
    geocode: async () => ({
      location: { lat: 20.12, lng: -98.73 },
      formattedAddress: 'Centro, Pachuca',
      approximate: false,
    }),
    reverse: async () => null,
  },
  routing: {
    route: async () => ({ distanceM: 1500, durationS: 300 }),
    matrix: async () => [],
  },
  places: {
    near: async () => {
      throw new Error('Google Places 403: API not enabled');
    },
  },
};

const run = (env: Record<string, string> = {}, deps: Partial<PreflightDeps> = {}) => {
  const all = { ...baseEnv, ...env };
  return runPreflight({
    config: loadConfig(all),
    env: all,
    http: fakeHttp(),
    redisPing: async () => 'PONG',
    google,
    ...deps,
  });
};
const find = (results: CheckResult[], label: string) => results.find((r) => r.label === label);

describe('preflight de producción (Fase 6, parte 5)', () => {
  it('con todo bien configurado solo quedan los avisos de datos', async () => {
    const results = await run();
    expect(results.filter((r) => r.status === 'fail')).toEqual([]);
    expect(find(results, 'Número')).toMatchObject({ status: 'ok' });
    expect(find(results, 'Token')).toMatchObject({
      status: 'ok',
      detail: 'permanente (SYSTEM_USER)',
    });
    expect(find(results, 'Verificación de Meta')).toMatchObject({ status: 'ok' });
    expect(find(results, 'Geocoding API')).toMatchObject({ status: 'ok' });
    // Places es opcional: si falla es aviso, no error
    expect(find(results, 'Places API')).toMatchObject({ status: 'warn' });
    // Base recién creada: sin admin, tarifas de fábrica y sin respaldos
    expect(find(results, 'Tarifas')).toMatchObject({ status: 'warn' });
    expect(find(results, 'Respaldos')).toMatchObject({ status: 'warn' });
    expect(find(results, 'Zona de servicio')).toMatchObject({ status: 'warn' });
  });

  it('detecta lo que no sirve para producción en el .env', async () => {
    const results = await run({
      JWT_SECRET: 'cambia-esto-por-una-cadena-larga-y-aleatoria',
      PANEL_ORIGIN: 'http://panel.taxis.mx',
      MONGODB_URI: 'mongodb://u:p@db:27017/radiotaxi_dev?authSource=admin',
      SEED_ADMIN_PASSWORD: 'cambia-esto',
      ALERT_WEBHOOK_URL: '',
      BACKUP_REMOTE: '',
    });
    expect(find(results, 'JWT_SECRET')!.status).toBe('fail');
    expect(find(results, 'PANEL_ORIGIN')!.status).toBe('fail');
    expect(find(results, 'MONGODB_URI')).toMatchObject({ status: 'warn' });
    expect(find(results, 'MONGODB_URI')!.detail).toContain('radiotaxi_dev');
    expect(find(results, 'SEED_ADMIN_PASSWORD')!.status).toBe('warn');
    expect(find(results, 'ALERT_WEBHOOK_URL')!.status).toBe('warn');
    expect(find(results, 'BACKUP_REMOTE')!.status).toBe('warn');
  });

  it('número de prueba de Meta, token que vence y webhook que no responde', async () => {
    const results = await run(
      {},
      {
        http: fakeHttp({
          number: '+1 555 123 4567',
          expiresAt: Date.parse('2026-12-12T00:00:00Z') / 1000,
          webhookEcho: false,
        }),
      },
    );
    expect(find(results, 'Número')!.status).toBe('warn');
    expect(find(results, 'Número')!.detail).toContain('número de prueba de Meta');
    expect(find(results, 'Token')).toMatchObject({ status: 'warn' });
    expect(find(results, 'Token')!.detail).toContain('Vence');
    expect(find(results, 'Verificación de Meta')!.status).toBe('fail');
  });

  it('sin Redis, sin Google ni credenciales de WhatsApp son errores', async () => {
    const results = await run({ WA_ACCESS_TOKEN: '' }, { redisPing: null, google: null });
    expect(find(results, 'Redis')!.status).toBe('fail');
    expect(find(results, 'GOOGLE_MAPS_API_KEY')!.status).toBe('fail');
    expect(find(results, 'Credenciales')!.status).toBe('fail');
  });

  it('avisa de datos del seed de prueba y confirma lo que ya está listo', async () => {
    await Driver.create({
      name: 'Juan Pérez',
      phone: '5512345601',
      pinHash: await hashSecret('1234'),
    });
    await User.create({
      name: 'Operadora de prueba',
      email: 'operadora@radiotaxi.local',
      role: 'operator',
      passwordHash: 'x',
    });
    await Settings.updateOne(
      { key: 'global' },
      { serviceArea: 'Pachuca, Hidalgo', 'fare.base': 25 },
    );
    await Backup.create({ at: new Date(), ok: true, file: 'r.gz', offsite: true });

    const results = await run();
    expect(find(results, 'Datos de prueba')!.status).toBe('warn');
    expect(find(results, 'Conductores')).toMatchObject({ status: 'warn' });
    expect(find(results, 'Administrador')).toMatchObject({ status: 'ok' });
    expect(find(results, 'Tarifas')).toMatchObject({ status: 'ok' });
    expect(find(results, 'Zona de servicio')).toMatchObject({
      status: 'ok',
      detail: 'Pachuca, Hidalgo',
    });
    expect(find(results, 'Respaldos')).toMatchObject({ status: 'ok' });
  });
});
