import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { handleIncomingMessage, type BotDeps } from '../src/bot/engine.js';
import { MemorySessionStore } from '../src/bot/session.js';
import { DEFAULT_PAYMENT_METHODS } from '@radiotaxi/shared';
import {
  BotText,
  Customer,
  Driver,
  Ride,
  Settings,
  Shift,
  Vehicle,
  WaMessage,
} from '../src/models/index.js';
import { invalidateBotTexts } from '../src/bot/texts.js';
import { processInbound } from '../src/queue/inbound.js';
import type { Geocoder, LandmarkFinder, RoutingProvider } from '../src/routing/types.js';
import { WhatsAppApiError, WhatsAppClient, type OutgoingMessage } from '../src/whatsapp/client.js';
import type { IncomingContent } from '../src/whatsapp/payload.js';

let mongo: MongoMemoryServer;
beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await mongoose.syncIndexes();
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

const ZOCALO = { lat: 19.4326, lng: -99.1332 };
const DESTINO = { lat: 19.4204, lng: -99.1821 };
// IDs únicos entre conversaciones: un ID repetido se ignora (idempotencia)
let seq = 0;

/** Arma un cliente de WhatsApp simulado con su propio número y bandeja de salida. */
function chat(waId: string, overrides: Partial<BotDeps> = {}) {
  const outbox: OutgoingMessage[] = [];
  const routing: RoutingProvider = {
    route: async () => ({ distanceM: 6200, durationS: 840 }),
    matrix: async () => [],
  };
  const geocoder: Geocoder = {
    geocode: async (address) =>
      address.toLowerCase().includes('no existe')
        ? null
        : { location: DESTINO, formattedAddress: `${address}, CDMX`, approximate: false },
    reverse: async () => null,
  };
  const deps: BotDeps = {
    sessions: new MemorySessionStore(),
    sender: { send: async (_to, m) => void outbox.push(m) },
    routing,
    geocoder,
    now: () => new Date('2026-12-04T18:00:00Z'), // mediodía en CDMX
    ...overrides,
  };

  const say = async (content: IncomingContent | string, id = `wamid.${waId}.${++seq}`) => {
    const c: IncomingContent =
      typeof content === 'string' ? { kind: 'text', text: content } : content;
    const before = outbox.length;
    await handleIncomingMessage(
      { id, from: waId, profileName: 'Cliente', timestamp: Date.now(), content: c, raw: {} },
      deps,
    );
    return outbox.slice(before);
  };
  const tap = (id: string) => say({ kind: 'reply', id, title: id });
  const share = (p: { lat: number; lng: number }, address?: string) =>
    say({ kind: 'location', ...p, address });

  return { say, tap, share, outbox, deps };
}

const bodyOf = (m: OutgoingMessage | undefined) => (m && 'body' in m ? m.body : '');
const buttonIds = (m: OutgoingMessage | undefined) =>
  m?.type === 'buttons' ? m.buttons.map((b) => b.id) : [];
const buttonTitles = (m: OutgoingMessage | undefined) =>
  m?.type === 'buttons' ? m.buttons.map((b) => b.title) : [];

const setPaymentMethods = (methods: { key: string; label: string; active: boolean }[]) =>
  Settings.findOneAndUpdate({ key: 'global' }, { paymentMethods: methods }, { upsert: true });

