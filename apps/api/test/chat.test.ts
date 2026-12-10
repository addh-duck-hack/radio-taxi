import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ChatSummary, ChatThread } from '@radiotaxi/shared';
import { Customer, Settings, WaMessage } from '../src/models/index.js';
import { handleIncomingMessage, type BotDeps } from '../src/bot/engine.js';
import { MemorySessionStore } from '../src/bot/session.js';
import { invalidateBotTexts } from '../src/bot/texts.js';
import { describeMessage } from '../src/chat/chat.js';
import { configureNotifier } from '../src/notify/customer.js';
import { WhatsAppClient } from '../src/whatsapp/client.js';
import { bearer, startTestApp, stopTestApp, type TestContext } from './setup.js';

let ctx: TestContext;
/** Lo que se mandó a Meta: el cliente real guarda cada mensaje en WaMessage, como en producción. */
let sent: { to: string; body: unknown }[] = [];
let wamid = 0;
const fakeMeta: typeof fetch = async (_url, init) => {
  const payload = JSON.parse(String(init?.body)) as { to: string };
  sent.push({ to: payload.to, body: payload });
  return new Response(JSON.stringify({ messages: [{ id: `wamid.out.${++wamid}` }] }), {
    status: 200,
  });
};
const client = new WhatsAppClient(
  { phoneNumberId: 'PHONE', accessToken: 'TOKEN', graphVersion: 'v21.0' },
  fakeMeta,
  [],
);

beforeAll(async () => {
  ctx = await startTestApp();
  configureNotifier({ sender: client });
});
afterAll(async () => {
  configureNotifier({ sender: null });
  await stopTestApp(ctx);
});
beforeEach(async () => {
  await Promise.all([Customer.deleteMany({}), WaMessage.deleteMany({}), Settings.deleteMany({})]);
  invalidateBotTexts();
  sent = [];
});

let seq = 0;
function customer(waId: string) {
  const deps: BotDeps = {
    sessions: new MemorySessionStore(),
    sender: client,
    routing: null,
    geocoder: null,
  };
  const say = async (text: string) => {
    const before = sent.length;
    await handleIncomingMessage(
      {
        id: `wamid.in.${waId}.${++seq}`,
        from: waId,
        profileName: 'Lucía',
        timestamp: Date.now(),
        content: { kind: 'text', text },
        raw: { type: 'text', text: { body: text } },
      },
      deps,
    );
    return sent.length - before; // respuestas del bot
  };
  const id = async () => String((await Customer.findOne({ waId }))!._id);
  return { say, id };
}

const call = (method: 'GET' | 'POST', url: string, payload?: object, token = ctx.operatorToken) =>
  ctx.app.inject({ method, url: `/api/v1/chats${url}`, headers: bearer(token), payload });

describe('chat de WhatsApp en el panel', () => {
  it('pide operadora: el bot se calla, la operadora contesta y queda a su cargo', async () => {
    const lucia = customer('5217711112222');
    expect(await lucia.say('hola')).toBeGreaterThan(0);
    expect(await lucia.say('operador')).toBe(1);
    expect(await lucia.say('sigo esperando')).toBe(0); // el bot ya no contesta
    const id = await lucia.id();

    const list = (await call('GET', '/')).json() as ChatSummary[];
    expect(list[0]!.customer).toMatchObject({ id, needsHuman: true, phone: '7711112222' });
    expect(list[0]!.lastText).toBe('sigo esperando');

    const res = await call('POST', `/${id}/messages`, { text: 'Hola Lucía, ¿en qué le ayudo?' });
    expect(res.statusCode).toBe(201);
    expect(sent.at(-1)!.body).toMatchObject({ text: { body: 'Hola Lucía, ¿en qué le ayudo?' } });

    const thread = (await call('GET', `/${id}`)).json() as ChatThread;
    expect(thread.windowOpen).toBe(true);
    expect(thread.customer.humanBy?.name).toBe('Operadora');
    const last = thread.messages.at(-1)!;
    expect(last).toMatchObject({ author: 'operator', operatorName: 'Operadora', direction: 'out' });
    expect(thread.messages.map((m) => m.author)).toContain('bot');
    expect(thread.messages.filter((m) => m.author === 'customer').map((m) => m.text)).toEqual([
      'hola',
      'operador',
      'sigo esperando',
    ]);
  });

  it('al devolverlo al bot se le avisa al cliente y el bot vuelve a contestar', async () => {
    const ana = customer('5217711113333');
    await ana.say('ayuda');
    const id = await ana.id();

    expect((await call('POST', `/${id}/release`, {})).statusCode).toBe(200);
    expect(await Customer.findById(id)).toMatchObject({ needsHuman: false });
    expect(JSON.stringify(sent.at(-1)!.body)).toMatch(/asistente/);
    expect(await ana.say('hola')).toBeGreaterThan(0);

    // Sin aviso
    await ana.say('operadora');
    const before = sent.length;
    await call('POST', `/${id}/release`, { notify: false });
    expect(sent.length).toBe(before);
  });

  it('atender sin escribir también calla al bot', async () => {
    const beto = customer('5217711114444');
    await beto.say('hola');
    const id = await beto.id();
    expect((await call('POST', `/${id}/take`)).statusCode).toBe(200);
    const c = await Customer.findById(id);
    expect(c).toMatchObject({ needsHuman: true });
    expect(c!.humanBy).toBeDefined();
    expect(await beto.say('quiero un taxi')).toBe(0);
  });

  it('pasadas 24 h del último mensaje del cliente no se le puede escribir', async () => {
    const c = await Customer.create({ waId: '5217711115555', name: 'Carlos' });
    await WaMessage.collection.insertOne({
      waMessageId: 'wamid.viejo',
      customer: c._id,
      direction: 'in',
      type: 'text',
      payload: { type: 'text', text: { body: 'hola' } },
      createdAt: new Date(Date.now() - 25 * 3600_000),
      updatedAt: new Date(),
    });
    const thread = (await call('GET', `/${c.id}`)).json() as ChatThread;
    expect(thread.windowOpen).toBe(false);
    const res = await call('POST', `/${c.id}/messages`, { text: 'Hola' });
    expect(res.statusCode).toBe(409);
    expect(sent).toHaveLength(0);
  });

  it('valida el mensaje y el chat', async () => {
    const dana = customer('5217711116666');
    await dana.say('hola');
    const id = await dana.id();
    expect((await call('POST', `/${id}/messages`, { text: '   ' })).statusCode).toBe(400);
    expect((await call('GET', '/no-existe')).statusCode).toBe(404);
    expect((await call('GET', '/000000000000000000000000')).statusCode).toBe(404);
  });
});

