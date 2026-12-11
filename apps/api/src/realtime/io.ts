import { Server, type Socket } from 'socket.io';
import type { FastifyInstance } from 'fastify';
import { DriverLocationInput, LOCATION_EVENT, SOCKET_PATH } from '@radiotaxi/shared';
import { panelRole, type TokenPayload } from '../plugins/auth.js';
import { updateDriverLocation } from '../drivers/location.js';
import { setRealtimeServer } from './emitter.js';

type AuthedSocket = Socket & { data: { user: TokenPayload } };

/**
 * Socket.IO sobre el servidor HTTP de Fastify, autenticado con el mismo JWT.
 * Rooms: `driver:{id}` para cada conductor y `operators` para el panel.
 */
export function attachRealtime(app: FastifyInstance) {
  const server = new Server(app.server, {
    path: SOCKET_PATH,
    // Mismo origen (detrás de nginx); sin CORS
    serveClient: false,
    pingInterval: 20_000,
    pingTimeout: 20_000,
  });

  server.use(async (socket, next) => {
    const token = (socket.handshake.auth as { token?: unknown }).token;
    try {
      if (typeof token !== 'string') throw new Error('sin token');
      const user = app.jwt.verify<TokenPayload>(token);
      // Un usuario del panel desactivado no vuelve a conectarse aunque su token siga vigente
      if (user.role !== 'driver' && !(await panelRole(user.sub))) throw new Error('desactivado');
      socket.data.user = user;
      next();
    } catch {
      next(new Error('No autenticado'));
    }
  });

  server.on('connection', (socket: AuthedSocket) => {
    const { sub, role } = socket.data.user;
    if (role === 'driver') {
      void socket.join(`driver:${sub}`);
      socket.on(LOCATION_EVENT, async (payload: unknown, ack?: (r: unknown) => void) => {
        const parsed = DriverLocationInput.safeParse(payload);
        if (!parsed.success) return ack?.({ ok: false, error: 'Ubicación inválida' });
        try {
          const ok = await updateDriverLocation(sub, parsed.data);
          ack?.({ ok });
        } catch (err) {
          app.log.error({ err, driver: sub }, 'no se pudo guardar la ubicación');
          ack?.({ ok: false, error: 'Error interno' });
        }
      });
    } else {
      void socket.join(['operators', `user:${sub}`]);
    }
  });

  setRealtimeServer(server);
  // Cerrar los websockets antes que Fastify (si no, el cierre del servidor HTTP se queda esperando).
  // Se cierra el transporte y no se usa disconnectSockets(): ese "desconectado por el servidor"
  // hace que el cliente NO reintente, y al actualizar la API los conductores quedaban fuera.
  // Tampoco server.close(): cierra el servidor HTTP, que es de Fastify.
  app.addHook('preClose', async () => {
    server.engine.close();
    setRealtimeServer(null);
  });
  return server;
}
