declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

/** Identifica al conductor ante GA4 con su id interno (nunca nombre ni teléfono). */
export function setAnalyticsUser(userId: string) {
  window.gtag?.('set', { user_id: userId });
}

export function clearAnalyticsUser() {
  window.gtag?.('set', { user_id: null });
}

export function trackLogin() {
  window.gtag?.('event', 'login', { method: 'driver' });
}
