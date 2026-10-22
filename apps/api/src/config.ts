import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

const envFile = resolve(import.meta.dirname, '../../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

// Una variable vacía en .env (VAR=) cuenta como no definida
const optionalUrl = z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional());

const Env = z.object({
  PORT: z.coerce.number().default(3000),
  MONGODB_URI: z.string().min(1, 'Falta MONGODB_URI en .env'),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET debe tener al menos 16 caracteres'),
  PANEL_ORIGIN: z.string().url().default('http://localhost:5173'),
  /** URL pública de la API; se usará para registrar el webhook de WhatsApp (Fase 2). */
  PUBLIC_API_URL: optionalUrl,
});

export type Config = z.infer<typeof Env>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return Env.parse(env);
}
