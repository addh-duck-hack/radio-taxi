import { z } from 'zod';
import { USER_ROLES } from './roles.js';
import { OPERATOR_MODULES } from './permissions.js';

const phone = z
  .string()
  .trim()
  .regex(/^\+?\d{10,15}$/, 'Teléfono de 10 a 15 dígitos, con o sin +');

export const LoginInput = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});
export type LoginInput = z.infer<typeof LoginInput>;

export const DriverLoginInput = z.object({
  phone,
  pin: z.string().regex(/^\d{4,6}$/, 'PIN de 4 a 6 dígitos'),
});
export type DriverLoginInput = z.infer<typeof DriverLoginInput>;

const password = z
  .string()
  .min(8, 'La contraseña debe tener al menos 8 caracteres')
  .max(100, 'Contraseña demasiado larga');

export const UserCreateInput = z.object({
  name: z.string().trim().min(1, 'Escriba el nombre').max(80),
  email: z.string().trim().toLowerCase().email('Correo inválido'),
  password,
  role: z.enum(USER_ROLES),
  /** Solo operadoras; sin esto tiene los de fábrica (DEFAULT_OPERATOR_MODULES). */
  modules: z
    .array(z.enum(OPERATOR_MODULES))
    .transform((m) => OPERATOR_MODULES.filter((k) => m.includes(k)))
    .optional(),
});
export type UserCreateInput = z.infer<typeof UserCreateInput>;

/** Edición de un usuario del panel por el admin (la contraseña va aparte). */
export const UserUpdateInput = UserCreateInput.omit({ password: true })
  .extend({ active: z.boolean() })
  .partial();
export type UserUpdateInput = z.infer<typeof UserUpdateInput>;

/** El admin le pone una contraseña nueva a otro usuario (ej. la olvidó). */
export const UserPasswordInput = z.object({ password });
export type UserPasswordInput = z.infer<typeof UserPasswordInput>;

/** Cada usuario cambia su propia contraseña: debe escribir la actual. */
export const OwnPasswordInput = z.object({
  current: z.string().min(1, 'Escriba su contraseña actual'),
  password,
});
export type OwnPasswordInput = z.infer<typeof OwnPasswordInput>;

export const DriverCreateInput = z.object({
  name: z.string().trim().min(1),
  phone,
  pin: z.string().regex(/^\d{4,6}$/, 'PIN de 4 a 6 dígitos'),
  active: z.boolean().default(true),
});
export type DriverCreateInput = z.infer<typeof DriverCreateInput>;

export const DriverUpdateInput = DriverCreateInput.partial();
export type DriverUpdateInput = z.infer<typeof DriverUpdateInput>;

export const VehicleCreateInput = z.object({
  plate: z.string().trim().toUpperCase().min(5).max(10),
  unitNumber: z.string().trim().min(1),
  model: z.string().trim().min(1),
  color: z.string().trim().min(1),
  active: z.boolean().default(true),
});
export type VehicleCreateInput = z.infer<typeof VehicleCreateInput>;

export const VehicleUpdateInput = VehicleCreateInput.partial();
export type VehicleUpdateInput = z.infer<typeof VehicleUpdateInput>;

export const ShiftStartInput = z.object({
  driverId: z.string().length(24),
  vehicleId: z.string().length(24),
});
export type ShiftStartInput = z.infer<typeof ShiftStartInput>;
