import mongoose from 'mongoose';
import type { Config } from '../config.js';
import { whatsappConfig } from '../config.js';
import { Backup, Driver, User, Vehicle, getSettings, paymentMethodsOf } from '../models/index.js';
import { BACKUP_MAX_AGE_MS } from '../system/status.js';
import type { Geocoder, LandmarkFinder, RoutingProvider } from '../routing/types.js';
import { geocodeInArea } from '../routing/geocodeInArea.js';

/**
 * Verificación antes de salir a producción (Fase 6, parte 5): revisa variables, servicios
 * externos y datos con lo que de verdad está configurado. `npm run preflight` en el contenedor.
 * Cada revisión es ok, aviso (funciona pero conviene corregir) o error (algo no va a funcionar).
 */
export type CheckStatus = 'ok' | 'warn' | 'fail';

export interface CheckResult {
  group: string;
  label: string;
  status: CheckStatus;
  detail: string;
}

export interface PreflightDeps {
  config: Config;
  /** Variables que no valida config.ts (seed, respaldos). */
  env: Record<string, string | undefined>;
  http: typeof fetch;
  /** null = sin REDIS_URL. */
  redisPing: (() => Promise<string>) | null;
  google: { geocoder: Geocoder; routing: RoutingProvider; places: LandmarkFinder } | null;
}

/** Valores de .env.example y del seed: en producción no deben quedarse así. */
const EXAMPLE_JWT = 'cambia-esto-por-una-cadena-larga-y-aleatoria';
const EXAMPLE_PASSWORD = 'cambia-esto';
const DEMO_PHONES = /^55123456\d\d$/;
const FACTORY_FARE = { base: 15, perKm: 9, perMin: 2, minimum: 45 };

export async function runPreflight(deps: PreflightDeps): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  const add = (group: string, label: string, status: CheckStatus, detail: string) =>
    results.push({ group, label, status, detail });
  /** Una revisión que puede lanzar: el error queda como resultado y se sigue con las demás. */
  const attempt = async (group: string, label: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      add(group, label, 'fail', err instanceof Error ? err.message.slice(0, 300) : String(err));
    }
  };

  configChecks(deps, add);

  // ── Servicios ─────────────────────────────────────────────────────────────
  const S = 'Servicios';
  const mongo = mongoose.connection.readyState === mongoose.ConnectionStates.connected;
  add(S, 'MongoDB', mongo ? 'ok' : 'fail', mongo ? mongoose.connection.name : 'sin conexión');

  if (deps.redisPing) {
    await attempt(S, 'Redis', async () => {
      const pong = await deps.redisPing!();
      add(S, 'Redis', pong === 'PONG' ? 'ok' : 'fail', pong);
    });
  } else {
    add(S, 'Redis', 'fail', 'Falta REDIS_URL: el bot de WhatsApp no arranca');
  }

  await whatsappChecks(deps, add, attempt);
  await webhookChecks(deps, add, attempt);
  await googleChecks(deps, add, attempt);

  if (mongo) await dataChecks(add);
  return results;
}

type Add = (group: string, label: string, status: CheckStatus, detail: string) => void;
type Attempt = (group: string, label: string, fn: () => Promise<void>) => Promise<void>;

function configChecks({ config, env }: PreflightDeps, add: Add) {
  const C = 'Variables (.env)';
  if (config.JWT_SECRET === EXAMPLE_JWT) {
    add(C, 'JWT_SECRET', 'fail', 'Es el de ejemplo: genere uno con openssl rand -hex 32');
  } else if (config.JWT_SECRET.length < 32) {
    add(C, 'JWT_SECRET', 'warn', 'Muy corto: use al menos 32 caracteres (openssl rand -hex 32)');
  } else {
    add(C, 'JWT_SECRET', 'ok', `${config.JWT_SECRET.length} caracteres`);
  }

  const https = (name: string, url: string | undefined, required: boolean) => {
    if (!url) {
      add(C, name, required ? 'fail' : 'warn', 'Sin definir');
    } else if (!url.startsWith('https://')) {
      add(C, name, 'fail', `${url}: debe ser https:// (Meta y la app del conductor lo exigen)`);
    } else {
      add(C, name, 'ok', url);
    }
  };
  https('PANEL_ORIGIN', config.PANEL_ORIGIN, true);
  https('PUBLIC_API_URL', config.PUBLIC_API_URL, true);

  const db = config.MONGODB_URI.replace(/\?.*$/, '').split('/').pop() ?? '';
  if (!db) add(C, 'MONGODB_URI', 'warn', 'Sin nombre de base: se usará "test"');
  else if (/dev|test|prueba/i.test(db)) {
    add(C, 'MONGODB_URI', 'warn', `La base se llama "${db}": ¿es la de producción?`);
  } else add(C, 'MONGODB_URI', 'ok', `base "${db}"`);

  if (env.SEED_ADMIN_PASSWORD === EXAMPLE_PASSWORD) {
    add(C, 'SEED_ADMIN_PASSWORD', 'warn', 'Es la de ejemplo: cámbiela antes del seed');
  }
  if (config.LOG_LEVEL === 'debug' || config.LOG_LEVEL === 'trace') {
    add(C, 'LOG_LEVEL', 'warn', `${config.LOG_LEVEL}: genera muchos logs; en producción use info`);
  }
  add(
    C,
    'ALERT_WEBHOOK_URL',
    config.ALERT_WEBHOOK_URL ? 'ok' : 'warn',
    config.ALERT_WEBHOOK_URL
      ? new URL(config.ALERT_WEBHOOK_URL).hostname
      : 'Sin definir: las alertas solo se verán en el panel (Estado)',
  );
  add(
    C,
    'BACKUP_REMOTE',
    env.BACKUP_REMOTE ? 'ok' : 'warn',
    env.BACKUP_REMOTE || 'Sin definir: los respaldos se quedan solo en este servidor',
  );
}

