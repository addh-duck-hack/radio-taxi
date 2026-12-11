import fp from 'fastify-plugin';
import { HttpError } from './errors.js';

/**
 * Límite de peticiones en memoria (Fase 6, parte 4). La API corre en una sola instancia, así que
 * no hace falta Redis: ventanas fijas por llave que se limpian solas.
 *
 * - General: peticiones por IP a /api/v1 (el panel de varias operadoras en la misma oficina
 *   comparte IP; el tope deja margen de sobra para eso).
 * - Intentos fallidos: login del panel, login del conductor (PIN de 4 dígitos) y la contraseña
 *   actual al cambiarla. Solo cuentan los fallos; un acierto limpia la cuenta de esa llave.
 */
export interface RateLimits {
  /** Peticiones por IP por minuto a /api/v1. */
  perIpPerMin: number;
  /** Fallos por correo, teléfono o usuario en 15 min. */
  failuresPerAccount: number;
  /** Fallos por IP en 15 min (todas las cuentas). */
  failuresPerIp: number;
}

export const DEFAULT_RATE_LIMITS: RateLimits = {
  perIpPerMin: 600,
  failuresPerAccount: 5,
  failuresPerIp: 20,
};

const FAILURE_WINDOW_MS = 15 * 60_000;

interface Bucket {
  count: number;
  resetAt: number;
}

export class FixedWindow {
  private buckets = new Map<string, Bucket>();

  constructor(private now: () => number = Date.now) {}

  /** Segundos que faltan si la llave ya llegó a `max`; null si todavía puede. */
  blocked(key: string, max: number): number | null {
    const b = this.current(key);
    return b && b.count >= max ? Math.ceil((b.resetAt - this.now()) / 1000) : null;
  }

  hit(key: string, windowMs: number): number {
    const b = this.current(key) ?? { count: 0, resetAt: this.now() + windowMs };
    b.count++;
    this.buckets.set(key, b);
    return b.count;
  }

  reset(key: string) {
    this.buckets.delete(key);
  }

  /** Quita ventanas vencidas (la llama un intervalo para no crecer sin fin). */
  sweep() {
    const now = this.now();
    for (const [key, b] of this.buckets) if (b.resetAt <= now) this.buckets.delete(key);
  }

  private current(key: string) {
    const b = this.buckets.get(key);
    if (b && b.resetAt <= this.now()) {
      this.buckets.delete(key);
      return undefined;
    }
    return b;
  }
}

const wait = (s: number) => (s < 90 ? `${s} segundos` : `${Math.ceil(s / 60)} minutos`);

export class TooManyRequests extends HttpError {
  constructor(
    public retryAfterS: number,
    what = 'Demasiados intentos',
  ) {
    super(429, `${what}. Espere ${wait(retryAfterS)} e intente de nuevo.`, {
      'retry-after': String(retryAfterS),
    });
  }
}

export interface FailureGuard {
  /** Lanza 429 si alguna de las llaves ya agotó sus intentos. */
  check(ip: string, account: string): void;
  fail(ip: string, account: string): void;
  succeed(account: string): void;
}

declare module 'fastify' {
  interface FastifyInstance {
    failures: FailureGuard;
  }
}

export default fp<{ limits?: Partial<RateLimits> }>(async (app, opts) => {
  const limits = { ...DEFAULT_RATE_LIMITS, ...opts.limits };
  const requests = new FixedWindow();
  const failures = new FixedWindow();
  const sweep = setInterval(() => {
    requests.sweep();
    failures.sweep();
  }, 60_000);
  sweep.unref();
  app.addHook('onClose', async () => clearInterval(sweep));

  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/')) return;
    const key = `ip:${req.ip}`;
    const retry = requests.blocked(key, limits.perIpPerMin);
    if (retry !== null) {
      req.log.warn({ ip: req.ip }, 'límite de peticiones por IP');
      throw new TooManyRequests(retry, 'Demasiadas peticiones');
    }
    requests.hit(key, 60_000);
  });

  app.decorate('failures', {
    check(ip, account) {
      const retry =
        failures.blocked(`acct:${account}`, limits.failuresPerAccount) ??
        failures.blocked(`ip:${ip}`, limits.failuresPerIp);
      if (retry !== null) throw new TooManyRequests(retry);
    },
    fail(ip, account) {
      failures.hit(`acct:${account}`, FAILURE_WINDOW_MS);
      failures.hit(`ip:${ip}`, FAILURE_WINDOW_MS);
    },
    succeed(account) {
      failures.reset(`acct:${account}`);
    },
  } satisfies FailureGuard);
});
