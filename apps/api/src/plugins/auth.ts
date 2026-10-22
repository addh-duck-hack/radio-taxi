import fp from 'fastify-plugin';
import jwt from '@fastify/jwt';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { TokenRole } from '@radiotaxi/shared';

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

export default fp<{ secret: string }>(async (app, opts) => {
  await app.register(jwt, { secret: opts.secret, sign: { expiresIn: '12h' } });

  app.decorate('requireRole', (...roles: TokenRole[]) => async (req, reply) => {
    try {
      await req.jwtVerify();
    } catch {
      return reply.code(401).send({ error: 'No autenticado' });
    }
    if (!roles.includes(req.user.role)) {
      return reply.code(403).send({ error: 'Sin permiso' });
    }
  });
});
