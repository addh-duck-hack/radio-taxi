import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

const envFile = resolve(import.meta.dirname, '../../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

// Una variable vacía en .env (VAR=) cuenta como no definida
const emptyAsUndefined = (v: unknown) => (v === '' ? undefined : v);
const optionalUrl = z.preprocess(emptyAsUndefined, z.string().url().optional());
const optionalString = z.preprocess(emptyAsUndefined, z.string().min(1).optional());

const Env = z.object({
  PORT: z.coerce.number().default(3000),
  MONGODB_URI: z.string().min(1, 'Falta MONGODB_URI en .env'),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET debe tener al menos 16 caracteres'),
  PANEL_ORIGIN: z.string().url().default('http://localhost:5173'),
  /** URL pública de la API; se usará para registrar el webhook de WhatsApp (Fase 2). */
  PUBLIC_API_URL: optionalUrl,

  // Fase 2. Todas opcionales: sin ellas la API arranca igual, sin bot de WhatsApp.
  /** redis://default:<password>@redis.duck-hack.cloud:6379/0 — sesiones del bot y colas. */
  REDIS_URL: optionalString,
  /** Routes API + Geocoding API (key restringida a la IP del servidor). */
  GOOGLE_MAPS_API_KEY: optionalString,
  WA_PHONE_NUMBER_ID: optionalString,
  WA_ACCESS_TOKEN: optionalString,
  WA_APP_SECRET: optionalString,
  WA_VERIFY_TOKEN: optionalString,
  WA_GRAPH_VERSION: z.string().default('v25.0'),

  // Fase 6 (parte 4)
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  /** Webhook de Slack, Discord o Google Chat donde llegan las alertas del sistema. */
  ALERT_WEBHOOK_URL: optionalUrl,
});

export type Config = z.infer<typeof Env>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return Env.parse(env);
}

export type WhatsAppConfig = {
  phoneNumberId: string;
  accessToken: string;
  appSecret: string;
  verifyToken: string;
  graphVersion: string;
};

/** Credenciales de WhatsApp completas, o null si falta alguna. */
export function whatsappConfig(config: Config): WhatsAppConfig | null {
  const { WA_PHONE_NUMBER_ID, WA_ACCESS_TOKEN, WA_APP_SECRET, WA_VERIFY_TOKEN } = config;
  if (!WA_PHONE_NUMBER_ID || !WA_ACCESS_TOKEN || !WA_APP_SECRET || !WA_VERIFY_TOKEN) return null;
  return {
    phoneNumberId: WA_PHONE_NUMBER_ID,
    accessToken: WA_ACCESS_TOKEN,
    appSecret: WA_APP_SECRET,
    verifyToken: WA_VERIFY_TOKEN,
    graphVersion: config.WA_GRAPH_VERSION,
  };
}
