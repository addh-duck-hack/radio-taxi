import { z } from 'zod';

/**
 * Pedidos por teléfono (Fase 5, parte 3): la operadora captura el viaje en el panel mientras
 * habla con el cliente. No hay WhatsApp de por medio: el viaje guarda nombre y teléfono de quien
 * llamó (`contact`) y el cliente no recibe avisos; el conductor ve el teléfono para llamarle.
 */

/** Teléfono a 10 dígitos nacionales: quita espacios, guiones, +52 y el 1 de los celulares viejos. */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 13 && digits.startsWith('521')) return digits.slice(3);
  if (digits.length === 12 && digits.startsWith('52')) return digits.slice(2);
  return digits;
}

const phone = z
  .string()
  .transform(normalizePhone)
  .refine((p) => /^\d{10}$/.test(p), 'Teléfono de 10 dígitos');

const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);
const text = z.string().trim().min(1, 'Escriba la dirección').max(200);
const optionalText = z
  .string()
  .trim()
  .max(200)
  .optional()
  .transform((v) => v || undefined);

export const PhoneRideInput = z.object({
  name: z.string().trim().min(1, 'Escriba el nombre').max(80),
  phone,
  origin: z.object({ lat, lng, text, references: optionalText }),
  destination: z.object({ lat, lng, text }).optional(),
  /** Clave del método de pago; sin ella, el primero activo. */
  paymentMethod: z.string().optional(),
  /** Nota para el conductor, ej. "lleva silla de ruedas". */
  notes: optionalText,
  /** true: se busca unidad en cuanto se guarda; false: queda "Por revisar". */
  dispatch: z.boolean().default(true),
});
export type PhoneRideInput = z.input<typeof PhoneRideInput>;

export const GeocodeInput = z.object({ address: z.string().trim().min(3).max(200) });

export interface GeocodeView {
  lat: number;
  lng: number;
  address: string;
  /** Google no encontró la dirección exacta o quedó fuera de la zona de servicio. */
  approximate: boolean;
}

/** Lo que se sabe de quien llama: nombre y direcciones de sus viajes anteriores. */
export interface CallerHistoryView {
  name?: string;
  rides: number;
  places: { text: string; references?: string; lat: number; lng: number }[];
}
