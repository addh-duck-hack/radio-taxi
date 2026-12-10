import { Schema, model, type InferSchemaType } from 'mongoose';
import { cleanJSON } from '../lib/toJSON.js';

const WaMessageSchema = new Schema(
  {
    // Idempotencia: Meta puede reenviar el mismo mensaje.
    waMessageId: { type: String, required: true, unique: true },
    customer: { type: Schema.Types.ObjectId, ref: 'Customer' },
    ride: { type: Schema.Types.ObjectId, ref: 'Ride' },
    direction: { type: String, enum: ['in', 'out'], required: true },
    type: { type: String, required: true },
    payload: Schema.Types.Mixed,
    deliveryStatus: String,
    /** Salientes escritos a mano en el panel (sin esto, los mandó el bot). */
    operator: { type: Schema.Types.ObjectId, ref: 'User' },
    /** Entrantes: cuándo terminó de atenderlo el bot (idempotencia con reintentos). */
    processedAt: Date,
  },
  { timestamps: true },
);
WaMessageSchema.index({ customer: 1, createdAt: -1 });
cleanJSON(WaMessageSchema);

export type WaMessageDoc = InferSchemaType<typeof WaMessageSchema>;
export const WaMessage = model('WaMessage', WaMessageSchema);
