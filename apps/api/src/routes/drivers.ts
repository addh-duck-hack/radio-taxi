import type { FastifyPluginAsync } from 'fastify';
import { DriverCreateInput, DriverUpdateInput } from '@radiotaxi/shared';
import { Driver, Shift } from '../models/index.js';
import { hashSecret } from '../lib/password.js';
import { HttpError } from '../plugins/errors.js';

export const driverRoutes: FastifyPluginAsync = async (app) => {
  // La lista la usan Viajes (mapa), Historial (filtro), Turnos y Conductores
  app.get(
    '/',
    { preHandler: app.requireModule('rides', 'history', 'shifts', 'drivers') },
    async () => {
      const [drivers, shifts] = await Promise.all([
        Driver.find().sort({ name: 1 }),
        Shift.find({ open: true }).populate('vehicle'),
      ]);
      const vehicleByDriver = new Map(shifts.map((s) => [String(s.driver), s.vehicle]));
      return drivers.map((d) => ({ ...d.toJSON(), vehicle: vehicleByDriver.get(d.id) ?? null }));
    },
  );

  app.get<{ Params: { id: string } }>(
    '/:id',
    { preHandler: app.requireModule('rides', 'drivers') },
    async (req) => {
      const driver = await Driver.findById(req.params.id);
      if (!driver) throw new HttpError(404, 'Conductor no encontrado');
      return driver.toJSON();
    },
  );

  app.post('/', { preHandler: app.requireRole('admin') }, async (req, reply) => {
    const { pin, ...data } = DriverCreateInput.parse(req.body);
    const driver = await Driver.create({ ...data, pinHash: await hashSecret(pin) });
    return reply.code(201).send(driver.toJSON());
  });

  app.patch<{ Params: { id: string } }>(
    '/:id',
    { preHandler: app.requireRole('admin') },
    async (req) => {
      const { pin, ...data } = DriverUpdateInput.parse(req.body);
      const update = pin ? { ...data, pinHash: await hashSecret(pin) } : data;
      if (data.active === false) Object.assign(update, { 'live.status': 'offline' });
      const driver = await Driver.findByIdAndUpdate(req.params.id, update, {
        returnDocument: 'after',
        runValidators: true,
      });
      if (!driver) throw new HttpError(404, 'Conductor no encontrado');
      return driver.toJSON();
    },
  );
};
