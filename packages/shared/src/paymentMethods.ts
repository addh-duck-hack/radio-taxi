import { z } from 'zod';

/**
 * Métodos de pago que el bot le ofrece al cliente. No se borran (los viajes guardados los
 * siguen referenciando): se desactivan.
 */
export interface PaymentMethod {
  /** Identificador fijo que se guarda en el viaje, ej. "cash". */
  key: string;
  /** Lo que ve el cliente en el botón (≤ 20 caracteres). */
  label: string;
  active: boolean;
}

export const DEFAULT_PAYMENT_METHODS: PaymentMethod[] = [
  { key: 'cash', label: 'Efectivo', active: true },
  { key: 'card', label: 'Tarjeta', active: false },
  { key: 'transfer', label: 'Transferencia', active: false },
];

/** WhatsApp permite hasta 10 opciones en una lista. */
export const MAX_ACTIVE_PAYMENT_METHODS = 10;

export const PaymentMethodsInput = z.object({
  methods: z
    .array(
      z.object({
        /** Vacío en los métodos nuevos: el servidor genera la clave a partir del nombre. */
        key: z.string().trim().optional(),
        label: z
          .string()
          .trim()
          .min(1, 'El nombre no puede quedar vacío')
          .max(20, 'Máximo 20 caracteres (límite de los botones de WhatsApp)'),
        active: z.boolean(),
      }),
    )
    .min(1),
});
export type PaymentMethodsInput = z.infer<typeof PaymentMethodsInput>;

/** "Vales de despensa" → "vales_de_despensa" */
export function paymentKeyFromLabel(label: string): string {
  return (
    label
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'metodo'
  );
}
