const TOKEN_KEY = 'radiotaxi.driver.token';

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Sin señal: la petición no llegó al servidor. */
export class OfflineError extends Error {
  constructor() {
    super('Sin conexión');
  }
}

/** Se llama cuando el servidor rechaza el token (sesión vencida o conductor desactivado). */
let onUnauthorized: () => void = () => {};
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const token = tokenStore.get();
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method: init.method ?? 'GET',
      headers: {
        ...(init.body !== undefined && { 'content-type': 'application/json' }),
        ...(token && { authorization: `Bearer ${token}` }),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new OfflineError();
  }
  // nginx responde 502/504 si la API se está reiniciando: se trata como falta de señal
  if (res.status === 502 || res.status === 503 || res.status === 504) throw new OfflineError();
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && token) onUnauthorized();
    const issue = data?.issues?.[0];
    throw new ApiError(res.status, issue?.message ?? data?.error ?? 'Error del servidor');
  }
  return data as T;
}
