import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import type { InboundJob } from '../src/queue/inbound.js';
import { sign } from '../src/whatsapp/signature.js';
import { textMessage, webhookBody } from './fixtures.js';

const APP_SECRET = 'app-secret';
const VERIFY_TOKEN = 'verify-token';
let app: FastifyInstance;
const queued: InboundJob[] = [];

beforeAll(async () => {
  app = await buildApp(
    { JWT_SECRET: 'test-secret-de-al-menos-16', PANEL_ORIGIN: 'http://localhost' },
    false,
    {
      whatsapp: {
        appSecret: APP_SECRET,
        verifyToken: VERIFY_TOKEN,
        enqueue: async (jobs) => void queued.push(...jobs),
      },
    },
  );
});
afterAll(() => app.close());

const post = (body: string, signature?: string) =>
  app.inject({
    method: 'POST',
    url: '/webhooks/whatsapp',
    headers: {
      'content-type': 'application/json',
      ...(signature ? { 'x-hub-signature-256': signature } : {}),
    },
    payload: body,
  });

describe('GET /webhooks/whatsapp (verificación de Meta)', () => {
  it('regresa el challenge con el token correcto', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=12345`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('12345');
  });

  it('rechaza un token incorrecto', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=otro&hub.challenge=12345',
    });
    expect(res.statusCode).toBe(403);
  });
});

describe('POST /webhooks/whatsapp', () => {
  it('rechaza firma ausente o inválida sin encolar nada', async () => {
    const body = JSON.stringify(webhookBody([textMessage('wamid.x', 'Hola')]));
    expect((await post(body)).statusCode).toBe(401);
    expect((await post(body, sign(body, 'otro-secreto'))).statusCode).toBe(401);
    expect(queued).toHaveLength(0);
  });

  it('con firma válida responde 200 y encola mensajes y estados', async () => {
    const body = JSON.stringify(
      webhookBody(
        [textMessage('wamid.1', 'Hola')],
        [{ id: 'wamid.out', status: 'read', recipient_id: '525512345678' }],
      ),
    );
    const res = await post(body, sign(body, APP_SECRET));
    expect(res.statusCode).toBe(200);
    expect(queued.map((j) => j.kind)).toEqual(['message', 'status']);
    expect(queued[0]).toMatchObject({
      kind: 'message',
      message: { id: 'wamid.1', from: '5215512345678' },
    });
  });

  it('JSON inválido → 400', async () => {
    const body = '{no es json';
    expect((await post(body, sign(body, APP_SECRET))).statusCode).toBe(400);
  });

  it('no cambia el parser JSON del resto de la API', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'no-valido', password: 'x' },
    });
    expect(res.statusCode).toBe(400); // validación Zod, no error de parser
  });
});
