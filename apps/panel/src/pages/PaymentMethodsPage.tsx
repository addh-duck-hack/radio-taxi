import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { MAX_ACTIVE_PAYMENT_METHODS, WA_LIMITS, type PaymentMethod } from '@radiotaxi/shared';
import { api } from '../lib/api';
import { ErrorText } from '../components/ErrorText';

/** Fila editable: los métodos nuevos aún no tienen clave (la genera el servidor). */
type Row = Omit<PaymentMethod, 'key'> & { key?: string };

export function PaymentMethodsPage() {
  const qc = useQueryClient();
  const methods = useQuery({
    queryKey: ['payment-methods'],
    queryFn: () => api<PaymentMethod[]>('/payment-methods'),
  });
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => {
    if (methods.data) setRows(methods.data);
  }, [methods.data]);

  const save = useMutation({
    mutationFn: () =>
      api<PaymentMethod[]>('/payment-methods', { method: 'PUT', body: { methods: rows } }),
    onSuccess: (saved) => qc.setQueryData(['payment-methods'], saved),
  });

  const update = (i: number, patch: Partial<Row>) =>
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, delta: number) => {
    const next = [...rows];
    [next[i], next[i + delta]] = [next[i + delta]!, next[i]!];
    setRows(next);
  };

  function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const label = String(new FormData(form).get('label') ?? '').trim();
    if (!label) return;
    setRows([...rows, { label, active: true }]);
    form.reset();
  }

  const dirty = JSON.stringify(rows) !== JSON.stringify(methods.data ?? []);
  const active = rows.filter((r) => r.active).length;

  return (
    <section>
      <p className="muted">
        Las formas de pago que el bot le ofrece al cliente, en este orden. Con{' '}
        <strong>un solo método activo</strong> el bot no pregunta y usa ese; con 2 o 3 muestra
        botones y con más de 3, una lista. Los métodos no se borran porque los viajes guardados los
        usan: desactívelos.
      </p>

      <table>
        <thead>
          <tr>
            <th>Nombre (lo ve el cliente)</th>
            <th>Activo</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.key ?? `nuevo-${i}`} className={r.active ? '' : 'inactive'}>
              <td>
                <input
                  value={r.label}
                  maxLength={WA_LIMITS.buttonTitle}
                  onChange={(e) => update(i, { label: e.target.value })}
                />
                {!r.key && <span className="badge custom">Nuevo</span>}
              </td>
              <td>
                <input
                  type="checkbox"
                  checked={r.active}
                  onChange={(e) => update(i, { active: e.target.checked })}
                />
              </td>
              <td className="actions">
                <button
                  className="link"
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                  title="Subir"
                >
                  ↑
                </button>
                <button
                  className="link"
                  disabled={i === rows.length - 1}
                  onClick={() => move(i, 1)}
                  title="Bajar"
                >
                  ↓
                </button>
                {!r.key && (
                  <button className="link" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                    Quitar
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <form className="card inline" onSubmit={add}>
        <input
          name="label"
          placeholder="Nuevo método, ej. Tarjeta a bordo"
          maxLength={WA_LIMITS.buttonTitle}
        />
        <button type="submit" className="secondary">
          Agregar
        </button>
      </form>

      {active === 0 && <p className="error">Debe quedar al menos un método activo.</p>}
      {active > MAX_ACTIVE_PAYMENT_METHODS && (
        <p className="error">WhatsApp permite máximo {MAX_ACTIVE_PAYMENT_METHODS} activos.</p>
      )}
      <ErrorText error={save.error ?? methods.error} />
      <div className="msg-actions">
        <button disabled={!dirty || active === 0 || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? 'Guardando…' : 'Guardar cambios'}
        </button>
        {dirty && (
          <button className="link" onClick={() => setRows(methods.data ?? [])}>
            Descartar cambios
          </button>
        )}
        {save.isSuccess && !dirty && <span className="small ok">Guardado ✓</span>}
      </div>
    </section>
  );
}
