import type { FastifyPluginAsync } from 'fastify';
import {
  DispatchSettingsInput,
  OperatorHoursInput,
  SettingsInput,
  describeHours,
  isWithinHours,
  type DispatchSettings,
  type OperatorHoursView,
  type SettingsView,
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

type SettingsDocument = NonNullable<Awaited<ReturnType<typeof getSettings>>>;

function settingsView(s: SettingsDocument): SettingsView {
  const f = s.fare!;
  const b = s.serviceBounds;
  const bounds =
    b && [b.south, b.west, b.north, b.east].every((n) => typeof n === 'number')
      ? { south: b.south!, west: b.west!, north: b.north!, east: b.east! }
      : null;
  return {
    fare: {
      base: f.base,
      perKm: f.perKm,
      perMin: f.perMin,
      minimum: f.minimum,
      nightSurcharge: f.nightSurcharge,
      nightStart: f.nightStart,
      nightEnd: f.nightEnd,
      roundTo: f.roundTo,
    },
    dispatchMode: s.dispatchMode as SettingsView['dispatchMode'],
    offerTimeoutS: s.offerTimeoutS,
    radiiM: [...s.radiiM],
    maxCandidates: s.maxCandidates,
    gpsStaleS: s.gpsStaleS,
    requireDestination: s.requireDestination,
    serviceArea: s.serviceArea,
    serviceBounds: bounds,
    timezone: s.timezone,
    updatedAt: s.updatedAt?.toISOString() ?? null,
  };
}

/** Configuración de la central: tarifas, despacho y zona de servicio (Fase 6, parte 3). */
export const settingsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/', { preHandler: app.requireRole('admin') }, async () =>
    settingsView(await getSettings()),
  );

  /** Cambios parciales: aplican al siguiente pedido u oferta. */
  app.put('/', { preHandler: app.requireRole('admin') }, async (req) => {
    const { serviceBounds, ...input } = SettingsInput.parse(req.body);
    await getSettings();
    const update: Record<string, unknown> = { $set: input };
    if (serviceBounds) update.$set = { ...input, serviceBounds };
    if (serviceBounds === null) update.$unset = { serviceBounds: 1 };
    const updated = await Settings.findOneAndUpdate({ key: 'global' }, update, {
      returnDocument: 'after',
      runValidators: true,
    });
    const fields = [
      ...Object.keys(input),
      ...(serviceBounds !== undefined ? ['serviceBounds'] : []),
    ];
    req.log.info({ fields, by: req.user.sub }, 'configuración actualizada');
    return settingsView(updated!);
  });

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
