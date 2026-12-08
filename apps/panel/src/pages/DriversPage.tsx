import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { Driver } from '../lib/types';
import { ErrorText } from '../components/ErrorText';

const STATUS_LABEL: Record<Driver['live']['status'], string> = {
  offline: 'Desconectado',
  available: 'Disponible',
  offered: 'Con oferta',
  en_route: 'En camino',
  on_trip: 'En viaje',
};

export function DriversPage() {
  const isAdmin = useAuth().user?.role === 'admin';
  const qc = useQueryClient();
  const drivers = useQuery({
    queryKey: ['drivers'],
    queryFn: () => api<Driver[]>('/drivers'),
    refetchInterval: 10_000,
  });

  const create = useMutation({
    mutationFn: (body: object) => api('/drivers', { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['drivers'] }),
  });
  const update = useMutation({
    mutationFn: ({ id, ...body }: { id: string; active?: boolean; pin?: string }) =>
      api(`/drivers/${id}`, { method: 'PATCH', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['drivers'] }),
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const form = Object.fromEntries(new FormData(formEl));
    create.mutate(form, { onSuccess: () => formEl.reset() });
  }

  function changePin(d: Driver) {
    const pin = window.prompt(`Nuevo PIN para ${d.name} (4 a 6 dígitos)`);
    if (pin) update.mutate({ id: d.id, pin });
  }

  return (
    <section>
      <h2>Conductores</h2>
      {isAdmin && (
        <form className="card inline" onSubmit={onSubmit}>
          <input name="name" placeholder="Nombre" required />
          <input name="phone" placeholder="Teléfono (10 dígitos)" required />
          <input name="pin" placeholder="PIN" inputMode="numeric" required />
          <button disabled={create.isPending}>Agregar</button>
        </form>
      )}
      <ErrorText error={create.error ?? update.error ?? drivers.error} />
      <table>
        <thead>
          <tr>
            <th>Nombre</th>
            <th>Teléfono</th>
            <th>Unidad</th>
            <th>Estado</th>
            <th>Último GPS</th>
            <th>Activo</th>
            {isAdmin && <th />}
          </tr>
        </thead>
        <tbody>
          {drivers.data?.map((d) => (
            <tr key={d.id} className={d.active ? '' : 'inactive'}>
              <td>{d.name}</td>
              <td>{d.phone}</td>
              <td>{d.vehicle ? `#${d.vehicle.unitNumber} · ${d.vehicle.plate}` : '—'}</td>
              <td>
                <span className={`badge ${d.live.status}`}>{STATUS_LABEL[d.live.status]}</span>
              </td>
              <td>
                <GpsCell driver={d} />
              </td>
              <td>{d.active ? 'Sí' : 'No'}</td>
              {isAdmin && (
                <td className="actions">
                  <button className="link" onClick={() => changePin(d)}>
                    Cambiar PIN
                  </button>
                  <button
                    className="link"
                    onClick={() => update.mutate({ id: d.id, active: !d.active })}
                  >
                    {d.active ? 'Desactivar' : 'Activar'}
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {drivers.data?.length === 0 && <p className="muted">Aún no hay conductores.</p>}
    </section>
  );
}

/** Hace cuánto llegó el último GPS, con liga al punto en Google Maps. */
function GpsCell({ driver }: { driver: Driver }) {
  const { updatedAt, location } = driver.live;
  if (!updatedAt || !location) return <span className="muted">—</span>;
  const s = Math.max(0, Math.round((Date.now() - new Date(updatedAt).getTime()) / 1000));
  const age =
    s < 60 ? `hace ${s} s` : s < 3600 ? `hace ${Math.round(s / 60)} min` : 'hace más de 1 h';
  const [lng, lat] = location.coordinates;
  // Más de 60 s sin GPS: el Dispatcher (Fase 4) no lo toma en cuenta
  const stale = s > 60 && driver.live.status !== 'offline';
  return (
    <a
      className={stale ? 'error' : undefined}
      href={`https://www.google.com/maps?q=${lat},${lng}`}
      target="_blank"
      rel="noreferrer"
    >
      {age}
    </a>
  );
}