describe('bot: pedido completo', () => {
  it('ubicación → referencias → destino escrito → pago → confirmar crea el viaje en revisión', async () => {
    const waId = '5215500000001';
    const { say, tap, share } = chat(waId);

    let out = await say('Hola');
    expect(out[0]).toEqual({
      type: 'text',
      body: '¡Hola! 🚕 Bienvenido a nuestro servicio de taxi.',
    });
    expect(out[1]!.type).toBe('location_request');

    out = await share(ZOCALO, 'Plaza de la Constitución');
    expect(bodyOf(out[0])).toContain('referencia');

    out = await say('Portón azul, frente a la farmacia');
    expect(out[0]!.type).toBe('location_request');
    expect(bodyOf(out[0])).toContain('sin destino');

    out = await say('Av. Reforma 222');
    expect(out[0]!.type).toBe('location'); // pin en el mapa
    expect(buttonIds(out[1])).toEqual(['place_yes', 'place_no']);

    // Solo Efectivo está activo (de fábrica): no pregunta la forma de pago, va al resumen
    out = await tap('place_yes');
    expect(bodyOf(out[0])).toContain('~$100'); // 6.2 km, 14 min al mediodía
    expect(bodyOf(out[0])).toContain('Portón azul');
    expect(bodyOf(out[0])).toContain('Efectivo');
    expect(buttonIds(out[0])).toEqual(['confirm_yes', 'confirm_change', 'confirm_cancel']);

    out = await tap('confirm_yes');
    expect(bodyOf(out[0])).toContain('Recibimos su pedido');

    const customer = await Customer.findOne({ waId });
    expect(customer!.phone).toBe('5500000001');
    const ride = await Ride.findOne({ customer: customer!._id });
    expect(ride).toMatchObject({
      status: 'pending_review',
      channel: 'whatsapp',
      fareEstimate: 100,
      distanceM: 6200,
      durationS: 840,
      paymentMethod: 'cash',
    });
    expect(ride!.origin.references).toBe('Portón azul, frente a la farmacia');
    expect(ride!.origin.location!.coordinates).toEqual([ZOCALO.lng, ZOCALO.lat]);
    expect(ride!.destination!.text).toBe('Av. Reforma 222, CDMX');
    expect(customer!.lastOrigin!.text).toBe('Plaza de la Constitución');
  });

  it('con un viaje activo informa el estado y permite cancelarlo', async () => {
    const waId = '5215500000001'; // mismo cliente del caso anterior
    const { say, tap } = chat(waId);

    let out = await say('Hola');
    expect(bodyOf(out[0])).toContain('buscando unidad');
    expect(buttonIds(out[0])).toEqual(['cancel_ride']);

    out = await tap('cancel_ride');
    expect(bodyOf(out[0])).toContain('cancelado');

    const customer = await Customer.findOne({ waId });
    const ride = await Ride.findOne({ customer: customer!._id });
    expect(ride!.status).toBe('cancelled');
    expect(ride!.events.at(-1)).toMatchObject({ type: 'status:cancelled', actor: 'customer' });
  });

  it('cliente recurrente: misma dirección de la vez pasada y sin destino', async () => {
    const waId = '5215500000001';
    const { say, tap } = chat(waId);

    let out = await say('Buenas');
    expect(bodyOf(out[0])).toContain('Bienvenido');
    expect(buttonIds(out[1])).toEqual(['last_origin_yes', 'last_origin_no']);
    expect(bodyOf(out[1])).toContain('Plaza de la Constitución');

    out = await tap('last_origin_yes');
    expect(out[0]!.type).toBe('location_request'); // pregunta el destino

    out = await say('Sin destino');
    expect(bodyOf(out[0])).toContain('Tarifa: por taxímetro');

    await tap('confirm_yes');

    const customer = await Customer.findOne({ waId });
    const ride = await Ride.findOne({ customer: customer!._id, status: 'pending_review' });
    expect(ride!.destination).toBeUndefined();
    expect(ride!.fareEstimate).toBeUndefined();
    expect(ride!.paymentMethod).toBe('cash');
    expect(ride!.origin.references).toBe('Portón azul, frente a la farmacia');
  });
});

