/**
 * Verificación antes de salir a producción (Fase 6, parte 5). En el servidor:
 *   docker compose exec radiotaxi.api npm run preflight
 * Sale con código 1 si hay algún error, para poder usarlo en un script de despliegue.
 */
import mongoose from 'mongoose';
import { Redis } from 'ioredis';
import { loadConfig } from '../src/config.js';
import { runPreflight, type CheckStatus } from '../src/preflight/checks.js';
import { GoogleGeocoder, GooglePlaces, GoogleRouting } from '../src/routing/google.js';

const config = loadConfig();
await mongoose
  .connect(config.MONGODB_URI, { serverSelectionTimeoutMS: 8000 })
  .catch(() => undefined);

const redis = config.REDIS_URL
  ? new Redis(config.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 5000,
      // Una sola vez: si no conecta, se reporta y se sigue
      retryStrategy: () => null,
    })
  : null;
const key = config.GOOGLE_MAPS_API_KEY;

const results = await runPreflight({
  config,
  env: process.env,
  http: fetch,
  redisPing: redis
    ? async () => (await redis.connect().catch(() => undefined), redis.ping())
    : null,
  google: key
    ? {
        geocoder: new GoogleGeocoder(key),
        routing: new GoogleRouting(key),
        places: new GooglePlaces(key),
      }
    : null,
});

const ICON: Record<CheckStatus, string> = { ok: '✅', warn: '⚠️ ', fail: '❌' };
let group = '';
for (const r of results) {
  if (r.group !== group) {
    group = r.group;
    console.log(`\n${group}`);
  }
  console.log(`  ${ICON[r.status]} ${r.label}: ${r.detail}`);
}
const count = (s: CheckStatus) => results.filter((r) => r.status === s).length;
console.log(`\n${count('ok')} bien · ${count('warn')} avisos · ${count('fail')} errores`);
if (count('fail') === 0) {
  console.log(
    count('warn')
      ? 'Funciona; revise los avisos antes de abrir al público.'
      : 'Listo para producción.',
  );
}

redis?.disconnect();
await mongoose.disconnect();
process.exit(count('fail') ? 1 : 0);
