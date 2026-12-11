import type { Server } from 'socket.io';

/**
 * Emisor de eventos en tiempo real. Los servicios (ofertas, estados del viaje, bot) llaman a
 * estas funciones sin saber si hay Socket.IO: en las pruebas sin servidor no hacen nada.
 */
let io: Server | null = null;

export function setRealtimeServer(server: Server | null) {
  io = server;
}

export const realtime = {
  toDriver(driverId: string, event: string, data: unknown) {
    io?.to(`driver:${driverId}`).emit(event, data);
  },
  toOperators(event: string, data: unknown) {
    io?.to('operators').emit(event, data);
  },
  /** A un usuario del panel en todas sus pestañas (room `user:{id}`). */
  toUser(userId: string, event: string, data: unknown) {
    io?.to(`user:${userId}`).emit(event, data);
  },
  /** Cierra el tiempo real de un usuario del panel (ej. al desactivarlo). */
  disconnectUser(userId: string) {
    io?.in(`user:${userId}`).disconnectSockets(true);
  },
};
