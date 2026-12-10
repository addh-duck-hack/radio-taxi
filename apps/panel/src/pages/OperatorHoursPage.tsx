import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  WEEKDAY_NAMES,
  describeHours,
  type DayHours,
  type OperatorHours,
  type OperatorHoursView,
} from '@radiotaxi/shared';
import { api } from '../lib/api';
import { ErrorText } from '../components/ErrorText';

/** Lunes primero, como se lee un horario. */
const ORDER = [1, 2, 3, 4, 5, 6, 0];

/** Horario de las operadoras (solo admin). Fuera de él el bot dice el horario y sigue atendiendo. */
export function OperatorHoursPage() {
  const qc = useQueryClient();
  const saved = useQuery({
    queryKey: ['operator-hours'],
    queryFn: () => api<OperatorHoursView>('/settings/operator-hours'),
  });
  const [form, setForm] = useState<OperatorHours | null>(null);
  useEffect(() => {
    if (saved.data) setForm({ alwaysOpen: saved.data.alwaysOpen, days: saved.data.days });
  }, [saved.data]);

  const save = useMutation({
    mutationFn: (body: OperatorHours) =>
      api<OperatorHoursView>('/settings/operator-hours', { method: 'PUT', body }),
    onSuccess: (view) => qc.setQueryData(['operator-hours'], view),
  });

  if (!form) return <ErrorText error={saved.error} />;

  const setDay = (i: number, patch: Partial<DayHours>) =>
    setForm({ ...form, days: form.days.map((d, j) => (j === i ? { ...d, ...patch } : d)) });
  const copyToWeekdays = () => {
    const monday = form.days[1]!;
    setForm({
      ...form,
      days: form.days.map((d, i) => (i >= 1 && i <= 5 ? { ...monday } : d)),
    });
  };

  const current = saved.data
    ? JSON.stringify({ alwaysOpen: saved.data.alwaysOpen, days: saved.data.days })
    : '';
  const dirty = JSON.stringify(form) !== current;
  const invalid = !form.alwaysOpen && form.days.some((d) => d.open && d.from === d.to);

  return (
    <section>
      <p className="muted">
        Cuándo hay operadoras para atender el chat. Si el cliente escribe <em>operador</em> fuera de
        este horario, el bot le dice el horario y sigue tomando su pedido (el texto se edita en{' '}
        <em>Mensajes → Operadoras fuera de horario</em>). Desde el panel siempre se puede atender un
        chat a mano.
      </p>
      {saved.data && (
        <p className="small">
          Ahora mismo:{' '}
          <strong className={saved.data.openNow ? 'ok' : 'human-flag'}>
            {saved.data.openNow ? 'hay operadoras' : 'fuera de horario'}
          </strong>{' '}
          <span className="muted">(zona horaria {saved.data.timezone})</span>
        </p>
      )}

      <label className="checkbox">
        <input
          type="checkbox"
          checked={form.alwaysOpen}
          onChange={(e) => setForm({ ...form, alwaysOpen: e.target.checked })}
        />{' '}
        Atender las 24 horas, todos los días
      </label>

      {!form.alwaysOpen && (
        <>
          <table className="hours">
            <thead>
              <tr>
                <th>Día</th>
                <th>Atiende</th>
                <th>Desde</th>
                <th>Hasta</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {ORDER.map((i) => {
                const d = form.days[i]!;
                return (
                  <tr key={i} className={d.open ? '' : 'inactive'}>
                    <td className="capitalize">{WEEKDAY_NAMES[i]}</td>
                    <td>
                      <input
                        type="checkbox"
                        checked={d.open}
                        onChange={(e) => setDay(i, { open: e.target.checked })}
                      />
                    </td>
                    <td>
                      <input
                        type="time"
                        value={d.from}
                        disabled={!d.open}
                        onChange={(e) => setDay(i, { from: e.target.value })}
                      />
                    </td>
                    <td>
                      <input
                        type="time"
                        value={d.to}
                        disabled={!d.open}
                        onChange={(e) => setDay(i, { to: e.target.value })}
                      />
                    </td>
                    <td className="small muted">
                      {d.open && d.to < d.from && 'termina al día siguiente'}
                      {d.open && d.to === d.from && <span className="error">inicio = fin</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <button className="link small" onClick={copyToWeekdays}>
            Copiar el horario del lunes a martes–viernes
          </button>
        </>
      )}

      <p className="small">
        El cliente leerá: <em>«Le atendemos {describeHours(form)}.»</em>
      </p>

      <ErrorText error={save.error} />
      <div className="msg-actions">
        <button disabled={!dirty || invalid || save.isPending} onClick={() => save.mutate(form)}>
          {save.isPending ? 'Guardando…' : 'Guardar horario'}
        </button>
        {dirty && saved.data && (
          <button
            className="link"
            onClick={() => setForm({ alwaysOpen: saved.data.alwaysOpen, days: saved.data.days })}
          >
            Descartar cambios
          </button>
        )}
        {save.isSuccess && !dirty && <span className="small ok">Guardado ✓</span>}
      </div>
    </section>
  );
}
