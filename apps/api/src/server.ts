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

const app = await buildApp(config, true, extras);
if (deps) {
  deps.log = app.log;
  if (!deps.routing)
    app.log.warn('Sin GOOGLE_MAPS_API_KEY: el bot no calculará tarifas ni buscará direcciones');
} else {
  app.log.warn(`Bot de WhatsApp desactivado: falta ${missing.join(' y ')} en .env`);
}

await app.listen({ port: config.PORT, host: '0.0.0.0' });

// Ofertas a conductores que vencieron sin respuesta (Fase 3: un intervalo en este proceso;
// en la Fase 4 el Dispatcher usará un job de BullMQ por oferta).
const offerSweep = setInterval(() => {
  expireOffers().catch((err) => app.log.error({ err }, 'no se pudieron vencer las ofertas'));
}, 5_000);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    clearInterval(offerSweep);
    await app.close();
    await inbound?.close();
    redis?.disconnect();
    await mongoose.disconnect();
    process.exit(0);
  });
}
