import type { FastifyPluginAsync } from 'fastify';
import { VehicleCreateInput, VehicleUpdateInput } from '@radiotaxi/shared';
import { Vehicle } from '../models/index.js';
import { HttpError } from '../plugins/errors.js';

export const vehicleRoutes: FastifyPluginAsync = async (app) => {
  // La lista la usan Turnos y Unidades
  app.get('/', { preHandler: app.requireModule('shifts', 'vehicles') }, async () =>
    (await Vehicle.find().sort({ unitNumber: 1 })).map((v) => v.toJSON()),
  );

  app.post('/', { preHandler: app.requireRole('admin') }, async (req, reply) => {
    const vehicle = await Vehicle.create(VehicleCreateInput.parse(req.body));
    return reply.code(201).send(vehicle.toJSON());
  });

  app.patch<{ Params: { id: string } }>(
    '/:id',
    { preHandler: app.requireRole('admin') },
    async (req) => {
      const vehicle = await Vehicle.findByIdAndUpdate(
        req.params.id,
        VehicleUpdateInput.parse(req.body),
        { returnDocument: 'after', runValidators: true },
      );
      if (!vehicle) throw new HttpError(404, 'Unidad no encontrada');
      return vehicle.toJSON();
    },
  );
};
