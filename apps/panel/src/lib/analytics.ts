declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

/** Identifica al usuario ante GA4 con su id interno (nunca nombre ni correo). */
export function setAnalyticsUser(userId: string) {
  window.gtag?.('set', { user_id: userId });
}

export function clearAnalyticsUser() {
  window.gtag?.('set', { user_id: null });
}

/** Evento de login exitoso, con el rol para distinguir admin de operadora. */
export function trackLogin(role: string) {
  window.gtag?.('event', 'login', { method: role });
}
