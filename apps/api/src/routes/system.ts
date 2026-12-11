import type { FastifyPluginAsync } from 'fastify';
import { alerts } from '../system/alerts.js';
import { systemStatus } from '../system/status.js';

/** Estado del sistema y alertas (Fase 6, parte 4). */
export const systemRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requireRole('admin'));

  app.get('/status', async () => systemStatus());

  /** Solo las alertas activas: el panel las consulta seguido para el aviso del menú. */
  app.get('/alerts', async () => alerts.active());
};
