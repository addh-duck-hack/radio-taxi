import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { Vehicle } from '../lib/types';
import { ErrorText } from '../components/ErrorText';

export function VehiclesPage() {
  const isAdmin = useAuth().user?.role === 'admin';
  const qc = useQueryClient();
  const vehicles = useQuery({ queryKey: ['vehicles'], queryFn: () => api<Vehicle[]>('/vehicles') });

  const create = useMutation({
    mutationFn: (body: object) => api('/vehicles', { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vehicles'] }),
  });
  const toggle = useMutation({
    mutationFn: (v: Vehicle) =>
      api(`/vehicles/${v.id}`, { method: 'PATCH', body: { active: !v.active } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vehicles'] }),
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    create.mutate(Object.fromEntries(new FormData(formEl)), { onSuccess: () => formEl.reset() });
  }

  return (
    <section>
      <h2>Unidades</h2>
      {isAdmin && (
        <form className="card inline" onSubmit={onSubmit}>
          <input name="unitNumber" placeholder="Número económico" required />
          <input name="plate" placeholder="Placas" required />
          <input name="model" placeholder="Modelo" required />
          <input name="color" placeholder="Color" required />
          <button disabled={create.isPending}>Agregar</button>
        </form>
      )}
      <ErrorText error={create.error ?? toggle.error ?? vehicles.error} />
      <table>
        <thead>
          <tr>
            <th>Económico</th>
            <th>Placas</th>
            <th>Modelo</th>
            <th>Color</th>
            <th>Activa</th>
            {isAdmin && <th />}
          </tr>
        </thead>
        <tbody>
          {vehicles.data?.map((v) => (
            <tr key={v.id} className={v.active ? '' : 'inactive'}>
              <td>#{v.unitNumber}</td>
              <td>{v.plate}</td>
              <td>{v.model}</td>
              <td>{v.color}</td>
              <td>{v.active ? 'Sí' : 'No'}</td>
              {isAdmin && (
                <td className="actions">
                  <button className="link" onClick={() => toggle.mutate(v)}>
                    {v.active ? 'Desactivar' : 'Activar'}
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {vehicles.data?.length === 0 && <p className="muted">Aún no hay unidades.</p>}
    </section>
  );
}
