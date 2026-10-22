import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { api } from '../lib/api';
import type { Driver, Shift, Vehicle } from '../lib/types';
import { ErrorText } from '../components/ErrorText';

export function ShiftsPage() {
  const qc = useQueryClient();
  const shifts = useQuery({ queryKey: ['shifts'], queryFn: () => api<Shift[]>('/shifts') });
  const drivers = useQuery({ queryKey: ['drivers'], queryFn: () => api<Driver[]>('/drivers') });
  const vehicles = useQuery({ queryKey: ['vehicles'], queryFn: () => api<Vehicle[]>('/vehicles') });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['shifts'] });
    qc.invalidateQueries({ queryKey: ['drivers'] });
  };
  const start = useMutation({
    mutationFn: (body: object) => api('/shifts', { method: 'POST', body }),
    onSuccess: refresh,
  });
  const end = useMutation({
    mutationFn: (id: string) => api(`/shifts/${id}/end`, { method: 'POST' }),
    onSuccess: refresh,
  });

  const busyDrivers = new Set(shifts.data?.map((s) => s.driver.id));
  const busyVehicles = new Set(shifts.data?.map((s) => s.vehicle.id));
  const freeDrivers = drivers.data?.filter((d) => d.active && !busyDrivers.has(d.id)) ?? [];
  const freeVehicles = vehicles.data?.filter((v) => v.active && !busyVehicles.has(v.id)) ?? [];

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    start.mutate(Object.fromEntries(new FormData(formEl)), { onSuccess: () => formEl.reset() });
  }

  return (
    <section>
      <h2>Turnos</h2>
      <p className="muted">Qué unidad maneja cada conductor en este momento.</p>
      <form className="card inline" onSubmit={onSubmit}>
        <select name="driverId" required defaultValue="">
          <option value="" disabled>
            Conductor
          </option>
          {freeDrivers.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <select name="vehicleId" required defaultValue="">
          <option value="" disabled>
            Unidad
          </option>
          {freeVehicles.map((v) => (
            <option key={v.id} value={v.id}>
              #{v.unitNumber} · {v.plate}
            </option>
          ))}
        </select>
        <button disabled={start.isPending}>Iniciar turno</button>
      </form>
      <ErrorText error={start.error ?? end.error ?? shifts.error} />
      <table>
        <thead>
          <tr>
            <th>Conductor</th>
            <th>Unidad</th>
            <th>Desde</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {shifts.data?.map((s) => (
            <tr key={s.id}>
              <td>{s.driver.name}</td>
              <td>
                #{s.vehicle.unitNumber} · {s.vehicle.plate} · {s.vehicle.model} {s.vehicle.color}
              </td>
              <td>{new Date(s.startedAt).toLocaleString('es-MX')}</td>
              <td className="actions">
                <button className="link" onClick={() => end.mutate(s.id)}>
                  Terminar turno
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {shifts.data?.length === 0 && <p className="muted">No hay turnos abiertos.</p>}
    </section>
  );
}
