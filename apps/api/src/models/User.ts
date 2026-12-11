import { Schema, model, type InferSchemaType } from 'mongoose';
import { OPERATOR_MODULES, USER_ROLES, userModules } from '@radiotaxi/shared';
import { cleanJSON } from '../lib/toJSON.js';

const UserSchema = new Schema(
  {
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: USER_ROLES, required: true },
    active: { type: Boolean, default: true },
    /**
     * Módulos del panel que puede usar una operadora. Sin el campo (usuarios de antes) tiene
     * los de fábrica; el admin siempre tiene todos. Ver packages/shared/src/permissions.ts.
     */
    modules: { type: [{ type: String, enum: OPERATOR_MODULES }], default: undefined },
  },
  { timestamps: true },
);
cleanJSON(UserSchema, ['passwordHash']);

export type UserDoc = InferSchemaType<typeof UserSchema>;
export const User = model('User', UserSchema);

/** Usuario para el panel, con sus módulos efectivos ya resueltos. */
export function userView(user: InstanceType<typeof User>) {
  return { ...user.toJSON(), modules: userModules(user) };
}
