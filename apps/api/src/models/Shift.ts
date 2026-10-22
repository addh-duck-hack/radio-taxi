import { Schema, model, type InferSchemaType } from 'mongoose';
import { cleanJSON } from '../lib/toJSON.js';

/** Qué unidad maneja cada conductor. Un turno abierto por conductor y por unidad. */
const ShiftSchema = new Schema(
  {
    driver: { type: Schema.Types.ObjectId, ref: 'Driver', required: true },
    vehicle: { type: Schema.Types.ObjectId, ref: 'Vehicle', required: true },
    open: { type: Boolean, default: true },
    startedAt: { type: Date, default: () => new Date() },
    endedAt: Date,
  },
  { timestamps: true },
);
ShiftSchema.index({ driver: 1 }, { unique: true, partialFilterExpression: { open: true } });
ShiftSchema.index({ vehicle: 1 }, { unique: true, partialFilterExpression: { open: true } });
cleanJSON(ShiftSchema);

export type ShiftDoc = InferSchemaType<typeof ShiftSchema>;
export const Shift = model('Shift', ShiftSchema);
