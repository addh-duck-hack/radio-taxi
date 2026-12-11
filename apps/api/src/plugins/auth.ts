import fp from 'fastify-plugin';
import jwt from '@fastify/jwt';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { TokenRole } from '@radiotaxi/shared';
import { User } from '../models/index.js';

export interface TokenPayload {
  sub: string;
  role: TokenRole;
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: TokenPayload;
    user: TokenPayload;
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    /** preHandler: exige un token válido con alguno de los roles indicados. */
    requireRole: (
      ...roles: TokenRole[]
    ) => (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

/** Rol actual de un usuario del panel, o null si ya no existe o está desactivado. */
export async function panelRole(userId: string) {
  const user = await User.findById(userId).select('role active').lean();
  return user?.active ? user.role : null;
}

export default fp<{ secret: string }>(async (app, opts) => {
  await app.register(jwt, { secret: opts.secret, sign: { expiresIn: '12h' } });

  app.decorate('requireRole', (...roles: TokenRole[]) => async (req, reply) => {
    try {
      await req.jwtVerify();
    } catch {
      return reply.code(401).send({ error: 'No autenticado' });
    }
    // Usuarios del panel: el rol y si sigue activo se leen de la base en cada petición, así
    // desactivar a alguien o cambiarle el rol aplica de inmediato (el token dura 12 h)
    if (req.user.role !== 'driver') {
      const role = await panelRole(req.user.sub);
      if (!role) return reply.code(401).send({ error: 'Usuario desactivado' });
      req.user.role = role;
    }
    if (!roles.includes(req.user.role)) {
      return reply.code(403).send({ error: 'Sin permiso' });
    }
  });
});
