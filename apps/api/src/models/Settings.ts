import { Schema, model, type InferSchemaType } from 'mongoose';
import {
  DEFAULT_OPERATOR_HOURS,
  DEFAULT_PAYMENT_METHODS,
  type OperatorHours,
  type PaymentMethod,
} from '@radiotaxi/shared';
import { cleanJSON } from '../lib/toJSON.js';

const PaymentMethodSchema = new Schema(
  {
    key: { type: String, required: true },
    label: { type: String, required: true },
    active: { type: Boolean, default: true },
  },
  { _id: false },
);

/** Documento único con la configuración de despacho y tarifas. */
const SettingsSchema = new Schema(
  {
    key: { type: String, default: 'global', unique: true },
    dispatchMode: { type: String, enum: ['auto', 'review'], default: 'review' },
    radiiM: { type: [Number], default: [2000, 5000, 10000] },
    /** Segundos que tiene el conductor para aceptar una oferta. */
    offerTimeoutS: { type: Number, default: 45 },
    maxCandidates: { type: Number, default: 5 },
    gpsStaleS: { type: Number, default: 60 },
    /** Zona horaria de la flota: el contenedor corre en UTC (recargo nocturno). */
    timezone: { type: String, default: 'America/Mexico_City' },
    /** Texto que se agrega a las direcciones escritas para geocodificarlas, ej. "Hidalgo". */
    serviceArea: { type: String, default: '' },
    /**
     * Rectángulo de la zona de servicio: Google prefiere direcciones dentro de él y las de fuera
     * se marcan como aproximadas. Ej. Pachuca + Mineral de la Reforma:
     * { south: 20.0, west: -98.85, north: 20.2, east: -98.58 }
     */
    serviceBounds: { south: Number, west: Number, north: Number, east: Number },
    /** Si es false, el cliente puede pedir el taxi sin destino ("se cobra por taxímetro"). */
    requireDestination: { type: Boolean, default: false },
    /** Métodos que ofrece el bot. Solo se desactivan, no se borran. */
    paymentMethods: {
      type: [PaymentMethodSchema],
      default: () => DEFAULT_PAYMENT_METHODS.map((m) => ({ ...m })),
    },
    /** Horario de las operadoras (ver packages/shared/src/operatorHours.ts). */
    operatorHours: {
      alwaysOpen: { type: Boolean, default: DEFAULT_OPERATOR_HOURS.alwaysOpen },
      days: {
        type: [new Schema({ open: Boolean, from: String, to: String }, { _id: false })],
        default: () => DEFAULT_OPERATOR_HOURS.days.map((d) => ({ ...d })),
      },
    },
    fare: {
      base: { type: Number, default: 15 },
      perKm: { type: Number, default: 9 },
      perMin: { type: Number, default: 2 },
      minimum: { type: Number, default: 45 },
      nightSurcharge: { type: Number, default: 0.2 },
      nightStart: { type: String, default: '22:00' },
      nightEnd: { type: String, default: '06:00' },
      roundTo: { type: Number, default: 5 },
    },
  },
  { timestamps: true },
);
cleanJSON(SettingsSchema);

export type SettingsDoc = InferSchemaType<typeof SettingsSchema>;
export const Settings = model('Settings', SettingsSchema);

/** Métodos de pago configurados (los de fábrica si el documento es anterior a este campo). */
export function paymentMethodsOf(settings: { paymentMethods?: PaymentMethod[] | null }) {
  const methods = settings.paymentMethods;
  return methods?.length
    ? methods.map(({ key, label, active }) => ({ key, label, active }))
    : DEFAULT_PAYMENT_METHODS.map((m) => ({ ...m }));
}

/** Horario de las operadoras (el de fábrica si el documento es anterior a este campo). */
export function operatorHoursOf(settings: {
  operatorHours?: { alwaysOpen?: boolean | null; days?: unknown[] | null } | null;
}): OperatorHours {
  const h = settings.operatorHours;
  if (!h || h.days?.length !== 7) {
    return { ...DEFAULT_OPERATOR_HOURS, days: DEFAULT_OPERATOR_HOURS.days.map((d) => ({ ...d })) };
  }
  return {
    alwaysOpen: h.alwaysOpen ?? DEFAULT_OPERATOR_HOURS.alwaysOpen,
    days: (h.days as { open?: boolean; from?: string; to?: string }[]).map((d, i) => ({
      open: Boolean(d.open),
      from: d.from ?? DEFAULT_OPERATOR_HOURS.days[i]!.from,
      to: d.to ?? DEFAULT_OPERATOR_HOURS.days[i]!.to,
    })),
  };
}

export async function getSettings() {
  return Settings.findOneAndUpdate(
    { key: 'global' },
    { $setOnInsert: { key: 'global' } },
    { upsert: true, returnDocument: 'after' },
  );
}
