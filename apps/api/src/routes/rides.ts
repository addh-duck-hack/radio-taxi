import type { FastifyPluginAsync } from 'fastify';
import { OPEN_RIDE_STATUSES, RideOfferInput } from '@radiotaxi/shared';
import { Ride } from '../models/index.js';
import { HttpError } from '../plugins/errors.js';
import { cancelRide, offerRide } from '../rides/lifecycle.js';

/** Finalizados que se siguen mostrando en la lista del panel. */
const RECENT_MS = 12 * 60 * 60 * 1000;

/**
 * Viajes para el panel. Fase 3: lo mínimo para operar a mano (ofrecer a un conductor y
 * cancelar). La cola completa en tiempo real, el mapa y el chat llegan en la Fase 5.
 */
export const rideRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requireRole('admin', 'operator'));

  app.get('/', async () => {
    const since = new Date(Date.now() - RECENT_MS);
    const rides = await Ride.find({
      $or: [{ status: { $in: OPEN_RIDE_STATUSES } }, { updatedAt: { $gte: since } }],
      status: { $ne: 'draft' },
    })
      .select('-events')
      .sort({ createdAt: -1 })
      .limit(200)
      .populate('customer', 'name waId')
      .populate('driver', 'name phone')
      .populate('vehicle', 'unitNumber plate')
      .populate('offers.driver', 'name');
    return rides.map((r) => r.toJSON());
  });

  app.post<{ Params: { id: string } }>('/:id/offer', async (req) => {
    const { driverId } = RideOfferInput.parse(req.body);
    const ride = await offerRide(req.params.id, driverId, `user:${req.user.sub}`);
    return { id: ride.id, status: ride.status };
  });

  app.post<{ Params: { id: string } }>('/:id/cancel', async (req) => {
    const ride = await Ride.findById(req.params.id);
    if (!ride) throw new HttpError(404, 'Viaje no encontrado');
    const updated = await cancelRide(ride, `user:${req.user.sub}`);
    if (!updated) throw new HttpError(409, 'El viaje cambió de estado; actualice la lista');
    return { id: updated.id, status: updated.status };
  });
};
