import { randomUUID } from 'node:crypto';
import type { FastifyRequest } from 'fastify';

/**
 * Logs estructurados (Fase 6, parte 4): JSON de pino, uno por línea, para `docker compose logs`.
 * - Nivel con LOG_LEVEL (info por defecto; debug para investigar).
 * - La URL se registra sin query string: ahí viajan teléfonos y nombres de búsquedas del panel y
 *   el hub.verify_token de Meta.
 * - Contraseñas, PIN y tokens se ocultan si alguien llega a registrar un body.
 */
export function loggerOptions(level = 'info') {
  return {
    level,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        '*.password',
        '*.current',
        '*.pin',
        '*.token',
        '*.accessToken',
      ],
      censor: '[oculto]',
    },
    serializers: {
      req(req: FastifyRequest) {
        return { method: req.method, url: req.url.split('?')[0], ip: req.ip };
      },
    },
  };
}

/** Respeta el X-Request-Id que mande un proxy (si es razonable) para seguir una petición. */
export function requestId(req: { headers: Record<string, string | string[] | undefined> }) {
  const h = req.headers['x-request-id'];
  return typeof h === 'string' && /^[\w.-]{8,64}$/.test(h) ? h : randomUUID();
}
