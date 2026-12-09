import { z } from 'zod';

/**
 * auto: el viaje confirmado por el cliente se asigna solo a la unidad más cercana.
 * review: queda "Por revisar" hasta que la operadora lo aprueba (puede corregir antes).
 */
export const DISPATCH_MODES = ['auto', 'review'] as const;
export type DispatchMode = (typeof DISPATCH_MODES)[number];

export interface DispatchSettings {
  dispatchMode: DispatchMode;
  /** Segundos que tiene el conductor para aceptar. */
  offerTimeoutS: number;
}

export const DispatchSettingsInput = z
  .object({
    dispatchMode: z.enum(DISPATCH_MODES),
    offerTimeoutS: z.number().int().min(15, 'Mínimo 15 s').max(120, 'Máximo 120 s'),
  })
  .partial();
export type DispatchSettingsInput = z.infer<typeof DispatchSettingsInput>;
