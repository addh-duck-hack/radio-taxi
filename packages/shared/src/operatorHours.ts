import { z } from 'zod';

/**
 * Horario en que las operadoras atienden el chat. Fuera de él, si el cliente pide operadora, el
 * bot le dice el horario y sigue atendiendo (no se calla). `days[0]` es domingo, como Date.getDay.
 */

export const WEEKDAY_NAMES = [
  'domingo',
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
] as const;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const DayHoursSchema = z
  .object({
    open: z.boolean(),
    from: z.string().regex(HHMM, 'Hora inválida (HH:MM)'),
    /** Si es menor que `from`, el turno termina al día siguiente (ej. 20:00 a 02:00). */
    to: z.string().regex(HHMM, 'Hora inválida (HH:MM)'),
  })
  .refine((d) => !d.open || d.from !== d.to, {
    message: 'La hora de inicio y fin no pueden ser iguales',
    path: ['to'],
  });
export type DayHours = z.infer<typeof DayHoursSchema>;

export const OperatorHoursInput = z.object({
  /** Atender las 24 h todos los días (ignora `days`). */
  alwaysOpen: z.boolean(),
  days: z.array(DayHoursSchema).length(7),
});
export type OperatorHours = z.infer<typeof OperatorHoursInput>;

export interface OperatorHoursView extends OperatorHours {
  timezone: string;
  openNow: boolean;
  /** Ej. "de lunes a viernes de 07:00 a 22:00 y el sábado de 08:00 a 14:00". */
  summary: string;
}

/** De fábrica atiende siempre (como antes de existir el horario); los días vienen llenos. */
export const DEFAULT_OPERATOR_HOURS: OperatorHours = {
  alwaysOpen: true,
  days: WEEKDAY_NAMES.map(() => ({ open: true, from: '07:00', to: '22:00' })),
};

const toMinutes = (hhmm: string) => {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

/** Día de la semana (0 = domingo) y minutos desde medianoche en la zona horaria dada. */
export function localDayTime(at: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return {
    weekday: WEEKDAY_INDEX[get('weekday')] ?? 0,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

/** ¿Hay operadoras a esta hora? Los turnos que cruzan medianoche cuentan en la madrugada. */
export function isWithinHours(hours: OperatorHours, at: Date, timeZone: string): boolean {
  if (hours.alwaysOpen) return true;
  const { weekday, minutes } = localDayTime(at, timeZone);

  const today = hours.days[weekday];
  if (today?.open) {
    const from = toMinutes(today.from);
    const to = toMinutes(today.to);
    if (from < to ? minutes >= from && minutes < to : minutes >= from) return true;
  }
  // Madrugada de un turno que empezó ayer
  const yesterday = hours.days[(weekday + 6) % 7];
  if (yesterday?.open) {
    const from = toMinutes(yesterday.from);
    const to = toMinutes(yesterday.to);
    if (from > to && minutes < to) return true;
  }
  return false;
}

/** El horario en palabras para el cliente, empezando en lunes y juntando días iguales. */
export function describeHours(hours: OperatorHours): string {
  if (hours.alwaysOpen) return 'las 24 horas, todos los días';
  const order = [1, 2, 3, 4, 5, 6, 0];
  const groups: { days: number[]; label: string }[] = [];
  for (const d of order) {
    const h = hours.days[d];
    if (!h?.open) {
      groups.push({ days: [d], label: '' });
      continue;
    }
    const label = `de ${h.from} a ${h.to}`;
    const last = groups.at(-1);
    if (last && last.label === label) last.days.push(d);
    else groups.push({ days: [d], label });
  }
  const parts = groups
    .filter((g) => g.label)
    .map((g) => {
      const first = WEEKDAY_NAMES[g.days[0]!];
      const lastDay = WEEKDAY_NAMES[g.days.at(-1)!];
      if (g.days.length === 1) return `el ${first} ${g.label}`;
      if (g.days.length === 2) return `${first} y ${lastDay} ${g.label}`;
      return `de ${first} a ${lastDay} ${g.label}`;
    });
  if (!parts.length) return 'en el horario de la central';
  if (parts.length === 1) return parts[0]!;
  return `${parts.slice(0, -1).join(', ')} y ${parts.at(-1)}`;
}
