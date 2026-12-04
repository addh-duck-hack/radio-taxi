import { Schema, model, type InferSchemaType } from 'mongoose';
import { cleanJSON } from '../lib/toJSON.js';

/** Documento único con la configuración de despacho y tarifas. */
const SettingsSchema = new Schema(
  {
    key: { type: String, default: 'global', unique: true },
    dispatchMode: { type: String, enum: ['auto', 'review'], default: 'review' },
    radiiM: { type: [Number], default: [2000, 5000, 10000] },
    offerTimeoutS: { type: Number, default: 20 },
    maxCandidates: { type: Number, default: 5 },
    gpsStaleS: { type: Number, default: 60 },
    /** Zona horaria de la flota: el contenedor corre en UTC (recargo nocturno). */
    timezone: { type: String, default: 'America/Mexico_City' },
    /** Ciudad que se agrega a las direcciones escritas para geocodificarlas, ej. "Pachuca, Hgo.". */
    serviceArea: { type: String, default: '' },
    /** Si es false, el cliente puede pedir el taxi sin destino ("se cobra por taxímetro"). */
    requireDestination: { type: Boolean, default: false },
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

export async function getSettings() {
  return Settings.findOneAndUpdate(
    { key: 'global' },
    { $setOnInsert: { key: 'global' } },
    { upsert: true, returnDocument: 'after' },
  );
}
