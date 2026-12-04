import { describe, expect, it } from 'vitest';
import { toGraphPayload } from '../src/whatsapp/client.js';
import { parseWebhook } from '../src/whatsapp/payload.js';
import { nationalNumber, toSendableNumber } from '../src/whatsapp/phone.js';
import { isValidSignature, sign } from '../src/whatsapp/signature.js';
import { textMessage, webhookBody } from './fixtures.js';

describe('firma X-Hub-Signature-256', () => {
  const body = Buffer.from('{"hola":"mundo"}');

  it('acepta la firma correcta', () => {
    expect(isValidSignature(body, sign(body, 'secreto'), 'secreto')).toBe(true);
  });

  it('rechaza otro secreto, body alterado, encabezado vacío o mal formado', () => {
    expect(isValidSignature(body, sign(body, 'otro'), 'secreto')).toBe(false);
    expect(isValidSignature(Buffer.from('{"hola":"x"}'), sign(body, 'secreto'), 'secreto')).toBe(
      false,
    );
    expect(isValidSignature(body, undefined, 'secreto')).toBe(false);
    expect(isValidSignature(body, 'sha256=abc', 'secreto')).toBe(false);
    expect(isValidSignature(body, 'md5=abc', 'secreto')).toBe(false);
  });
});

describe('números de México', () => {
  it('quita el 1 de los celulares 521… para poder responder', () => {
    expect(toSendableNumber('5215512345678')).toBe('525512345678');
    expect(toSendableNumber('525512345678')).toBe('525512345678');
    expect(toSendableNumber('+52 1 55 1234 5678')).toBe('525512345678');
    expect(toSendableNumber('5491123456789')).toBe('541123456789');
    expect(toSendableNumber('14155550100')).toBe('14155550100');
  });

  it('obtiene los 10 dígitos nacionales', () => {
    expect(nationalNumber('5215512345678')).toBe('5512345678');
    expect(nationalNumber('14155550100')).toBe('14155550100');
  });
});

describe('payload del webhook', () => {
  it('lee texto, ubicación, botón, lista y tipos no soportados', () => {
    const body = webhookBody(
      [
        textMessage('wamid.1', 'Hola'),
        {
          id: 'wamid.2',
          from: '5215512345678',
          timestamp: '1764870000',
          type: 'location',
          location: { latitude: 19.43, longitude: -99.13, name: 'Zócalo', address: 'Centro' },
        },
        {
          id: 'wamid.3',
          from: '5215512345678',
          timestamp: '1764870000',
          type: 'interactive',
          interactive: {
            type: 'button_reply',
            button_reply: { id: 'pay_cash', title: 'Efectivo' },
          },
        },
        {
          id: 'wamid.4',
          from: '5215512345678',
          timestamp: '1764870000',
          type: 'interactive',
          interactive: { type: 'list_reply', list_reply: { id: 'row_1', title: 'Fila' } },
        },
        { id: 'wamid.5', from: '5215512345678', timestamp: '1764870000', type: 'image' },
      ],
      [{ id: 'wamid.out', status: 'delivered', recipient_id: '525512345678' }],
    );

    const { messages, statuses } = parseWebhook(body);
    expect(messages.map((m) => m.content)).toEqual([
      { kind: 'text', text: 'Hola' },
      { kind: 'location', lat: 19.43, lng: -99.13, name: 'Zócalo', address: 'Centro' },
      { kind: 'reply', id: 'pay_cash', title: 'Efectivo' },
      { kind: 'reply', id: 'row_1', title: 'Fila' },
      { kind: 'unsupported', type: 'image' },
    ]);
    expect(messages[0]).toMatchObject({ from: '5215512345678', profileName: 'Cliente Prueba' });
    expect(messages[0]!.timestamp).toBe(1764870000_000);
    expect(statuses).toEqual([
      { id: 'wamid.out', status: 'delivered', recipient: '525512345678', errors: undefined },
    ]);
  });

  it('ignora payloads que no son de WhatsApp', () => {
    expect(parseWebhook({ object: 'page' })).toEqual({ messages: [], statuses: [] });
    expect(parseWebhook(null)).toEqual({ messages: [], statuses: [] });
  });
});

describe('mensajes salientes', () => {
  it('envía al número sin el 1 de México y limita botones a 3 de 20 caracteres', () => {
    const p = toGraphPayload('5215512345678', {
      type: 'buttons',
      body: '¿Cómo va a pagar?',
      buttons: [
        { id: 'a', title: 'Uno' },
        { id: 'b', title: 'Un título demasiado largo para Meta' },
        { id: 'c', title: 'Tres' },
        { id: 'd', title: 'Cuatro' },
      ],
    }) as { to: string; interactive: { action: { buttons: { reply: { title: string } }[] } } };
    expect(p.to).toBe('525512345678');
    expect(p.interactive.action.buttons).toHaveLength(3);
    expect(p.interactive.action.buttons[1]!.reply.title).toHaveLength(20);
  });

  it('arma la solicitud de ubicación nativa', () => {
    expect(
      toGraphPayload('525512345678', { type: 'location_request', body: '¿Dónde?' }),
    ).toMatchObject({
      type: 'interactive',
      interactive: { type: 'location_request_message', action: { name: 'send_location' } },
    });
  });
});
