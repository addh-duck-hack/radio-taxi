import { useQuery } from '@tanstack/react-query';
import type { BackupInfo, SystemStatus } from '@radiotaxi/shared';
import { api } from '../lib/api';
import { ErrorText } from '../components/ErrorText';

const when = (iso: string) =>
  new Date(iso).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });

const size = (bytes: number | null) =>
  bytes === null
    ? ''
    : bytes < 1024 * 1024
      ? `${Math.max(1, Math.round(bytes / 1024))} KB`
      : `${(bytes / 1024 / 1024).toLocaleString('es-MX', { maximumFractionDigits: 1 })} MB`;

/**
 * Estado del sistema (Fase 6, parte 4; solo admin): alertas activas, servicios y respaldos. Las
 * mismas alertas llegan al webhook de alertas si ALERT_WEBHOOK_URL está configurado.
 */
export function SystemPage() {
  const status = useQuery({
    queryKey: ['system', 'status'],
    queryFn: () => api<SystemStatus>('/system/status'),
    refetchInterval: 30_000,
  });
  const s = status.data;
  if (!s) return <ErrorText error={status.error} />;

  const checks: { label: string; ok: boolean | null; note: string }[] = [
    {
      label: 'Base de datos (MongoDB)',
      ok: s.checks.mongo,
      note: s.checks.mongo ? 'conectada' : 'sin conexión',
    },
    {
      label: 'Redis (bot y colas)',
      ok: s.checks.redis,
      note:
        s.checks.redis === null ? 'sin configurar' : s.checks.redis ? 'conectado' : 'sin conexión',
    },
    {
      label: 'WhatsApp',
      ok: s.checks.whatsapp,
      note: s.checks.whatsapp ? 'bot activo' : 'bot desactivado (faltan WA_* o REDIS_URL en .env)',
    },
    {
      label: 'Google Maps',
      ok: s.checks.google,
      note: s.checks.google
        ? 'configurado'
        : 'sin GOOGLE_MAPS_API_KEY: no hay tarifas ni direcciones',
    },
    {
      label: 'Webhook de alertas',
      ok: s.checks.alertWebhook,
      note: s.checks.alertWebhook
        ? 'las alertas también llegan al chat configurado'
        : 'sin ALERT_WEBHOOK_URL: las alertas solo se ven aquí',
    },
  ];

  return (
    <section className="system">
      <h2>Estado del sistema</h2>
      <p className="small muted">
        API en marcha desde {when(s.startedAt)}. Se actualiza cada 30 s.
      </p>

      <div className="card stack">
        <h3>Alertas</h3>
        {s.alerts.length === 0 ? (
          <p className="ok">Sin alertas: todo funciona con normalidad.</p>
        ) : (
          <ul className="alerts">
            {s.alerts.map((a) => (
              <li key={a.code} className={`alert ${a.level}`}>
                <strong>
                  {a.level === 'critical' ? '🚨' : '⚠️'} {a.title}
                </strong>
                {a.detail && <span>{a.detail}</span>}
                <span className="small muted">
                  {a.count === 1 ? 'Una vez' : `${a.count} veces`} desde {when(a.since)} · última{' '}
                  {when(a.lastAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="small muted">
          Una alerta se apaga sola 30 minutos después de la última vez que pasó, o en cuanto el
          servicio se recupera.
        </p>
      </div>

      <div className="card stack">
        <h3>Servicios</h3>
        <table>
          <tbody>
            {checks.map((c) => (
              <tr key={c.label}>
                <td>{c.label}</td>
                <td>
                  <span className={c.ok ? 'ok' : c.ok === null ? 'muted' : 'human-flag'}>
                    {c.ok ? '● ' : '○ '}
                    {c.note}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card stack">
        <h3>Respaldos de la base de datos</h3>
        <Backup label="Último respaldo correcto" b={s.lastOkBackup} />
        {s.lastBackup && (!s.lastBackup.ok || s.lastBackup.error) && (
          <Backup label="Último intento" b={s.lastBackup} />
        )}
        <p className="small muted">
          Los hace el contenedor <code>radiotaxi.backup</code> todos los días; se guardan 14 días en
          el servidor y, si está configurado, se copian fuera con rclone. Cómo restaurar: README →
          Respaldos.
        </p>
      </div>
    </section>
  );
}

function Backup({ label, b }: { label: string; b: BackupInfo | null }) {
  if (!b) {
    return (
      <p>
        {label}: <span className="human-flag">ninguno registrado</span>
      </p>
    );
  }
  return (
    <p>
      {label}: <strong>{when(b.at)}</strong>{' '}
      {b.ok ? (
        <span className="small muted">
          {b.file} {size(b.sizeBytes)} ·{' '}
          {b.offsite ? 'copiado fuera del servidor' : 'solo en el servidor'}
          {b.error && <span className="human-flag"> · {b.error}</span>}
        </span>
      ) : (
        <span className="human-flag">falló: {b.error ?? 'sin detalle'}</span>
      )}
    </p>
  );
}
