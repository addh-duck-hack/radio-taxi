import { Schema, model, type InferSchemaType } from 'mongoose';
import { USER_ROLES } from '@radiotaxi/shared';
import { cleanJSON } from '../lib/toJSON.js';

const UserSchema = new Schema(
  {
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: USER_ROLES, required: true },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);
cleanJSON(UserSchema, ['passwordHash']);

export type UserDoc = InferSchemaType<typeof UserSchema>;
export const User = model('User', UserSchema);