describe('describeMessage', () => {
  it('ubicaciones y respuestas del cliente', () => {
    expect(
      describeMessage({
        direction: 'in',
        type: 'location',
        payload: {
          type: 'location',
          location: { latitude: 20.1, longitude: -98.7, name: 'Plaza' },
        },
      }),
    ).toEqual({ text: '📍 Plaza', location: { lat: 20.1, lng: -98.7 } });
    expect(
      describeMessage({
        direction: 'in',
        type: 'reply',
        payload: { type: 'interactive', interactive: { button_reply: { id: 'x', title: 'Sí' } } },
      }).text,
    ).toBe('▸ Sí');
    expect(
      describeMessage({ direction: 'in', type: 'unsupported', payload: { type: 'audio' } }).text,
    ).toMatch(/audio/);
  });

  it('botones y listas que mandó el bot', () => {
    expect(
      describeMessage({
        direction: 'out',
        type: 'buttons',
        payload: {
          type: 'interactive',
          interactive: {
            type: 'button',
            body: { text: '¿Confirma?' },
            action: {
              buttons: [{ reply: { id: 'a', title: 'Sí' } }, { reply: { id: 'b', title: 'No' } }],
            },
          },
        },
      }),
    ).toEqual({ text: '¿Confirma?', options: ['Sí', 'No'] });
    expect(
      describeMessage({
        direction: 'out',
        type: 'list',
        payload: {
          type: 'interactive',
          interactive: {
            type: 'list',
            body: { text: 'Califique' },
            action: { sections: [{ rows: [{ title: '⭐' }, { title: '⭐⭐' }] }] },
          },
        },
      }).options,
    ).toEqual(['⭐', '⭐⭐']);
  });
});

describe('horario de las operadoras (ajustes)', () => {
  const settings = (method: 'GET' | 'PUT', payload?: object, token = ctx.adminToken) =>
    ctx.app.inject({
      method,
      url: '/api/v1/settings/operator-hours',
      headers: bearer(token),
      payload,
    });
  const day = (open: boolean) => ({ open, from: '08:00', to: '20:00' });

  it('de fábrica atiende siempre; el admin lo cambia y la operadora solo lo lee', async () => {
    const first = (await settings('GET', undefined, ctx.operatorToken)).json();
    expect(first).toMatchObject({
      alwaysOpen: true,
      openNow: true,
      timezone: 'America/Mexico_City',
    });
    expect(first.days).toHaveLength(7);

    const body = { alwaysOpen: false, days: [false, true, true, true, true, true, false].map(day) };
    expect((await settings('PUT', body, ctx.operatorToken)).statusCode).toBe(403);
    const saved = await settings('PUT', body);
    expect(saved.statusCode).toBe(200);
    expect(saved.json().summary).toBe('de lunes a viernes de 08:00 a 20:00');

    const bad = await settings('PUT', { alwaysOpen: false, days: [day(true)] });
    expect(bad.statusCode).toBe(400);
  });
});
