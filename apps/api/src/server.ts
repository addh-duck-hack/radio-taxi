import mongoose from 'mongoose';
import { Redis } from 'ioredis';
import { loadConfig, whatsappConfig } from './config.js';
import { buildApp, type AppExtras } from './app.js';
import type { BotDeps } from './bot/engine.js';
import { RedisSessionStore } from './bot/session.js';
import { createInboundQueue } from './queue/inbound.js';
import { GoogleGeocoder, GooglePlaces, GoogleRouting } from './routing/google.js';
import { WhatsAppClient } from './whatsapp/client.js';
import { expireOffers } from './rides/lifecycle.js';
import { configureNotifier } from './notify/customer.js';
import { alerts, configureAlerts, webhookNotifier } from './system/alerts.js';
import { checkBackups, configureStatus } from './system/status.js';

const config = loadConfig();
await mongoose.connect(config.MONGODB_URI);
await mongoose.syncIndexes();

// ── Bot de WhatsApp (Fase 2): requiere credenciales de Meta + Redis ──────────
const wa = whatsappConfig(config);
const missing = [!wa && 'WA_*', !config.REDIS_URL && 'REDIS_URL'].filter(Boolean);
let redis: Redis | undefined;
let inbound: ReturnType<typeof createInboundQueue> | undefined;
const extras: AppExtras = {};
let deps: BotDeps | undefined;

if (wa && config.REDIS_URL) {
  // maxRetriesPerRequest: null lo exige BullMQ
  redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
  const mapsKey = config.GOOGLE_MAPS_API_KEY;
  deps = {
    sessions: new RedisSessionStore(redis),
    sender: new WhatsAppClient(wa),
    routing: mapsKey ? new GoogleRouting(mapsKey) : null,
    geocoder: mapsKey ? new GoogleGeocoder(mapsKey) : null,
    landmarks: mapsKey ? new GooglePlaces(mapsKey) : null,
  };
  inbound = createInboundQueue(redis, deps);
  extras.whatsapp = {
    verifyToken: wa.verifyToken,
    appSecret: wa.appSecret,
    enqueue: inbound.enqueue,
  };
}

// Dispatcher: ordena candidatos por tiempo de llegada (también sin bot de WhatsApp)
extras.routing =
  deps?.routing ??
  (config.GOOGLE_MAPS_API_KEY ? new GoogleRouting(config.GOOGLE_MAPS_API_KEY) : null);
extras.landmarks =
  deps?.landmarks ??
  (config.GOOGLE_MAPS_API_KEY ? new GooglePlaces(config.GOOGLE_MAPS_API_KEY) : null);
extras.geocoder =
  deps?.geocoder ??
  (config.GOOGLE_MAPS_API_KEY ? new GoogleGeocoder(config.GOOGLE_MAPS_API_KEY) : null);
const app = await buildApp(config, config.LOG_LEVEL, extras);

// ── Alertas (Fase 6, parte 4) ────────────────────────────────────────────────
configureAlerts({
  log: app.log,
  notifier: config.ALERT_WEBHOOK_URL ? webhookNotifier(config.ALERT_WEBHOOK_URL) : null,
});
configureStatus({
  redis: () => (redis ? redis.status === 'ready' : null),
  whatsapp: Boolean(wa && config.REDIS_URL),
  google: Boolean(config.GOOGLE_MAPS_API_KEY),
  alertWebhook: Boolean(config.ALERT_WEBHOOK_URL),
});
if (!config.ALERT_WEBHOOK_URL) {
  app.log.info('Sin ALERT_WEBHOOK_URL: las alertas solo se ven en el panel (Estado)');
}
mongoose.connection.on('disconnected', () =>
  alerts.raise('mongo', {
    level: 'critical',
    title: 'Se perdió la conexión con MongoDB',
    detail: 'La API reintenta sola. Revise el servidor de la base de datos.',
  }),
);
mongoose.connection.on('reconnected', () => alerts.resolve('mongo'));
// ioredis reintenta solo y emite "error" en cada intento: se alerta si sigue caído
redis?.on('error', (err) =>
  alerts.raise('redis', {
    level: 'critical',
    title: 'Redis no responde: el bot de WhatsApp está detenido',
    detail: `${err.message}. Revise infra/redis (docker compose ps).`,
    threshold: 3,
    windowMs: 2 * 60_000,
  }),
);
redis?.on('ready', () => alerts.resolve('redis'));
if (deps) {
  deps.log = app.log;
  configureNotifier({ sender: deps.sender, log: app.log });
  if (!deps.routing)
    app.log.warn('Sin GOOGLE_MAPS_API_KEY: el bot no calculará tarifas ni buscará direcciones');
} else {
  app.log.warn(`Bot de WhatsApp desactivado: falta ${missing.join(' y ')} en .env`);
}

await app.listen({ port: config.PORT, host: '0.0.0.0' });

// Ofertas vencidas sin respuesta: se marcan y el Dispatcher pasa al siguiente conductor.
// Un barrido cada 3 s en este proceso (sobrevive reinicios: lee la BD) en lugar de un job
// por oferta; suficiente con una sola instancia de la API.
const offerSweep = setInterval(() => {
  expireOffers().catch((err) => app.log.error({ err }, 'no se pudieron vencer las ofertas'));
}, 3_000);

// Respaldos (infra/mongo-backup): alerta si el último falló o tiene más de 26 h
const runBackupCheck = () =>
  checkBackups().catch((err) => app.log.error({ err }, 'no se pudieron revisar los respaldos'));
// Al arrancar se espera 10 min: da tiempo a levantar radiotaxi.backup en un despliegue nuevo
const firstBackupCheck = setTimeout(runBackupCheck, 10 * 60_000);
const backupCheck = setInterval(runBackupCheck, 30 * 60_000);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    clearInterval(offerSweep);
    clearTimeout(firstBackupCheck);
    clearInterval(backupCheck);
    await app.close();
    await inbound?.close();
    redis?.disconnect();
    await mongoose.disconnect();
    process.exit(0);
  });
}
