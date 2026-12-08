import type { FastifyPluginAsync } from 'fastify';
import {
  DriverAvailabilityInput,
  DriverRideStepInput,
  OfferResponseInput,
} from '@radiotaxi/shared';
import { Driver, Shift } from '../models/index.js';
import { HttpError } from '../plugins/errors.js';
import { driverMe } from '../drivers/views.js';
import { advanceRide, releaseRide, respondOffer, setDriverStatus } from '../rides/lifecycle.js';

/** Acciones de la app del conductor sobre sí mismo (token de rol `driver`). */
export const driverMeRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requireRole('driver'));
  // El token dura 7 días: un conductor desactivado en el panel queda fuera de inmediato
  app.addHook('preHandler', async (req) => {
    if (!(await Driver.exists({ _id: req.user.sub, active: true }))) {
      throw new HttpError(401, 'Conductor inactivo');
    }
  });

  app.get('/', async (req) => driverMe(req.user.sub));

  /** Interruptor Disponible / No disponible. */
  app.post('/availability', async (req) => {
    const { available } = DriverAvailabilityInput.parse(req.body);
    const id = req.user.sub;
    const driver = await Driver.findById(id);
    if (!driver || !driver.active) throw new HttpError(401, 'Conductor inactivo');
    const status = driver.live.status;

    if (available) {
      if (status === 'offline') {
        if (!(await Shift.exists({ driver: id, open: true }))) {
          throw new HttpError(
            409,
            'No tiene unidad asignada. Pida a la operadora que abra su turno.',
          );
        }
        await setDriverStatus(id, 'available', 'offline');
      }
    } else if (status !== 'offline') {
      if (status === 'offered') throw new HttpError(409, 'Conteste la oferta primero');
      if (status !== 'available') {
        throw new HttpError(409, 'Termine o suelte el viaje antes de desconectarse');
      }
      await setDriverStatus(id, 'offline', 'available');
    }
    return driverMe(id);
  });

  app.post<{ Params: { rideId: string } }>('/offers/:rideId', async (req) => {
    const { accept } = OfferResponseInput.parse(req.body);
    await respondOffer(req.params.rideId, req.user.sub, accept);
    return driverMe(req.user.sub);
  });

  app.post<{ Params: { rideId: string } }>('/rides/:rideId/status', async (req) => {
    const input = DriverRideStepInput.parse(req.body);
    await advanceRide(req.params.rideId, req.user.sub, input);
    return driverMe(req.user.sub);
  });

  app.post<{ Params: { rideId: string } }>('/rides/:rideId/release', async (req) => {
    await releaseRide(req.params.rideId, req.user.sub);
    return driverMe(req.user.sub);
  });
};