async function whatsappChecks({ config, http }: PreflightDeps, add: Add, attempt: Attempt) {
  const W = 'WhatsApp (Meta)';
  const wa = whatsappConfig(config);
  if (!wa) {
    add(
      W,
      'Credenciales',
      'fail',
      'Faltan WA_PHONE_NUMBER_ID, WA_ACCESS_TOKEN, WA_APP_SECRET o WA_VERIFY_TOKEN',
    );
    return;
  }
  const graph = `https://graph.facebook.com/${wa.graphVersion}`;
  const get = async (path: string) => {
    const res = await http(`${graph}${path}`, {
      headers: { Authorization: `Bearer ${wa.accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok) {
      const e = (body?.error ?? {}) as { message?: string; code?: number };
      throw new Error(
        `Meta ${res.status}${e.code ? ` (código ${e.code})` : ''}: ${e.message ?? ''}`,
      );
    }
    return body ?? {};
  };

  await attempt(W, 'Número', async () => {
    const n = (await get(
      `/${wa.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,name_status`,
    )) as {
      display_phone_number?: string;
      verified_name?: string;
      quality_rating?: string;
      name_status?: string;
    };
    const number = n.display_phone_number ?? '?';
    const detail = `${number} · "${n.verified_name ?? '?'}" · calidad ${n.quality_rating ?? '?'}`;
    // Los números de prueba de Meta son de EE. UU. (+1 555…)
    if (/^\+?1\s?555/.test(number)) {
      add(
        W,
        'Número',
        'warn',
        `${detail}. Es el número de prueba de Meta: solo contesta a los destinatarios registrados`,
      );
    } else {
      add(W, 'Número', 'ok', detail);
    }
    if (
      n.name_status &&
      n.name_status !== 'APPROVED' &&
      n.name_status !== 'AVAILABLE_WITHOUT_REVIEW'
    ) {
      add(W, 'Nombre visible', 'warn', `Meta todavía no aprueba el nombre (${n.name_status})`);
    }
  });

  await attempt(W, 'Token', async () => {
    const d = (await get(`/debug_token?input_token=${encodeURIComponent(wa.accessToken)}`)) as {
      data?: { is_valid?: boolean; expires_at?: number; type?: string };
    };
    const t = d.data ?? {};
    if (t.is_valid === false) {
      add(W, 'Token', 'fail', 'Meta dice que el token no es válido');
    } else if (!t.expires_at) {
      add(W, 'Token', 'ok', `permanente${t.type ? ` (${t.type})` : ''}`);
    } else {
      const when = new Date(t.expires_at * 1000).toLocaleString('es-MX', {
        timeZone: 'America/Mexico_City',
      });
      add(W, 'Token', 'warn', `Vence el ${when}: genere uno permanente de System User`);
    }
  });
}

async function webhookChecks({ config, http }: PreflightDeps, add: Add, attempt: Attempt) {
  const H = 'Webhook público';
  const base = config.PUBLIC_API_URL?.replace(/\/$/, '');
  if (!base) return;
  await attempt(H, `${base}/health`, async () => {
    const res = await http(`${base}/health`, { signal: AbortSignal.timeout(10_000) });
    add(H, `${base}/health`, res.ok ? 'ok' : 'fail', `HTTP ${res.status}`);
  });
  const verify = config.WA_VERIFY_TOKEN;
  if (!verify) return;
  // La misma verificación que hace Meta al registrar el webhook
  await attempt(H, 'Verificación de Meta', async () => {
    const challenge = `preflight-${Date.now()}`;
    const qs = new URLSearchParams({
      'hub.mode': 'subscribe',
      'hub.verify_token': verify,
      'hub.challenge': challenge,
    });
    const res = await http(`${base}/webhooks/whatsapp?${qs}`, {
      signal: AbortSignal.timeout(10_000),
    });
    const text = await res.text();
    add(
      H,
      'Verificación de Meta',
      text === challenge ? 'ok' : 'fail',
      text === challenge
        ? 'el webhook responde como Meta espera'
        : `HTTP ${res.status}: ¿el dominio apunta a radiotaxi.api y el .env tiene WA_*?`,
    );
  });
}

async function googleChecks({ google }: PreflightDeps, add: Add, attempt: Attempt) {
  const G = 'Google Maps';
  if (!google) {
    add(
      G,
      'GOOGLE_MAPS_API_KEY',
      'fail',
      'Sin key: el bot no calcula tarifas ni busca direcciones',
    );
    return;
  }
  let point: { lat: number; lng: number } | null = null;
  await attempt(G, 'Geocoding API', async () => {
    const found = await geocodeInArea(google.geocoder, 'Centro');
    point = found?.location ?? null;
    add(
      G,
      'Geocoding API',
      found ? 'ok' : 'warn',
      found?.formattedAddress ?? 'Sin resultados para "Centro"',
    );
  });
  if (!point) return;
  const p = point as { lat: number; lng: number };
  await attempt(G, 'Routes API', async () => {
    const leg = await google.routing.route(p, { lat: p.lat + 0.01, lng: p.lng + 0.01 });
    add(G, 'Routes API', leg ? 'ok' : 'warn', leg ? `${leg.distanceM} m de prueba` : 'Sin ruta');
  });
  try {
    const place = await google.places.near(p);
    add(
      G,
      'Places API',
      'ok',
      place ? `Cerca de ${place.name}` : 'sin lugares cerca del punto de prueba',
    );
  } catch (err) {
    // Opcional: sin Places el conductor solo ve la dirección corta
    add(
      G,
      'Places API',
      'warn',
      `No disponible (sin "Cerca de…"): ${(err as Error).message.slice(0, 160)}`,
    );
  }
}

async function dataChecks(add: Add) {
  const D = 'Datos y configuración';
  const admins = await User.find({ role: 'admin', active: true }).select('email').lean();
  if (!admins.length)
    add(D, 'Administrador', 'fail', 'No hay ningún admin activo: corra npm run seed');
  else if (admins.every((a) => a.email.endsWith('@radiotaxi.local'))) {
    add(
      D,
      'Administrador',
      'warn',
      `Correo de ejemplo (${admins[0]!.email}): cámbielo en Usuarios`,
    );
  } else add(D, 'Administrador', 'ok', `${admins.length} activo(s)`);

  const demoUser = await User.exists({ email: 'operadora@radiotaxi.local' });
  const demoDrivers = await Driver.countDocuments({ phone: DEMO_PHONES, active: true });
  if (demoUser || demoDrivers) {
    add(
      D,
      'Datos de prueba',
      'warn',
      'Hay usuarios o conductores del seed de prueba: desactívelos',
    );
  }

  const [drivers, vehicles] = await Promise.all([
    Driver.countDocuments({ active: true, phone: { $not: DEMO_PHONES } }),
    Vehicle.countDocuments({ active: true }),
  ]);
  add(
    D,
    'Conductores',
    drivers ? 'ok' : 'warn',
    drivers ? `${drivers} activos` : 'No hay conductores dados de alta',
  );
  add(
    D,
    'Unidades',
    vehicles ? 'ok' : 'warn',
    vehicles ? `${vehicles} activas` : 'No hay unidades dadas de alta',
  );

  const s = await getSettings();
  const fare = s.fare!;
  const factory = (Object.keys(FACTORY_FARE) as (keyof typeof FACTORY_FARE)[]).every(
    (k) => fare[k] === FACTORY_FARE[k],
  );
  add(
    D,
    'Tarifas',
    factory ? 'warn' : 'ok',
    factory
      ? 'Son las de fábrica: capture las del cliente en Configuración'
      : `banderazo $${fare.base}, $${fare.perKm}/km, $${fare.perMin}/min, mínima $${fare.minimum}`,
  );
  add(
    D,
    'Zona de servicio',
    s.serviceArea ? 'ok' : 'warn',
    s.serviceArea || 'Sin texto de zona: "Calle Hidalgo 10" puede salir en otro estado',
  );
  if (!paymentMethodsOf(s).some((m) => m.active)) {
    add(D, 'Formas de pago', 'fail', 'Ninguna activa: el bot no puede terminar un pedido');
  }

  const lastOk = await Backup.findOne({ ok: true }).sort({ at: -1 }).lean();
  const fresh = lastOk && Date.now() - lastOk.at.getTime() < BACKUP_MAX_AGE_MS;
  add(
    D,
    'Respaldos',
    fresh ? 'ok' : 'warn',
    lastOk
      ? `último ${lastOk.at.toISOString().slice(0, 16).replace('T', ' ')} UTC${lastOk.offsite ? ', copiado fuera' : ', solo local'}`
      : 'Ninguno: levante radiotaxi.backup',
  );
}
