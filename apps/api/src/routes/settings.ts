import type { FastifyPluginAsync } from 'fastify';
import {
  DispatchSettingsInput,
  OperatorHoursInput,
  describeHours,
  isWithinHours,
  type DispatchSettings,
  type OperatorHoursView,
} from '@radiotaxi/shared';
import { Settings, getSettings, operatorHoursOf } from '../models/index.js';

const view = (s: { dispatchMode: string; offerTimeoutS: number }): DispatchSettings => ({
  dispatchMode: s.dispatchMode as DispatchSettings['dispatchMode'],
  offerTimeoutS: s.offerTimeoutS,
});

function hoursView(s: Parameters<typeof operatorHoursOf>[0] & { timezone: string }) {
  const hours = operatorHoursOf(s);
  return {
    ...hours,
    timezone: s.timezone,
    openNow: isWithinHours(hours, new Date(), s.timezone),
    summary: describeHours(hours),
  } satisfies OperatorHoursView;
}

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

  /** Horario de las operadoras: lo leen el panel (Chats) y el admin lo cambia. */
  app.get('/operator-hours', { preHandler: app.requireRole('admin', 'operator') }, async () =>
    hoursView(await getSettings()),
  );

  app.put('/operator-hours', { preHandler: app.requireRole('admin') }, async (req) => {
    const operatorHours = OperatorHoursInput.parse(req.body);
    await getSettings();
    const updated = await Settings.findOneAndUpdate(
      { key: 'global' },
      { operatorHours },
      { returnDocument: 'after', runValidators: true },
    );
    return hoursView(updated!);
  });
};
