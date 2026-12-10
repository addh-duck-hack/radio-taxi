import type { FastifyPluginAsync } from 'fastify';
import { OPEN_RIDE_STATUSES, RideOfferInput, RidePlaceInput } from '@radiotaxi/shared';
import { Ride } from '../models/index.js';
import { HttpError } from '../plugins/errors.js';
import { cancelRide, offerRide, reassignRide } from '../rides/lifecycle.js';
import { rankDrivers, startDispatch } from '../dispatch/dispatcher.js';
import { editRidePlace, type EditPlaceDeps } from '../rides/editPlace.js';

/** Finalizados que se siguen mostrando en la lista del panel. */
const RECENT_MS = 12 * 60 * 60 * 1000;

/**
 * Viajes para el panel: lista, búsqueda automática (Dispatcher), oferta a mano, reasignar,
 * corregir la dirección en el mapa y cancelar.
 */
export const rideRoutes: FastifyPluginAsync<EditPlaceDeps> = async (app, opts) => {
  const placeDeps: EditPlaceDeps = {
    routing: opts.routing,
    landmarks: opts.landmarks,
    log: app.log,
  };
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
      .populate('customer', 'name waId needsHuman')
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

  /** Aprobar un pedido en revisión o reintentar uno sin unidad: búsqueda automática. */
  app.post<{ Params: { id: string } }>('/:id/dispatch', async (req) => {
    const result = await startDispatch(req.params.id, `user:${req.user.sub}`);
    const ride = await Ride.findById(req.params.id);
    return { id: req.params.id, status: ride?.status, ...result };
  });

  /** Conductores libres ordenados por tiempo de llegada, para ofrecer a mano. */
  app.get<{ Params: { id: string } }>('/:id/candidates', async (req) => rankDrivers(req.params.id));

  /** Quitarle el viaje al conductor que lo aceptó (antes de llegar) para dárselo a otro. */
  app.post<{ Params: { id: string } }>('/:id/reassign', async (req) => {
    const ride = await reassignRide(req.params.id, `user:${req.user.sub}`);
    return { id: ride.id, status: ride.status };
  });

  /** Mover el pin de recogida o destino (y corregir el texto). */
  app.patch<{ Params: { id: string } }>('/:id/place', async (req) => {
    const input = RidePlaceInput.parse(req.body);
    const ride = await editRidePlace(req.params.id, input, `user:${req.user.sub}`, placeDeps);
    return { id: ride.id, status: ride.status, fareEstimate: ride.fareEstimate };
  });

  app.post<{ Params: { id: string } }>('/:id/cancel', async (req) => {
    const ride = await Ride.findById(req.params.id);
    if (!ride) throw new HttpError(404, 'Viaje no encontrado');
    const updated = await cancelRide(ride, `user:${req.user.sub}`);
    if (!updated) throw new HttpError(409, 'El viaje cambió de estado; actualice la lista');
    return { id: updated.id, status: updated.status };
  });
};
