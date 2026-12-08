import type { PlaceView } from '@radiotaxi/shared';

export const money = (n: number) =>
  n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 });

export function km(m: number) {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
}

/** Abre la navegación en Google Maps o Waze hacia el lugar. */
export function navigationLinks(p: PlaceView) {
  const has = p.lat !== undefined && p.lng !== undefined;
  const dest = has ? `${p.lat},${p.lng}` : encodeURIComponent(p.text ?? '');
  return {
    google: `https://www.google.com/maps/dir/?api=1&destination=${dest}&travelmode=driving`,
    waze: has
      ? `https://waze.com/ul?ll=${p.lat},${p.lng}&navigate=yes`
      : `https://waze.com/ul?q=${dest}&navigate=yes`,
  };
}

export function ago(ts: number | null, now: number) {
  if (!ts) return 'aún no';
  const s = Math.max(0, Math.round((now - ts) / 1000));
  return s < 60 ? `hace ${s} s` : `hace ${Math.round(s / 60)} min`;
}