describe('bot: casos especiales', () => {
  it('un mensaje repetido por Meta se procesa una sola vez', async () => {
    const { say, outbox } = chat('5215500000002');
    await say('Hola', 'wamid.repetido');
    await say('Hola', 'wamid.repetido');
    expect(outbox).toHaveLength(2); // bienvenida + pedir ubicación, una sola vez
    expect(await WaMessage.countDocuments({ waMessageId: 'wamid.repetido' })).toBe(1);
  });

  it('si falla a medias, el reintento de la cola vuelve a procesar el mensaje', async () => {
    let fail = true;
    const outbox: OutgoingMessage[] = [];
    const { deps } = chat('5215500000012', {
      sender: {
        send: async (_to, m) => {
          if (fail) throw new Error('Meta no responde');
          outbox.push(m);
        },
      },
    });
    const message = {
      id: 'wamid.reintento',
      from: '5215500000012',
      timestamp: Date.now(),
      content: { kind: 'text' as const, text: 'Hola' },
      raw: {},
    };
    await expect(handleIncomingMessage(message, deps)).rejects.toThrow('Meta no responde');

    fail = false;
    await handleIncomingMessage(message, deps); // reintento de BullMQ
    expect(outbox).toHaveLength(2);
    expect(outbox[1]!.type).toBe('location_request'); // sigue en el saludo, no tomó "Hola" como dirección
    await handleIncomingMessage(message, deps); // reenvío de Meta ya atendido
    expect(outbox).toHaveLength(2);
  });

  it('si falla el aviso final, el viaje no se duplica', async () => {
    let failFinal = false;
    const waId = '5215500000013';
    const { say, share, tap, deps } = chat(waId);
    const send = deps.sender.send.bind(deps.sender);
    deps.sender = {
      send: async (to, m, ctx) => {
        if (failFinal) throw new Error('Meta no responde');
        return send(to, m, ctx);
      },
    };
    await say('Hola');
    await share(ZOCALO);
    await say('no');
    await say('sin destino');
    failFinal = true;
    await tap('confirm_yes'); // no lanza error
    const customer = await Customer.findOne({ waId });
    expect(await Ride.countDocuments({ customer: customer!._id })).toBe(1);
  });

  it('"operador" marca al cliente para atención humana y el bot deja de contestar', async () => {
    const waId = '5215500000003';
    const { say } = chat(waId);
    await say('Hola');
    let out = await say('Operador');
    expect(bodyOf(out[0])).toContain('operadora');
    expect((await Customer.findOne({ waId }))!.needsHuman).toBe(true);

    out = await say('¿Hay alguien?');
    expect(out).toHaveLength(0);
    // El mensaje sí queda guardado para que la operadora lo vea en el panel
    const customer = await Customer.findOne({ waId });
    expect(await WaMessage.countDocuments({ customer: customer!._id, direction: 'in' })).toBe(3);
  });

  it('fuera del horario de las operadoras dice el horario y el bot sigue atendiendo', async () => {
    // El reloj del bot es viernes 12:00 en CDMX; ese día no hay operadoras
    const closed = { open: false, from: '07:00', to: '22:00' };
    const open = { open: true, from: '07:00', to: '22:00' };
    await Settings.deleteMany({});
    await Settings.create({
      operatorHours: { alwaysOpen: false, days: [closed, open, open, open, open, closed, closed] },
    });
    try {
      const waId = '5215500000013';
      const { say } = chat(waId);
      const out = await say('operador');
      expect(bodyOf(out[0])).toContain('de lunes a jueves de 07:00 a 22:00');
      expect((await Customer.findOne({ waId }))!.needsHuman).toBe(false);
      expect(await say('Hola')).not.toHaveLength(0);
    } finally {
      await Settings.deleteMany({});
    }
  });

  it('"cancelar" a media conversación borra la sesión', async () => {
    const { say, deps } = chat('5215500000004');
    await say('Hola');
    const out = await say('cancelar');
    expect(bodyOf(out[0])).toContain('cancelado');
    expect(await deps.sessions.get('5215500000004')).toBeNull();
  });

  it('"cancelar" sin pedido en curso', async () => {
    const { say } = chat('5215500000005');
    const out = await say('Cancelar');
    expect(bodyOf(out[0])).toContain('No tiene ningún pedido');
  });

  it('dirección no encontrada vuelve a pedirla', async () => {
    const { say } = chat('5215500000006');
    await say('Hola');
    const out = await say('Calle que no existe 123');
    expect(bodyOf(out[0])).toContain('No encontré esa dirección');
  });

  it('"No, no es aquí" vuelve a pedir el origen', async () => {
    const { say, tap } = chat('5215500000007');
    await say('Hola');
    await say('Av. Juárez 10');
    const out = await tap('place_no');
    expect(out[0]!.type).toBe('location_request');
  });

  it('tipos no soportados (foto, audio) reciben aviso', async () => {
    const { say } = chat('5215500000008');
    const out = await say({ kind: 'unsupported', type: 'image' });
    expect(bodyOf(out[0])).toContain('solo entiendo');
  });

  it('texto donde se esperan botones repite la pregunta', async () => {
    const { say, share } = chat('5215500000009');
    await say('Hola');
    await share(ZOCALO);
    await say('no');
    await share(DESTINO);
    const out = await say('sí');
    expect(bodyOf(out[0])).toContain('botones');
    expect(buttonIds(out[1])).toEqual(['confirm_yes', 'confirm_change', 'confirm_cancel']);
  });

  it('sin Google (o si falla) el pedido continúa sin tarifa', async () => {
    const failing: RoutingProvider = {
      route: async () => {
        throw new Error('Google caído');
      },
      matrix: async () => [],
    };
    const { say, share } = chat('5215500000010', { routing: failing });
    await say('Hola');
    await share(ZOCALO);
    await say('ninguna');
    const out = await share(DESTINO);
    expect(bodyOf(out[0])).toContain('Tarifa: se la da el conductor al terminar');
  });

  it('estado de entrega actualiza el mensaje saliente', async () => {
    await WaMessage.create({ waMessageId: 'wamid.salida', direction: 'out', type: 'text' });
    const { deps } = chat('5215500000011');
    await processInbound(
      { kind: 'status', status: { id: 'wamid.salida', status: 'read', recipient: '525500000011' } },
      deps,
    );
    expect((await WaMessage.findOne({ waMessageId: 'wamid.salida' }))!.deliveryStatus).toBe('read');
  });
});

