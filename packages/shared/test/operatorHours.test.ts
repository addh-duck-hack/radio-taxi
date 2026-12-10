import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OPERATOR_HOURS,
  OperatorHoursInput,
  describeHours,
  isWithinHours,
  localDayTime,
  type OperatorHours,
} from '../src/operatorHours.js';

const TZ = 'America/Mexico_City'; // UTC-6 todo el año
/** Hora local de CDMX → Date. 2026-12-07 es lunes. */
const at = (day: number, hhmm: string) =>
  new Date(`2026-12-${String(day).padStart(2, '0')}T${hhmm}:00-06:00`);

const closed = { open: false, from: '07:00', to: '22:00' };
const weekdays = (from: string, to: string): OperatorHours => ({
  alwaysOpen: false,
  days: [
    closed,
    ...Array(5).fill({ open: true, from, to }),
    { open: true, from: '08:00', to: '14:00' },
  ],
});

describe('horario de las operadoras', () => {
  it('lee día y hora en la zona de la flota', () => {
    expect(localDayTime(at(7, '23:30'), TZ)).toEqual({ weekday: 1, minutes: 23 * 60 + 30 });
  });

  it('de fábrica atiende siempre', () => {
    expect(isWithinHours(DEFAULT_OPERATOR_HOURS, at(6, '03:00'), TZ)).toBe(true);
  });

  it('dentro y fuera del horario del día', () => {
    const h = weekdays('07:00', '22:00');
    expect(isWithinHours(h, at(7, '07:00'), TZ)).toBe(true);
    expect(isWithinHours(h, at(7, '21:59'), TZ)).toBe(true);
    expect(isWithinHours(h, at(7, '22:00'), TZ)).toBe(false);
    expect(isWithinHours(h, at(7, '06:59'), TZ)).toBe(false);
    expect(isWithinHours(h, at(12, '15:00'), TZ)).toBe(false); // sábado hasta 14:00
    expect(isWithinHours(h, at(13, '12:00'), TZ)).toBe(false); // domingo cerrado
  });

  it('turnos que cruzan medianoche cuentan en la madrugada del día siguiente', () => {
    const h = weekdays('20:00', '02:00');
    expect(isWithinHours(h, at(11, '23:00'), TZ)).toBe(true); // viernes noche
    expect(isWithinHours(h, at(12, '01:30'), TZ)).toBe(true); // madrugada del sábado
    expect(isWithinHours(h, at(12, '02:00'), TZ)).toBe(false);
    expect(isWithinHours(h, at(7, '01:00'), TZ)).toBe(false); // el domingo no hubo turno
  });

  it('describe el horario juntando días iguales', () => {
    expect(describeHours(weekdays('07:00', '22:00'))).toBe(
      'de lunes a viernes de 07:00 a 22:00 y el sábado de 08:00 a 14:00',
    );
    expect(describeHours(DEFAULT_OPERATOR_HOURS)).toBe('las 24 horas, todos los días');
    const two: OperatorHours = {
      alwaysOpen: false,
      days: [
        { open: true, from: '09:00', to: '13:00' },
        closed,
        closed,
        closed,
        closed,
        closed,
        { open: true, from: '09:00', to: '13:00' },
      ],
    };
    // Empezando en lunes, sábado y domingo quedan juntos
    expect(describeHours(two)).toBe('sábado y domingo de 09:00 a 13:00');
    two.days[6] = { open: true, from: '10:00', to: '13:00' };
    expect(describeHours(two)).toBe('el sábado de 10:00 a 13:00 y el domingo de 09:00 a 13:00');
  });

  it('valida las horas', () => {
    const bad = weekdays('07:00', '07:00');
    expect(OperatorHoursInput.safeParse(bad).success).toBe(false);
    expect(OperatorHoursInput.safeParse(weekdays('7:00', '22:00')).success).toBe(false);
    expect(OperatorHoursInput.safeParse({ alwaysOpen: false, days: [] }).success).toBe(false);
    expect(OperatorHoursInput.safeParse(weekdays('07:00', '22:00')).success).toBe(true);
  });
});
