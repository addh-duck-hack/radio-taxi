import type { FastifyPluginAsync } from 'fastify';
import type { Enqueue, InboundJob } from '../queue/inbound.js';
import { parseWebhook } from './payload.js';
import { isValidSignature } from './signature.js';
import { alerts } from '../system/alerts.js';

declare module 'fastify' {
  interface FastifyRequest {
    rawBody?: Buffer;
  }
}

export interface WebhookOptions {
  verifyToken: string;
  appSecret: string;
  enqueue: Enqueue;
}

/**
 * GET  /webhooks/whatsapp — verificación de Meta (hub.challenge)
 * POST /webhooks/whatsapp — mensajes y estados: valida la firma, encola y responde 200 de inmediato
 */
export const whatsappWebhook: FastifyPluginAsync<WebhookOptions> = async (app, opts) => {
  // La firma se calcula sobre el body crudo: en este contexto se guarda antes de parsear.
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body, done) => {
    req.rawBody = body as Buffer;
    try {
      done(null, JSON.parse((body as Buffer).toString('utf8')));
    } catch {
      done(Object.assign(new Error('JSON inválido'), { statusCode: 400 }), undefined);
    }
  });

  app.get<{ Querystring: Record<string, string> }>('/', async (req, reply) => {
    const q = req.query;
    if (q['hub.mode'] === 'subscribe' && q['hub.verify_token'] === opts.verifyToken) {
      return reply.type('text/plain').send(q['hub.challenge'] ?? '');
    }
    return reply.code(403).send({ error: 'Token de verificación inválido' });
  });

  app.post('/', async (req, reply) => {
    const signature = req.headers['x-hub-signature-256'];
    if (
      !req.rawBody ||
      !isValidSignature(
        req.rawBody,
        typeof signature === 'string' ? signature : undefined,
        opts.appSecret,
      )
    ) {
      req.log.warn('webhook de WhatsApp con firma inválida');
      alerts.raise('wa.signature', {
        level: 'warning',
        title: 'Llegan avisos de WhatsApp con firma inválida',
        detail:
          'Revise WA_APP_SECRET en .env (Meta → App Settings → Basic → App Secret). Si no cambió, alguien está probando el webhook.',
        threshold: 5,
      });
      return reply.code(401).send({ error: 'Firma inválida' });
    }

    const { messages, statuses } = parseWebhook(req.body);
    const jobs: InboundJob[] = [
      ...messages.map((message) => ({ kind: 'message' as const, message })),
      ...statuses.map((status) => ({ kind: 'status' as const, status })),
    ];
    if (jobs.length) await opts.enqueue(jobs);
    return reply.code(200).send({ ok: true });
  });
};
