import { Schema, model, type InferSchemaType } from 'mongoose';
import { cleanJSON } from '../lib/toJSON.js';

/**
 * Textos del bot personalizados desde el panel. Solo se guardan los que cambian: el resto usa
 * el texto original del catálogo (`BOT_TEXTS` en packages/shared).
 */
const BotTextSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    body: { type: String, default: '' },
    /** id del botón → título personalizado */
    buttons: { type: Map, of: String, default: () => new Map() },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);
cleanJSON(BotTextSchema);

export type BotTextDoc = InferSchemaType<typeof BotTextSchema>;
export const BotText = model('BotText', BotTextSchema);
