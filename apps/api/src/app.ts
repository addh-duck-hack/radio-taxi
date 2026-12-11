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
import { botMessageRoutes } from './routes/botMessages.js';
import { paymentMethodRoutes } from './routes/paymentMethods.js';
import { rideRoutes } from './routes/rides.js';
import { chatRoutes } from './routes/chats.js';
import { reportRoutes } from './routes/reports.js';
import { driverMeRoutes } from './routes/driverMe.js';
import { attachRealtime } from './realtime/io.js';
import { configureDispatcher } from './dispatch/dispatcher.js';
import type { Geocoder, LandmarkFinder, RoutingProvider } from './routing/types.js';
import { settingsRoutes } from './routes/settings.js';
import { whatsappWebhook, type WebhookOptions } from './whatsapp/webhook.js';

export interface AppExtras {
  /** Sin esto no se registra el webhook (faltan credenciales de WhatsApp o Redis). */
  whatsapp?: WebhookOptions;
  /** Para ordenar candidatos por tiempo de llegada; sin Google se ordena por distancia. */
  routing?: RoutingProvider | null;
  /** Lugar de referencia al corregir una dirección desde el panel. */
  landmarks?: LandmarkFinder | null;
  /** Buscar direcciones escritas en los pedidos por teléfono. */
  geocoder?: Geocoder | null;
}

export async function buildApp(
  config: Pick<Config, 'JWT_SECRET' | 'PANEL_ORIGIN'>,
  logger = true,
  extras: AppExtras = {},
) {
  // Detrás de Nginx Proxy Manager: confiar en X-Forwarded-* para IP y protocolo reales
  const app = Fastify({ logger, trustProxy: true });

  await app.register(cors, { origin: config.PANEL_ORIGIN });
  await app.register(errorsPlugin);
  await app.register(authPlugin, { secret: config.JWT_SECRET });

  app.get('/health', async () => ({ ok: true }));

  // Fuera de /api/v1: lo llama Meta directo en taxi-api.duck-hack.cloud
  if (extras.whatsapp) {
    await app.register(whatsappWebhook, { ...extras.whatsapp, prefix: '/webhooks/whatsapp' });
  }

  await app.register(
    async (api) => {
      await api.register(authRoutes, { prefix: '/auth' });
      await api.register(userRoutes, { prefix: '/users' });
      await api.register(driverRoutes, { prefix: '/drivers' });
      await api.register(vehicleRoutes, { prefix: '/vehicles' });
      await api.register(shiftRoutes, { prefix: '/shifts' });
      await api.register(botMessageRoutes, { prefix: '/bot-messages' });
      await api.register(paymentMethodRoutes, { prefix: '/payment-methods' });
      await api.register(rideRoutes, {
        prefix: '/rides',
        routing: extras.routing,
        landmarks: extras.landmarks,
        geocoder: extras.geocoder,
      });
      await api.register(chatRoutes, { prefix: '/chats' });
      await api.register(reportRoutes, { prefix: '/reports' });
      await api.register(settingsRoutes, { prefix: '/settings' });
      await api.register(driverMeRoutes, { prefix: '/driver/me' });
    },
    { prefix: '/api/v1' },
  );

  // Socket.IO en /api/socket.io (conductores y panel), con el mismo JWT
  attachRealtime(app);
  configureDispatcher({ routing: extras.routing, log: app.log });

  return app;
}
