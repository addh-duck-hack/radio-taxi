import type { FastifyPluginAsync } from 'fastify';
import { driverReportCsv, rideReport } from '../rides/reports.js';

/** Reportes y KPIs (Fase 6, parte 2). */
export const reportRoutes: FastifyPluginAsync = async (app) => {
  // Del admin; también de las operadoras a las que se les dé el módulo
  app.addHook('preHandler', app.requireModule('reports'));

  app.get('/rides', async (req) => rideReport(req.query));

  app.get('/drivers.csv', async (req, reply) => {
    const csv = await driverReportCsv(req.query);
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="${csv.filename}"`)
      .send(csv.body);
  });
};
