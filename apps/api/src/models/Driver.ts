import { Schema, model, type InferSchemaType } from 'mongoose';
import { DRIVER_STATUSES } from '@radiotaxi/shared';
import { cleanJSON } from '../lib/toJSON.js';
import { PointSchema } from './geo.js';

const LiveSchema = new Schema(
  {
    status: { type: String, enum: DRIVER_STATUSES, default: 'offline' },
    // Sin default: el índice 2dsphere ignora a los conductores que aún no reportan GPS.
    location: { type: PointSchema, default: undefined },
    heading: Number,
    updatedAt: Date,
  },
  { _id: false },
);

const DriverSchema = new Schema(
  {
    name: { type: String, required: true },
    phone: { type: String, required: true, unique: true },
    pinHash: { type: String, required: true },
    active: { type: Boolean, default: true },
    live: { type: LiveSchema, default: () => ({}) },
  },
  { timestamps: true },
);
DriverSchema.index({ 'live.location': '2dsphere' });
DriverSchema.index({ 'live.status': 1 });
cleanJSON(DriverSchema, ['pinHash']);

export type DriverDoc = InferSchemaType<typeof DriverSchema>;
export const Driver = model('Driver', DriverSchema);
