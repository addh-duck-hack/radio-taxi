import fp from 'fastify-plugin';
import mongoose from 'mongoose';
import { ZodError } from 'zod';

export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    /** Encabezados extra de la respuesta (ej. Retry-After en un 429). */
    public headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

export default fp(async (app) => {
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: 'Datos inválidos', issues: err.issues });
    }
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).headers(err.headers).send({ error: err.message });
    }
    if (err instanceof mongoose.Error.CastError) {
      return reply.code(400).send({ error: `Valor inválido para ${err.path}` });
    }
    if ((err as { code?: number }).code === 11000) {
      const fields = Object.keys((err as { keyValue?: object }).keyValue ?? {});
      return reply.code(409).send({ error: `Ya existe un registro con ese ${fields.join(', ')}` });
    }
    const { statusCode, message } = err as { statusCode?: number; message?: string };
    if (statusCode && statusCode < 500) return reply.code(statusCode).send({ error: message });

    req.log.error(err);
    return reply.code(500).send({ error: 'Error interno' });
  });
});