describe('bot: textos configurables', () => {
  const reset = async () => {
    await BotText.deleteMany({});
    invalidateBotTexts();
  };

  it('usa la bienvenida y los botones personalizados en el panel', async () => {
    await BotText.create([
      { key: 'welcome', body: '¡Bienvenido a Radio Taxi Pachuca, {nombre}! 🚕' },
      {
        key: 'confirmLastOrigin',
        body: '¿Mismo lugar?\n📍 {direccion}',
        buttons: { last_origin_yes: 'Sí' },
      },
    ]);
    invalidateBotTexts();

    const waId = '5215500000023';
    await Customer.create({
      waId,
      name: 'Ana',
      lastOrigin: {
        text: 'Plaza de la Constitución',
        location: { type: 'Point', coordinates: [ZOCALO.lng, ZOCALO.lat] },
      },
    });
    const { say } = chat(waId);
    const out = await say('Hola');
    expect(bodyOf(out[0])).toBe('¡Bienvenido a Radio Taxi Pachuca, Ana! 🚕');
    expect(bodyOf(out[1])).toBe('¿Mismo lugar?\n📍 Plaza de la Constitución');
    expect(buttonTitles(out[1])).toEqual(['Sí', 'Otra dirección']); // el otro botón queda original
    await say('cancelar');
    await reset();
  });

  it('con la bienvenida vacía no se manda', async () => {
    await BotText.create({ key: 'welcome', body: '' });
    invalidateBotTexts();
    const { say } = chat('5215500000020');
    const out = await say('Hola');
    expect(out).toHaveLength(1);
    expect(out[0]!.type).toBe('location_request');
    await reset();
  });
});

