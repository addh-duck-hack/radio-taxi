import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DispatchSettings as Settings } from '@radiotaxi/shared';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ErrorText } from './ErrorText';

/** Solo el admin cambia el modo; la operadora lo ve para saber si debe aprobar los pedidos. */
export function DispatchSettings() {
  const qc = useQueryClient();
  const isAdmin = useAuth().user?.role === 'admin';
  const settings = useQuery({
    queryKey: ['settings', 'dispatch'],
    queryFn: () => api<Settings>('/settings/dispatch'),
  });
  const save = useMutation({
    mutationFn: (body: Partial<Settings>) =>
      api<Settings>('/settings/dispatch', { method: 'PUT', body }),
    onSuccess: (data) => qc.setQueryData(['settings', 'dispatch'], data),
  });
  const s = settings.data;
  if (!s) return <ErrorText error={settings.error} />;

  const modeText =
    s.dispatchMode === 'auto'
      ? 'Automático: los pedidos del bot buscan unidad solos.'
      : 'Revisión: los pedidos del bot esperan a que la central pulse «Buscar unidad».';

  if (!isAdmin) {
    return (
      <p className="small muted">
        Despacho {modeText} Cada conductor tiene {s.offerTimeoutS} s para aceptar.
      </p>
    );
  }
  return (
    <div className="dispatch-settings">
      <label>
        Despacho de pedidos del bot
        <select
          value={s.dispatchMode}
          disabled={save.isPending}
          onChange={(e) =>
            save.mutate({ dispatchMode: e.target.value as Settings['dispatchMode'] })
          }
        >
          <option value="review">Revisión (la central aprueba)</option>
          <option value="auto">Automático</option>
        </select>
      </label>
      <label>
        Segundos para aceptar
        <input
          type="number"
          min={15}
          max={120}
          defaultValue={s.offerTimeoutS}
          key={s.offerTimeoutS}
          disabled={save.isPending}
          onBlur={(e) => {
            const n = Number(e.target.value);
            if (n !== s.offerTimeoutS && Number.isInteger(n) && n >= 15 && n <= 120) {
              save.mutate({ offerTimeoutS: n });
            } else {
              e.target.value = String(s.offerTimeoutS);
            }
          }}
        />
      </label>
      <p className="small muted">{modeText}</p>
      <ErrorText error={save.error} />
    </div>
  );
}
