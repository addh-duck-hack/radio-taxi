import Fastify from 'fastify';
import cors from '@fastify/cors';
import type { Config } from './config.js';
import authPlugin from './plugins/auth.js';
import errorsPlugin from './plugins/errors.js';
import { authRoutes } from './routes/auth.js';
import { userRoutes } from './routes/users.js';
import { driverRoutes } from './routes/drivers.js';
import { vehicleRoutes } from './routes/vehicles.js';
import { shiftRoutes } from './routes/shifts.js';

export async function buildApp(config: Pick<Config, 'JWT_SECRET' | 'PANEL_ORIGIN'>, logger = true) {
  // Detrás de Nginx Proxy Manager: confiar en X-Forwarded-* para IP y protocolo reales
  const app = Fastify({ logger, trustProxy: true });

  await app.register(cors, { origin: config.PANEL_ORIGIN });
  await app.register(errorsPlugin);
  await app.register(authPlugin, { secret: config.JWT_SECRET });

  app.get('/health', async () => ({ ok: true }));

  await app.register(
    async (api) => {
      await api.register(authRoutes, { prefix: '/auth' });
      await api.register(userRoutes, { prefix: '/users' });
      await api.register(driverRoutes, { prefix: '/drivers' });
      await api.register(vehicleRoutes, { prefix: '/vehicles' });
      await api.register(shiftRoutes, { prefix: '/shifts' });
    },
    { prefix: '/api/v1' },
  );

  return app;
}