describe('bot: métodos de pago', () => {
  afterAll(() => setPaymentMethods(DEFAULT_PAYMENT_METHODS));

  /** Recorre el pedido hasta el paso del pago y regresa la pregunta. */
  async function untilPayment(waId: string) {
    const c = chat(waId);
    await c.say('Hola');
    await c.share(ZOCALO);
    await c.say('no');
    const out = await c.share(DESTINO);
    return { ...c, question: out[0] };
  }

  it('con 2–3 métodos activos pregunta con botones y guarda el elegido', async () => {
    await setPaymentMethods([
      { key: 'cash', label: 'Efectivo', active: true },
      { key: 'card', label: 'Tarjeta', active: true },
      { key: 'transfer', label: 'Transferencia', active: false },
    ]);
    const waId = '5215500000021';
    const { tap, say, question } = await untilPayment(waId);
    expect(bodyOf(question)).toContain('La tarifa aproximada es de *$100*');
    expect(buttonIds(question)).toEqual(['pay:cash', 'pay:card']);

    let out = await say('tarjeta'); // texto en lugar de botón
    expect(bodyOf(out[0])).toContain('botones');
    expect(buttonIds(out[1])).toEqual(['pay:cash', 'pay:card']);

    out = await tap('pay:transfer'); // desactivado: se rechaza
    expect(bodyOf(out[0])).toContain('botones');

    out = await tap('pay:card');
    expect(bodyOf(out[0])).toContain('Pago: Tarjeta');
    await tap('confirm_yes');
    const customer = await Customer.findOne({ waId });
    expect((await Ride.findOne({ customer: customer!._id }))!.paymentMethod).toBe('card');
  });

  it('con más de 3 métodos activos usa una lista', async () => {
    await setPaymentMethods([
      { key: 'cash', label: 'Efectivo', active: true },
      { key: 'card', label: 'Tarjeta', active: true },
      { key: 'transfer', label: 'Transferencia', active: true },
      { key: 'vales', label: 'Vales', active: true },
    ]);
    const { tap, question } = await untilPayment('5215500000022');
    expect(question).toMatchObject({ type: 'list', button: 'Ver opciones' });
    expect(question?.type === 'list' && question.rows.map((r) => r.id)).toEqual([
      'pay:cash',
      'pay:card',
      'pay:transfer',
      'pay:vales',
    ]);
    const out = await tap('pay:vales');
    expect(bodyOf(out[0])).toContain('Pago: Vales');
  });
});

describe('cliente de WhatsApp', () => {
  const config = { phoneNumberId: 'PHONE_ID', accessToken: 'TOKEN', graphVersion: 'v25.0' };

  it('reintenta errores 5xx y registra el mensaje enviado', async () => {
    const calls: { url: string; body: string }[] = [];
    const http = (async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body) });
      return calls.length === 1
        ? new Response('{}', { status: 503 })
        : new Response(JSON.stringify({ messages: [{ id: 'wamid.enviado' }] }), { status: 200 });
    }) as typeof fetch;

    await new WhatsAppClient(config, http, [0, 0]).send('5215512345678', {
      type: 'text',
      body: 'Hola',
    });

    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toBe('https://graph.facebook.com/v25.0/PHONE_ID/messages');
    expect(JSON.parse(calls[0]!.body).to).toBe('525512345678');
    expect(await WaMessage.findOne({ waMessageId: 'wamid.enviado' })).toMatchObject({
      direction: 'out',
      type: 'text',
    });
  });

  it('no reintenta errores 4xx (ej. número fuera de la lista de prueba)', async () => {
    let calls = 0;
    const http = (async () => {
      calls++;
      return new Response(JSON.stringify({ error: { code: 131030 } }), { status: 400 });
    }) as typeof fetch;

    await expect(
      new WhatsAppClient(config, http, [0, 0]).send('525512345678', { type: 'text', body: 'Hola' }),
    ).rejects.toBeInstanceOf(WhatsAppApiError);
    expect(calls).toBe(1);
  });
});

