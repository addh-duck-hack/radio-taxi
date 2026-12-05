import type { Redis } from 'ioredis';
import type { GeocodeResult, LatLng } from '../routing/types.js';

export type BotStep =
  | 'confirm_last_origin'
  | 'origin'
  | 'origin_confirm'
  | 'references'
  | 'destination'
  | 'destination_confirm'
  | 'payment'
  | 'confirm';

export interface Place {
  location: LatLng;
  text?: string;
  references?: string;
}

/** Estado de la conversación de un cliente mientras arma su pedido. */
export interface BotSession {
  step: BotStep;
  origin?: Place;
  destination?: Place;
  /** El cliente eligió no dar destino (se cobra por taxímetro). */
  noDestination?: boolean;
  /** Dirección geocodificada que se le preguntó "¿Es aquí?". */
  pending?: GeocodeResult;
  route?: { distanceM: number; durationS: number };
  fare?: number;
  /** Clave de Settings.paymentMethods. */
  paymentMethod?: string;
}

export interface SessionStore {
  get(waId: string): Promise<BotSession | null>;
  set(waId: string, session: BotSession): Promise<void>;
  delete(waId: string): Promise<void>;
}

/** 30 minutos sin contestar y la conversación empieza de cero. */
export const SESSION_TTL_S = 30 * 60;

export class RedisSessionStore implements SessionStore {
  constructor(
    private redis: Redis,
    private prefix = 'radiotaxi:bot:',
  ) {}

  async get(waId: string) {
    const raw = await this.redis.get(this.prefix + waId);
    return raw ? (JSON.parse(raw) as BotSession) : null;
  }

  async set(waId: string, session: BotSession) {
    await this.redis.set(this.prefix + waId, JSON.stringify(session), 'EX', SESSION_TTL_S);
  }

  async delete(waId: string) {
    await this.redis.del(this.prefix + waId);
  }
}

/** Para pruebas. */
export class MemorySessionStore implements SessionStore {
  sessions = new Map<string, BotSession>();
  async get(waId: string) {
    return structuredClone(this.sessions.get(waId)) ?? null;
  }
  async set(waId: string, session: BotSession) {
    this.sessions.set(waId, structuredClone(session));
  }
  async delete(waId: string) {
    this.sessions.delete(waId);
  }
}
