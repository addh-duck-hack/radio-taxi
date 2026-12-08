import type { DriverMeView } from '@radiotaxi/shared';
import { ApiError, OfflineError, api } from './api';

/**
 * Acciones que no llegaron al servidor por falta de señal. Se guardan en el teléfono y se
 * reenvían en orden al recuperar la conexión. El servidor las acepta aunque se repitan.
 * Las ofertas no se encolan: vencen en segundos.
 */
export interface PendingAction {
  path: string;
  body: unknown;
  at: number;
}

const KEY = 'radiotaxi.driver.pending';

export function pendingActions(): PendingAction[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as PendingAction[];
  } catch {
    return [];
  }
}

function save(list: PendingAction[]) {
  if (list.length) localStorage.setItem(KEY, JSON.stringify(list));
  else localStorage.removeItem(KEY);
}

export function clearPending() {
  save([]);
}

/** Manda la acción; sin señal la deja pendiente y regresa null. */
export async function sendOrQueue(path: string, body: unknown): Promise<DriverMeView | null> {
  if (pendingActions().length) {
    // Mantener el orden: si ya hay pendientes, esta va detrás
    save([...pendingActions(), { path, body, at: Date.now() }]);
    return flushPending();
  }
  try {
    return await api<DriverMeView>(path, { method: 'POST', body });
  } catch (err) {
    if (!(err instanceof OfflineError)) throw err;
    save([{ path, body, at: Date.now() }]);
    return null;
  }
}

let flushing: Promise<DriverMeView | null> | null = null;

/**
 * Reenvía las pendientes en orden. Si el servidor rechaza una (ej. la operadora canceló el
 * viaje mientras tanto), se descarta: manda lo que diga el servidor.
 */
export function flushPending(): Promise<DriverMeView | null> {
  flushing ??= (async () => {
    let last: DriverMeView | null = null;
    try {
      for (;;) {
        const [next, ...rest] = pendingActions();
        if (!next) return last;
        try {
          last = await api<DriverMeView>(next.path, { method: 'POST', body: next.body });
        } catch (err) {
          if (err instanceof OfflineError) return last;
          if (!(err instanceof ApiError)) throw err;
        }
        save(rest);
      }
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}
