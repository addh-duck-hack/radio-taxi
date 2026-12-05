import type { FastifyPluginAsync } from 'fastify';
import {
  MAX_ACTIVE_PAYMENT_METHODS,
  PaymentMethodsInput,
  paymentKeyFromLabel,
  type PaymentMethod,
} from '@radiotaxi/shared';
import { Settings, getSettings, paymentMethodsOf } from '../models/index.js';
import { HttpError } from '../plugins/errors.js';

/** Métodos de pago que ofrece el bot: se agregan y se activan/desactivan, no se borran. */
export const paymentMethodRoutes: FastifyPluginAsync = async (app) => {
  app.get('/', { preHandler: app.requireRole('admin', 'operator') }, async () =>
    paymentMethodsOf(await getSettings()),
  );

  /** Reemplaza la lista completa (en el orden en que se mostrarán al cliente). */
  app.put('/', { preHandler: app.requireRole('admin') }, async (req) => {
    const { methods: input } = PaymentMethodsInput.parse(req.body);
    const current = paymentMethodsOf(await getSettings());
    const currentKeys = new Set(current.map((m) => m.key));

    const methods: PaymentMethod[] = [];
    const used = new Set<string>();
    for (const m of input) {
      let key = m.key;
      if (key) {
        if (!currentKeys.has(key)) throw new HttpError(400, `Método de pago desconocido: ${key}`);
      } else {
        // Nuevo: clave a partir del nombre, sin chocar con las existentes
        const base = paymentKeyFromLabel(m.label);
        key = base;
        for (let i = 2; currentKeys.has(key) || used.has(key); i++) key = `${base}_${i}`;
      }
      if (used.has(key)) throw new HttpError(400, `El método ${key} está repetido`);
      used.add(key);
      methods.push({ key, label: m.label, active: m.active });
    }

    const missing = current.filter((m) => !used.has(m.key));
    if (missing.length) {
      throw new HttpError(
        400,
        `No se puede eliminar "${missing[0]!.label}": los viajes guardados lo usan. Desactívelo.`,
      );
    }
    const labels = methods.map((m) => m.label.toLowerCase());
    if (new Set(labels).size !== labels.length) {
      throw new HttpError(400, 'Hay dos métodos de pago con el mismo nombre');
    }
    const active = methods.filter((m) => m.active).length;
    if (active === 0) throw new HttpError(400, 'Debe quedar al menos un método de pago activo');
    if (active > MAX_ACTIVE_PAYMENT_METHODS) {
      throw new HttpError(
        400,
        `WhatsApp permite máximo ${MAX_ACTIVE_PAYMENT_METHODS} métodos activos`,
      );
    }

    await Settings.updateOne({ key: 'global' }, { paymentMethods: methods });
    return methods;
  });
};
