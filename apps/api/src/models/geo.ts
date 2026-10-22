import { Schema } from 'mongoose';

/** GeoJSON Point: coordinates = [lng, lat]. */
export const PointSchema = new Schema(
  {
    type: { type: String, enum: ['Point'], required: true },
    coordinates: { type: [Number], required: true },
  },
  { _id: false },
);
