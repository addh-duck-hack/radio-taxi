import type { Schema } from 'mongoose';

/** Expone `id` en lugar de `_id`, quita `__v` y los campos secretos indicados. */
export function cleanJSON(schema: Schema, hidden: string[] = []) {
  schema.set('toJSON', {
    virtuals: true,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      delete ret._id;
      for (const field of hidden) delete ret[field];
      return ret;
    },
  });
}
