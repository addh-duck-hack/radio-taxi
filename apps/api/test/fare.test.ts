import { describe, expect, it } from 'vitest';
import { estimateFare, isNight, type FareConfig } from '../src/fare/estimate.js';

const fare: FareConfig = {
  base: 15,
  perKm: 9,
  perMin: 2,
  minimum: 45,
  nightSurcharge: 0.2,
  nightStart: '22:00',
  nightEnd: '06:00',
  roundTo: 5,
};
const tz = 'America/Mexico_City'; // UTC-6, sin horario de verano
// 12:00 en CDMX = 18:00 UTC
const noon = new Date('2026-12-04T18:00:00Z');

describe('tarifa estimada', () => {
  it('reproduce el ejemplo del vault: 6.2 km y 14 min → $100', () => {
    const r = estimateFare({ distanceM: 6200, durationS: 14 * 60, at: noon, timeZone: tz, fare });
    expect(r.amount).toBe(100); // 15 + 55.8 + 28 = 98.8
    expect(r.night).toBe(false);
    expect(r.km).toBe(6.2);
    expect(r.min).toBe(14);
  });

  it('aplica la tarifa mínima en viajes cortos', () => {
    const r = estimateFare({ distanceM: 800, durationS: 180, at: noon, timeZone: tz, fare });
    expect(r.amount).toBe(45);
  });

  it('aplica el recargo nocturno según la hora local, no la del servidor (UTC)', () => {
    // 23:00 en CDMX = 05:00 UTC del día siguiente
    const at = new Date('2026-12-05T05:00:00Z');
    const r = estimateFare({ distanceM: 6200, durationS: 14 * 60, at, timeZone: tz, fare });
    expect(r.night).toBe(true);
    expect(r.amount).toBe(120); // 98.8 × 1.2 = 118.56 → 120
  });

  it('el recargo nocturno se aplica después de la mínima', () => {
    const at = new Date('2026-12-05T05:00:00Z');
    const r = estimateFare({ distanceM: 500, durationS: 120, at, timeZone: tz, fare });
    expect(r.amount).toBe(55); // 45 × 1.2 = 54 → 55
  });

  it('roundTo 0 redondea al peso', () => {
    const r = estimateFare({
      distanceM: 6200,
      durationS: 14 * 60,
      at: noon,
      timeZone: tz,
      fare: { ...fare, roundTo: 0 },
    });
    expect(r.amount).toBe(99);
  });
});

describe('horario nocturno', () => {
  const at = (hhmmLocal: string) => new Date(`2026-12-04T${hhmmLocal}:00-06:00`);

  it('rango que cruza medianoche (22:00–06:00)', () => {
    expect(isNight(at('21:59'), tz, '22:00', '06:00')).toBe(false);
    expect(isNight(at('22:00'), tz, '22:00', '06:00')).toBe(true);
    expect(isNight(at('03:00'), tz, '22:00', '06:00')).toBe(true);
    expect(isNight(at('06:00'), tz, '22:00', '06:00')).toBe(false);
  });

  it('rango dentro del mismo día', () => {
    expect(isNight(at('13:00'), tz, '12:00', '14:00')).toBe(true);
    expect(isNight(at('14:00'), tz, '12:00', '14:00')).toBe(false);
  });

  it('inicio igual al fin = sin recargo', () => {
    expect(isNight(at('23:00'), tz, '00:00', '00:00')).toBe(false);
  });
});
