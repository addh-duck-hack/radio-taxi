import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BOT_TEXT_KEYS } from '@radiotaxi/shared';
import { Settings } from '../src/models/index.js';
import { getBotTexts } from '../src/bot/texts.js';
import { bearer, startTestApp, stopTestApp, type TestContext } from './setup.js';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await startTestApp();
});
afterAll(async () => {
  await stopTestApp(ctx);
});

const req = (method: 'GET' | 'PUT' | 'DELETE', url: string, payload?: object, token?: string) =>
  ctx.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: bearer(token ?? ctx.adminToken),
    payload,
  });

describe('mensajes del bot', () => {
  it('el admin ve todos los mensajes con su texto original', async () => {
    const res = await req('GET', '/bot-messages');
    expect(res.statusCode).toBe(200);
    const list = res.json() as { key: string; customized: boolean }[];
    expect(list.map((m) => m.key)).toEqual(BOT_TEXT_KEYS);
    expect(list.every((m) => !m.customized)).toBe(true);
    expect(list.find((m) => m.key === 'summary')).toMatchObject({
      buttons: { confirm_yes: 'Confirmar', confirm_change: 'Cambiar', confirm_cancel: 'Cancelar' },
    });
  });

  it('una operadora no puede verlos ni cambiarlos', async () => {
    expect((await req('GET', '/bot-messages', undefined, ctx.operatorToken)).statusCode).toBe(403);
    const put = await req('PUT', '/bot-messages/welcome', { body: 'x' }, ctx.operatorToken);
    expect(put.statusCode).toBe(403);
  });

  it('personaliza la bienvenida y el bot la usa de inmediato', async () => {
    const res = await req('PUT', '/bot-messages/welcome', {
      body: '  ¡Bienvenido a Radio Taxi Pachuca, {nombre}!  ',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      key: 'welcome',
      body: '¡Bienvenido a Radio Taxi Pachuca, {nombre}!',
      customized: true,
    });
    expect((await getBotTexts()).body('welcome', { nombre: 'Ana' })).toBe(
      '¡Bienvenido a Radio Taxi Pachuca, Ana!',
    );
  });

  it('personaliza solo un botón y el texto queda original', async () => {
    const res = await req('PUT', '/bot-messages/summary', {
      body: (await getBotTexts()).views().find((v) => v.key === 'summary')!.body,
      buttons: { confirm_yes: 'Pedir taxi' },
    });
    expect(res.json()).toMatchObject({
      customized: true,
      buttons: { confirm_yes: 'Pedir taxi', confirm_change: 'Cambiar' },
    });
  });

  it('rechaza variables inexistentes, botones largos y mensajes desconocidos', async () => {
    let res = await req('PUT', '/bot-messages/askReferences', { body: 'Hola {nombre}' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain('{nombre}');

    res = await req('PUT', '/bot-messages/summary', {
      body: 'Resumen',
      buttons: { confirm_yes: 'Confirmar mi pedido de taxi' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain('20 caracteres');

    res = await req('PUT', '/bot-messages/noExiste', { body: 'x' });
    expect(res.statusCode).toBe(404);
  });

  it('guardar el texto original lo deja como no personalizado', async () => {
    const original = '¡Hola! 🚕 Bienvenido a nuestro servicio de taxi.';
    const res = await req('PUT', '/bot-messages/welcome', { body: original });
    expect(res.json()).toMatchObject({ body: original, customized: false });
  });

  it('restaurar regresa al texto original', async () => {
    const res = await req('DELETE', '/bot-messages/summary');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ customized: false, buttons: { confirm_yes: 'Confirmar' } });
  });
});

describe('métodos de pago', () => {
  type Method = { key: string; label: string; active: boolean };
  const put = (methods: Partial<Method>[], token?: string) =>
    req('PUT', '/payment-methods', { methods }, token);

  it('de fábrica solo Efectivo está activo (también con un Settings anterior al campo)', async () => {
    await Settings.collection.updateOne(
      { key: 'global' },
      { $unset: { paymentMethods: '' } },
      { upsert: true },
    );
    const res = await req('GET', '/payment-methods', undefined, ctx.operatorToken);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      { key: 'cash', label: 'Efectivo', active: true },
      { key: 'card', label: 'Tarjeta', active: false },
      { key: 'transfer', label: 'Transferencia', active: false },
    ]);
  });

  it('agrega un método nuevo con clave generada y activa otro', async () => {
    const res = await put([
      { key: 'cash', label: 'Efectivo', active: true },
      { key: 'card', label: 'Tarjeta', active: true },
      { key: 'transfer', label: 'Transferencia', active: false },
      { label: 'Vales de despensa', active: false },
    ]);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      { key: 'cash', label: 'Efectivo', active: true },
      { key: 'card', label: 'Tarjeta', active: true },
      { key: 'transfer', label: 'Transferencia', active: false },
      { key: 'vales_de_despensa', label: 'Vales de despensa', active: false },
    ]);
    const settings = await Settings.findOne({ key: 'global' });
    expect(settings!.paymentMethods.map((m) => m.key)).toContain('vales_de_despensa');
  });

  it('no permite borrar métodos, dejar ninguno activo ni repetir nombres', async () => {
    let res = await put([{ key: 'cash', label: 'Efectivo', active: true }]);
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain('Desactívelo');

    const all = (await req('GET', '/payment-methods')).json() as Method[];
    res = await put(all.map((m) => ({ ...m, active: false })));
    expect(res.json().error).toContain('al menos un método');

    res = await put([...all, { label: 'efectivo', active: false }]);
    expect(res.json().error).toContain('mismo nombre');

    res = await put([...all, { key: 'inventado', label: 'X', active: true }]);
    expect(res.json().error).toContain('desconocido');

    res = await put([...all, { label: 'Un nombre de más de veinte letras', active: true }]);
    expect(res.statusCode).toBe(400);
  });

  it('una operadora no puede cambiarlos', async () => {
    const all = (await req('GET', '/payment-methods')).json() as Method[];
    expect((await put(all, ctx.operatorToken)).statusCode).toBe(403);
  });
});
