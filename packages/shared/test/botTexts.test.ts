import { describe, expect, it } from 'vitest';
import {
  BOT_TEXTS,
  BOT_TEXT_KEYS,
  WA_LIMITS,
  maxLength,
  renderTemplate,
  templateVars,
  validateBotText,
} from '../src/botTexts.js';
import { paymentKeyFromLabel } from '../src/paymentMethods.js';

describe('plantillas de mensajes', () => {
  it('sustituye variables y deja intactas las que no vienen', () => {
    expect(renderTemplate('Tarifa {tarifa} a {destino}', { tarifa: '$100' })).toBe(
      'Tarifa $100 a {destino}',
    );
  });

  it('una variable vacía se lleva el espacio y la coma anteriores', () => {
    expect(renderTemplate('¡Hola {nombre}!', { nombre: '' })).toBe('¡Hola!');
    expect(renderTemplate('¡Hola {nombre}!', { nombre: undefined })).toBe('¡Hola!');
    expect(renderTemplate('Bienvenido, {nombre}. Pida su taxi', { nombre: ' ' })).toBe(
      'Bienvenido. Pida su taxi',
    );
    expect(renderTemplate('¡Hola {nombre}!', { nombre: 'Ana' })).toBe('¡Hola Ana!');
  });

  it('detecta las variables usadas', () => {
    expect(templateVars('{a} y {b} y {a}')).toEqual(['a', 'b']);
  });

  it('todos los textos originales del catálogo son válidos', () => {
    for (const key of BOT_TEXT_KEYS) {
      const def = BOT_TEXTS[key];
      const buttons = Object.fromEntries(
        ('buttons' in def ? def.buttons : []).map((b) => [b.id, b.title]),
      );
      expect(validateBotText(key, { body: def.body, buttons }), key).toEqual([]);
    }
  });
});

describe('validación de mensajes personalizados', () => {
  it('rechaza variables que no existen en ese mensaje', () => {
    expect(validateBotText('askReferences', { body: 'Hola {nombre}', buttons: {} })).toEqual([
      'La variable {nombre} no existe en este mensaje',
    ]);
  });

  it('solo la bienvenida puede quedar vacía', () => {
    expect(validateBotText('welcome', { body: '  ', buttons: {} })).toEqual([]);
    expect(validateBotText('askReferences', { body: '', buttons: {} })).toEqual([
      'El mensaje no puede quedar vacío',
    ]);
  });

  it('respeta los límites de WhatsApp', () => {
    const def = BOT_TEXTS.summary;
    expect(maxLength(def)).toBe(WA_LIMITS.interactiveBody);
    expect(maxLength(BOT_TEXTS.rideCreated)).toBe(WA_LIMITS.text);
    expect(validateBotText('summary', { body: 'x'.repeat(1025), buttons: {} })[0]).toContain(
      '1024',
    );
    expect(
      validateBotText('summary', {
        body: def.body,
        buttons: { confirm_yes: 'Un texto de más de veinte' },
      }),
    ).toEqual(['El botón "Un texto de más de veinte" pasa de 20 caracteres']);
    expect(validateBotText('summary', { body: def.body, buttons: { otro: 'x' } })).toEqual([
      'El botón "otro" no existe en este mensaje',
    ]);
  });
});

describe('métodos de pago', () => {
  it('genera la clave a partir del nombre', () => {
    expect(paymentKeyFromLabel('Vales de despensa')).toBe('vales_de_despensa');
    expect(paymentKeyFromLabel('Código QR (CoDi)')).toBe('codigo_qr_codi');
    expect(paymentKeyFromLabel('💳')).toBe('metodo');
  });
});
