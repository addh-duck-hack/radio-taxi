import type { FastifyPluginAsync } from 'fastify';
import { DispatchSettingsInput, type DispatchSettings } from '@radiotaxi/shared';
import { Settings, getSettings } from '../models/index.js';

const view = (s: { dispatchMode: string; offerTimeoutS: number }): DispatchSettings => ({
  dispatchMode: s.dispatchMode as DispatchSettings['dispatchMode'],
  offerTimeoutS: s.offerTimeoutS,
});

/** Configuración del despacho. La pantalla completa de configuración llega en la Fase 6. */
export const settingsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/dispatch', { preHandler: app.requireRole('admin', 'operator') }, async () =>
    view(await getSettings()),
  );

  app.put('/dispatch', { preHandler: app.requireRole('admin') }, async (req) => {
    const input = DispatchSettingsInput.parse(req.body);
    await getSettings();
    const updated = await Settings.findOneAndUpdate({ key: 'global' }, input, {
      returnDocument: 'after',
      runValidators: true,
    });
    return view(updated!);
  });
};
