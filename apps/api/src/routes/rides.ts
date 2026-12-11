import type { FastifyPluginAsync } from 'fastify';
import {
  GeocodeInput,
  ReverseGeocodeInput,
  OPEN_RIDE_STATUSES,
  RideOfferInput,
  RidePlaceInput,
} from '@radiotaxi/shared';
import { Ride } from '../models/index.js';
import { HttpError } from '../plugins/errors.js';
import { cancelRide, offerRide, reassignRide } from '../rides/lifecycle.js';
import { rankDrivers, startDispatch } from '../dispatch/dispatcher.js';
import { editRidePlace } from '../rides/editPlace.js';
import { rideHistory, rideHistoryCsv, rideTimeline } from '../rides/history.js';
import {
  callerHistory,
  createPhoneRide,
  geocodeAddress,
  reverseGeocode,
  type PhoneOrderDeps,
} from '../rides/phoneOrder.js';

/** Finalizados que se siguen mostrando en la lista del panel. */
const RECENT_MS = 12 * 60 * 60 * 1000;

/**
 * Viajes para el panel: lista, búsqueda automática (Dispatcher), oferta a mano, reasignar,
 * corregir la dirección en el mapa y cancelar.
 */
export const rideRoutes: FastifyPluginAsync<PhoneOrderDeps> = async (app, opts) => {
  const placeDeps: PhoneOrderDeps = {
    routing: opts.routing,
    geocoder: opts.geocoder,
    landmarks: opts.landmarks,
    log: app.log,
  };
  app.addHook('preHandler', app.requireRole('admin', 'operator'));

  app.get('/', { preHandler: app.requireModule('rides') }, async () => {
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
      .populate('vehicle', 'unitNumber plate model color')
      .populate('offers.driver', 'name');
    return rides.map((r) => r.toJSON());
  });

  /** Historial (Fase 6): viajes de un rango de días con filtros, paginado. */
  app.get('/history', { preHandler: app.requireModule('history') }, async (req) =>
    rideHistory(req.query),
  );

  /** El mismo historial completo en CSV para Excel. */
  app.get('/history.csv', { preHandler: app.requireModule('history') }, async (req, reply) => {
    const csv = await rideHistoryCsv(req.query);
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="${csv.filename}"`)
      .send(csv.body);
  });

  /** Quién hizo qué y cuándo en un viaje (ofertas, cambios de estado, correcciones). */
  app.get<{ Params: { id: string } }>(
    '/:id/timeline',
    { preHandler: app.requireModule('history') },
    async (req) => rideTimeline(req.params.id),
  );

  /** Pedido por teléfono capturado por la operadora. */
  app.post('/phone', { preHandler: app.requireModule('phoneOrders') }, async (req, reply) => {
    const created = await createPhoneRide(req.body, `user:${req.user.sub}`, placeDeps);
    return reply.code(201).send(created);
  });

  /** Nombre y direcciones anteriores de quien llama (por su teléfono). */
  app.get<{ Querystring: { phone?: string } }>(
    '/caller',
    { preHandler: app.requireModule('phoneOrders') },
    async (req) => callerHistory(req.query.phone ?? ''),
  );

  /** Punto marcado en el mapa → su dirección (calle, número y colonia). */
  app.post('/reverse-geocode', { preHandler: app.requireModule('phoneOrders') }, async (req) => ({
    address: await reverseGeocode(ReverseGeocodeInput.parse(req.body), placeDeps),
  }));

  /** Dirección escrita → punto en el mapa, dentro de la zona de servicio. */
  app.post('/geocode', { preHandler: app.requireModule('phoneOrders') }, async (req) => {
    const { address } = GeocodeInput.parse(req.body);
    return geocodeAddress(address, placeDeps);
  });

  app.post<{ Params: { id: string } }>(
    '/:id/offer',
    { preHandler: app.requireModule('rides') },
    async (req) => {
      const { driverId } = RideOfferInput.parse(req.body);
      const ride = await offerRide(req.params.id, driverId, `user:${req.user.sub}`);
      return { id: ride.id, status: ride.status };
    },
  );

  /** Aprobar un pedido en revisión o reintentar uno sin unidad: búsqueda automática. */
  app.post<{ Params: { id: string } }>(
    '/:id/dispatch',
    { preHandler: app.requireModule('rides') },
    async (req) => {
      const result = await startDispatch(req.params.id, `user:${req.user.sub}`);
      const ride = await Ride.findById(req.params.id);
      return { id: req.params.id, status: ride?.status, ...result };
    },
  );

  /** Conductores libres ordenados por tiempo de llegada, para ofrecer a mano. */
  app.get<{ Params: { id: string } }>(
    '/:id/candidates',
    { preHandler: app.requireModule('rides') },
    async (req) => rankDrivers(req.params.id),
  );

  /** Quitarle el viaje al conductor que lo aceptó (antes de llegar) para dárselo a otro. */
  app.post<{ Params: { id: string } }>(
    '/:id/reassign',
    { preHandler: app.requireModule('rides') },
    async (req) => {
      const ride = await reassignRide(req.params.id, `user:${req.user.sub}`);
      return { id: ride.id, status: ride.status };
    },
  );

  /** Mover el pin de recogida o destino (y corregir el texto). */
  app.patch<{ Params: { id: string } }>(
    '/:id/place',
    { preHandler: app.requireModule('rides') },
    async (req) => {
      const input = RidePlaceInput.parse(req.body);
      const ride = await editRidePlace(req.params.id, input, `user:${req.user.sub}`, placeDeps);
      return { id: ride.id, status: ride.status, fareEstimate: ride.fareEstimate };
    },
  );

  app.post<{ Params: { id: string } }>(
    '/:id/cancel',
    { preHandler: app.requireModule('rides') },
    async (req) => {
      const ride = await Ride.findById(req.params.id);
      if (!ride) throw new HttpError(404, 'Viaje no encontrado');
      const updated = await cancelRide(ride, `user:${req.user.sub}`);
      if (!updated) throw new HttpError(409, 'El viaje cambió de estado; actualice la lista');
      return { id: updated.id, status: updated.status };
    },
  );
};