describe('lugares de referencia para el conductor', () => {
  const rideOf = async (waId: string) =>
    Ride.findOne({ customer: (await Customer.findOne({ waId }))!._id });

  it('guarda el lugar conocido cercano y no repite la dirección que manda WhatsApp', async () => {
    const waId = '5215500000041';
    const landmarks: LandmarkFinder = {
      near: async (p) =>
        p.lat === ZOCALO.lat ? { name: 'Catedral Metropolitana', distanceM: 120 } : null,
    };
    const { say, share, tap } = chat(waId, { landmarks });
    await say('Hola');
    // Dirección elegida en el selector de WhatsApp: name y address iguales
    await say({
      kind: 'location',
      ...ZOCALO,
      name: '5 de Mayo 10, Centro',
      address: '5 de Mayo 10, Centro',
    });
    await say('no');
    await share(DESTINO);
    await tap('confirm_yes');

    const ride = await rideOf(waId);
    expect(ride!.origin.text).toBe('5 de Mayo 10, Centro');
    expect(ride!.origin.landmark).toMatchObject({ name: 'Catedral Metropolitana', distanceM: 120 });
    expect(ride!.destination?.landmark).toBeUndefined();
  });

  it('un negocio compartido conserva su nombre y la dirección', async () => {
    const waId = '5215500000042';
    const { say, share, tap } = chat(waId);
    await say('Hola');
    await say({
      kind: 'location',
      ...ZOCALO,
      name: 'Galerías Pachuca',
      address: 'Blvd. Colosio 2009',
    });
    await say('no');
    await share(DESTINO);
    await tap('confirm_yes');
    expect((await rideOf(waId))!.origin.text).toBe('Galerías Pachuca, Blvd. Colosio 2009');
  });

  it('si Google falla, el viaje se crea igual sin lugar de referencia', async () => {
    const waId = '5215500000043';
    const landmarks: LandmarkFinder = {
      near: async () => {
        throw new Error('Places caído');
      },
    };
    const { say, share, tap } = chat(waId, { landmarks });
    await say('Hola');
    await share(ZOCALO);
    await say('no');
    await share(DESTINO);
    const out = await tap('confirm_yes');
    expect(out).toHaveLength(1); // el aviso de pedido recibido
    const ride = await rideOf(waId);
    expect(ride!.status).toBe('pending_review');
    expect(ride!.origin.landmark).toBeUndefined();
  });
});

describe('modo de despacho automático', () => {
  it('al confirmar, el viaje se ofrece solo a la unidad más cercana', async () => {
    const driver = await Driver.create({
      name: 'Juan',
      phone: '5577000001',
      pinHash: 'x',
      live: {
        status: 'available',
        location: { type: 'Point', coordinates: [ZOCALO.lng, ZOCALO.lat + 0.005] },
        updatedAt: new Date(),
      },
    });
    const vehicle = await Vehicle.create({
      plate: 'AUT0001',
      unitNumber: '77',
      model: 'Versa',
      color: 'Blanco',
    });
    await Shift.create({ driver: driver._id, vehicle: vehicle._id });
    await Settings.updateOne({ key: 'global' }, { dispatchMode: 'auto' }, { upsert: true });

    const waId = '5215500000051';
    const { say, share, tap } = chat(waId);
    await say('Hola');
    await share(ZOCALO);
    await say('no');
    await share(DESTINO);
    await tap('confirm_yes');

    const ride = await Ride.findOne({ customer: (await Customer.findOne({ waId }))!._id });
    expect(ride!.status).toBe('dispatching');
    expect(String(ride!.offers[0]!.driver)).toBe(driver.id);
    await Settings.updateOne({ key: 'global' }, { dispatchMode: 'review' });
  });
});
