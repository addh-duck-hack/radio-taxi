import { Schema, model, type InferSchemaType } from 'mongoose';
import { cleanJSON } from '../lib/toJSON.js';

const VehicleSchema = new Schema(
  {
    plate: { type: String, required: true, unique: true, uppercase: true, trim: true },
    unitNumber: { type: String, required: true, unique: true, trim: true },
    model: { type: String, required: true },
    color: { type: String, required: true },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);
cleanJSON(VehicleSchema);

export type VehicleDoc = InferSchemaType<typeof VehicleSchema>;
export const Vehicle = model('Vehicle', VehicleSchema);
