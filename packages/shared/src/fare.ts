/**
 * Tarifa estimada. Función pura: ver la nota "Tarifa Estimada" del vault.
 *
 *   tarifa = banderazo + km × por_km + min × por_min
 *   tarifa = max(tarifa, mínima)
 *   si es horario nocturno: tarifa × (1 + recargo)
 *   redondear al múltiplo configurado
 */
export interface FareConfig {
  base: number;
  perKm: number;
  perMin: number;
  minimum: number;
  /** Fracción: 0.2 = +20 %. */
  nightSurcharge: number;
  /** "HH:MM", hora local de la flota. */
  nightStart: string;
  nightEnd: string;
  roundTo: number;
}

export interface FareInput {
  distanceM: number;
  durationS: number;
  at: Date;
  timeZone: string;
  fare: FareConfig;
}

export interface FareEstimate {
  amount: number;
  night: boolean;
  km: number;
  min: number;
}

export function estimateFare({
  distanceM,
  durationS,
  at,
  timeZone,
  fare,
}: FareInput): FareEstimate {
  const km = distanceM / 1000;
  const min = durationS / 60;
  let amount = fare.base + km * fare.perKm + min * fare.perMin;
  amount = Math.max(amount, fare.minimum);

  const night = isNight(at, timeZone, fare.nightStart, fare.nightEnd);
  if (night) amount *= 1 + fare.nightSurcharge;

  const step = fare.roundTo > 0 ? fare.roundTo : 1;
  amount = Math.round(amount / step) * step;

  return { amount, night, km: round1(km), min: Math.round(min) };
}

/** ¿`at` cae dentro de [start, end) en la hora local? Soporta rangos que cruzan medianoche. */
export function isNight(at: Date, timeZone: string, start: string, end: string): boolean {
  const now = localMinutes(at, timeZone);
  const from = toMinutes(start);
  const to = toMinutes(end);
  if (from === to) return false;
  return from < to ? now >= from && now < to : now >= from || now < to;
}

function localMinutes(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return get('hour') * 60 + get('minute');
}

function toMinutes(hhmm: string): number {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
