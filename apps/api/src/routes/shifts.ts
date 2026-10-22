import type { FastifyPluginAsync } from 'fastify';
import { ShiftStartInput } from '@radiotaxi/shared';
import { Driver, Shift, Vehicle } from '../models/index.js';
import { HttpError } from '../plugins/errors.js';

/** Asignación unidad ↔ conductor por turno. */
export const shiftRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requireRole('admin', 'operator'));

  app.get('/', async () => {
    const shifts = await Shift.find({ open: true }).populate('driver').populate('vehicle');
    return shifts.map((s) => s.toJSON());
  });

  app.post('/', async (req, reply) => {
    const { driverId, vehicleId } = ShiftStartInput.parse(req.body);
    const [driver, vehicle] = await Promise.all([
      Driver.findOne({ _id: driverId, active: true }),
      Vehicle.findOne({ _id: vehicleId, active: true }),
    ]);
    if (!driver) throw new HttpError(404, 'Conductor no encontrado o inactivo');
    if (!vehicle) throw new HttpError(404, 'Unidad no encontrada o inactiva');

    try {
      const shift = await Shift.create({ driver: driverId, vehicle: vehicleId });
      await shift.populate(['driver', 'vehicle']);
      return reply.code(201).send(shift.toJSON());
    } catch (err) {
      if ((err as { code?: number }).code === 11000) {
        throw new HttpError(409, 'El conductor o la unidad ya tienen un turno abierto');
      }
      throw err;
    }
  });

  app.post<{ Params: { id: string } }>('/:id/end', async (req) => {
    const shift = await Shift.findOneAndUpdate(
      { _id: req.params.id, open: true },
      { open: false, endedAt: new Date() },
      { returnDocument: 'after' },
    );
    if (!shift) throw new HttpError(404, 'Turno no encontrado o ya cerrado');
    await Driver.updateOne({ _id: shift.driver }, { 'live.status': 'offline' });
    return shift.toJSON();
  });
};
