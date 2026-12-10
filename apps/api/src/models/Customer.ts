import { Schema, model, type InferSchemaType } from 'mongoose';
import { cleanJSON } from '../lib/toJSON.js';
import { PointSchema } from './geo.js';

const CustomerSchema = new Schema(
  {
    waId: { type: String, required: true, unique: true },
    phone: String,
    name: String,
    lastOrigin: {
      text: String,
      references: String,
      location: { type: PointSchema, default: undefined },
    },
    /** Pidió hablar con una operadora: el bot deja de contestar hasta que se atienda. */
    needsHuman: { type: Boolean, default: false },
    needsHumanAt: Date,
    /** Operadora que lo atiende desde el panel. */
    humanBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);
cleanJSON(CustomerSchema);

export type CustomerDoc = InferSchemaType<typeof CustomerSchema>;
export const Customer = model('Customer', CustomerSchema);
