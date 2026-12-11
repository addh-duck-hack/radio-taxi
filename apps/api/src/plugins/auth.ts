import fp from 'fastify-plugin';
import jwt from '@fastify/jwt';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { userModules, type OperatorModule, type TokenRole } from '@radiotaxi/shared';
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
    /**
     * preHandler: usuario del panel con alguno de estos módulos (el admin siempre pasa). Si la
     * ruta o su plugin ya pasó por requireRole, reutiliza lo que leyó de la base.
     */
    requireModule: (
      ...modules: OperatorModule[]
    ) => (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
  interface FastifyRequest {
    /** Módulos del usuario del panel, leídos de la base en esta petición. */
    modules?: OperatorModule[];
  }
}

/** Rol y módulos actuales de un usuario del panel, o null si no existe o está desactivado. */
export async function panelAccess(userId: string) {
  const user = await User.findById(userId).select('role active modules').lean();
  return user?.active ? { role: user.role, modules: userModules(user) } : null;
}

/** Rol actual de un usuario del panel, o null si ya no existe o está desactivado. */
export async function panelRole(userId: string) {
  return (await panelAccess(userId))?.role ?? null;
}

export default fp<{ secret: string }>(async (app, opts) => {
  await app.register(jwt, { secret: opts.secret, sign: { expiresIn: '12h' } });

  /** Verifica el token y, para el panel, lee rol, activo y módulos. false si ya respondió. */
  async function authenticate(req: FastifyRequest, reply: FastifyReply): Promise<boolean> {
    if (req.modules) return true;
    try {
      await req.jwtVerify();
    } catch {
      await reply.code(401).send({ error: 'No autenticado' });
      return false;
    }
    // Usuarios del panel: rol, si sigue activo y sus módulos se leen de la base en cada
    // petición, así un cambio del admin aplica de inmediato (el token dura 12 h)
    if (req.user.role !== 'driver') {
      const access = await panelAccess(req.user.sub);
      if (!access) {
        await reply.code(401).send({ error: 'Usuario desactivado' });
        return false;
      }
      req.user.role = access.role;
      req.modules = access.modules;
    }
    return true;
  }

  app.decorate('requireRole', (...roles: TokenRole[]) => async (req, reply) => {
    if (!(await authenticate(req, reply))) return;
    if (!roles.includes(req.user.role)) {
      return reply.code(403).send({ error: 'Sin permiso' });
    }
  });

  app.decorate('requireModule', (...modules: OperatorModule[]) => async (req, reply) => {
    if (!(await authenticate(req, reply))) return;
    if (req.user.role === 'admin') return;
    if (!req.modules?.some((m) => modules.includes(m))) {
      return reply.code(403).send({ error: 'Su usuario no tiene permiso para este módulo' });
    }
  });
});
