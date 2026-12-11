import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import {
  SettingsInput,
  estimateFare,
  type FareConfig,
  type ServiceBounds,
  type SettingsView,
} from '@radiotaxi/shared';
import { api } from '../lib/api';
import { money } from '../lib/format';
import { ErrorText } from '../components/ErrorText';

type Form = Omit<SettingsView, 'timezone' | 'updatedAt'>;

/** Nombre de cada campo para los errores de validación. */
const FIELD: Record<string, string> = {
  base: 'Banderazo',
  perKm: 'Por km',
  perMin: 'Por minuto',
  minimum: 'Tarifa mínima',
  nightSurcharge: 'Recargo nocturno',
  nightStart: 'Inicio del horario nocturno',
  nightEnd: 'Fin del horario nocturno',
  roundTo: 'Redondeo',
  offerTimeoutS: 'Segundos para aceptar',
  radiiM: 'Radios de búsqueda',
  maxCandidates: 'Conductores por radio',
  gpsStaleS: 'GPS vigente',
  serviceArea: 'Zona para buscar direcciones',
  serviceBounds: 'Rectángulo de la zona',
  south: 'Sur',
  west: 'Oeste',
  north: 'Norte',
  east: 'Este',
};

const DEFAULT_BOUNDS: ServiceBounds = { south: 20.0, west: -98.85, north: 20.2, east: -98.58 };

const toForm = ({ timezone, updatedAt, ...form }: SettingsView): Form => {
  void timezone;
  void updatedAt;
  return form;
};
/** Número del input; vacío = NaN para que la validación lo marque. */
const num = (v: string) => (v.trim() === '' ? NaN : Number(v));
const shown = (n: number) => (Number.isNaN(n) ? '' : n);

/**
 * Configuración de la central (Fase 6, parte 3; solo admin): tarifas con vista previa, cómo se
 * buscan conductores y la zona de servicio. Los cambios aplican al siguiente pedido.
 */
export function SettingsPage() {
  const qc = useQueryClient();
  const saved = useQuery({ queryKey: ['settings'], queryFn: () => api<SettingsView>('/settings') });
  const [form, setForm] = useState<Form | null>(null);
  useEffect(() => {
    if (saved.data) setForm(toForm(saved.data));
  }, [saved.data]);

  const save = useMutation({
    mutationFn: (body: SettingsInput) => api<SettingsView>('/settings', { method: 'PUT', body }),
    onSuccess: (view) => {
      qc.setQueryData(['settings'], view);
      // El selector rápido de despacho en Viajes
      void qc.invalidateQueries({ queryKey: ['settings', 'dispatch'], exact: true });
    },
  });

  if (!form || !saved.data) return <ErrorText error={saved.error} />;

  const parsed = SettingsInput.safeParse(form);
  const issue = parsed.success ? null : parsed.error.issues[0]!;
  const invalid = issue
    ? `${
        issue.path
          .map((p) => FIELD[String(p)])
          .filter(Boolean)
          .join(' · ') || 'Dato'
      }: ${issue.message}`
    : null;
  const dirty = JSON.stringify(form) !== JSON.stringify(toForm(saved.data));

  const set = (patch: Partial<Form>) => {
    save.reset();
    setForm({ ...form, ...patch });
  };
  const setFare = (patch: Partial<FareConfig>) => set({ fare: { ...form.fare, ...patch } });

  return (
    <section className="settings">
      <h2>Configuración</h2>
      <p className="muted">
        Los cambios aplican al siguiente pedido; los viajes en curso conservan su tarifa.
        {saved.data.updatedAt &&
          ` Última modificación: ${new Date(saved.data.updatedAt).toLocaleString('es-MX', {
            dateStyle: 'medium',
            timeStyle: 'short',
          })}.`}
      </p>

      <div className="card stack">
        <h3>Tarifa estimada</h3>
        <p className="small muted">
          Banderazo + km × por km + minutos × por minuto, nunca menos que la mínima. En el horario
          nocturno se suma el recargo y al final se redondea.
        </p>
        <div className="settings-grid">
          <Money label="Banderazo" value={form.fare.base} onChange={(base) => setFare({ base })} />
          <Money label="Por km" value={form.fare.perKm} onChange={(perKm) => setFare({ perKm })} />
          <Money
            label="Por minuto"
            value={form.fare.perMin}
            onChange={(perMin) => setFare({ perMin })}
          />
          <Money
            label="Tarifa mínima"
            value={form.fare.minimum}
            onChange={(minimum) => setFare({ minimum })}
          />
          <label>
            Redondear a
            <select
              value={form.fare.roundTo}
              onChange={(e) => setFare({ roundTo: Number(e.target.value) })}
            >
              {[1, 5, 10, 20].map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? 'Al peso' : `Múltiplos de $${n}`}
                </option>
              ))}
              {![1, 5, 10, 20].includes(form.fare.roundTo) && (
                <option value={form.fare.roundTo}>Múltiplos de ${form.fare.roundTo}</option>
              )}
            </select>
          </label>
          <label>
            Recargo nocturno (%)
            <input
              type="number"
              min={0}
              max={100}
              step={5}
              value={shown(Math.round(form.fare.nightSurcharge * 1000) / 10)}
              onChange={(e) => setFare({ nightSurcharge: num(e.target.value) / 100 })}
            />
          </label>
          <label>
            Nocturno desde
            <input
              type="time"
              value={form.fare.nightStart}
              onChange={(e) => setFare({ nightStart: e.target.value })}
            />
          </label>
          <label>
            hasta
            <input
              type="time"
              value={form.fare.nightEnd}
              onChange={(e) => setFare({ nightEnd: e.target.value })}
            />
          </label>
        </div>
        <FarePreview fare={form.fare} valid={!issue || issue.path[0] !== 'fare'} />
      </div>

      <div className="card stack">
        <h3>Despacho</h3>
        <div className="settings-grid">
          <label>
            Pedidos del bot
            <select
              value={form.dispatchMode}
              onChange={(e) => set({ dispatchMode: e.target.value as Form['dispatchMode'] })}
            >
              <option value="review">Revisión (la central aprueba)</option>
              <option value="auto">Automático (buscan unidad solos)</option>
            </select>
          </label>
          <Num
            label="Segundos para aceptar"
            hint="Tiempo que suena la oferta en el teléfono del conductor (15 a 120)."
            value={form.offerTimeoutS}
            onChange={(offerTimeoutS) => set({ offerTimeoutS })}
          />
          <Num
            label="Conductores por radio"
            hint="Cuántos de los más cercanos se consideran en cada radio (1 a 20)."
            value={form.maxCandidates}
            onChange={(maxCandidates) => set({ maxCandidates })}
          />
          <Num
            label="GPS vigente (segundos)"
            hint="Conductores sin reportar ubicación en este tiempo no reciben ofertas."
            value={form.gpsStaleS}
            onChange={(gpsStaleS) => set({ gpsStaleS })}
          />
        </div>
        <Radii radiiM={form.radiiM} onChange={(radiiM) => set({ radiiM })} />
      </div>

      <div className="card stack">
        <h3>Pedidos y zona de servicio</h3>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={form.requireDestination}
            onChange={(e) => set({ requireDestination: e.target.checked })}
          />{' '}
          El cliente debe dar un destino
        </label>
        <p className="small muted">
          {form.requireDestination
            ? 'El bot no acepta el pedido sin destino.'
            : 'El cliente puede contestar "sin destino" y se le cobra por taxímetro.'}
        </p>
        <label>
          Zona para buscar direcciones
          <input
            value={form.serviceArea}
            maxLength={80}
            placeholder="Ej. Pachuca, Hidalgo"
            onChange={(e) => set({ serviceArea: e.target.value })}
          />
        </label>
        <p className="small muted">
          Se agrega a cada dirección escrita para buscarla en Google (por ejemplo, para que
          &quot;Calle Hidalgo 10&quot; no salga en otro estado).
        </p>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={form.serviceBounds !== null}
            onChange={(e) => set({ serviceBounds: e.target.checked ? DEFAULT_BOUNDS : null })}
          />{' '}
          Preferir direcciones dentro de un rectángulo
        </label>
        {form.serviceBounds && (
          <>
            <div className="settings-grid">
              {(['north', 'south', 'west', 'east'] as const).map((k) => (
                <label key={k}>
                  {FIELD[k]} ({k === 'north' || k === 'south' ? 'latitud' : 'longitud'})
                  <input
                    type="number"
                    step={0.01}
                    value={shown(form.serviceBounds![k])}
                    onChange={(e) =>
                      set({ serviceBounds: { ...form.serviceBounds!, [k]: num(e.target.value) } })
                    }
                  />
                </label>
              ))}
            </div>
            <p className="small muted">
              Las direcciones que caen fuera se marcan como aproximadas para que la operadora las
              revise.
            </p>
          </>
        )}
        <p className="small muted">
          Zona horaria de la central: {saved.data.timezone} (horario nocturno, reportes y horario de
          operadoras).
        </p>
      </div>

      <div className="settings-actions">
        {invalid && <p className="error">{invalid}</p>}
        <ErrorText error={save.error} />
        {save.isSuccess && !dirty && <p className="ok">Cambios guardados.</p>}
        <button
          className="secondary"
          disabled={!dirty || save.isPending}
          onClick={() => {
            save.reset();
            setForm(toForm(saved.data));
          }}
        >
          Descartar
        </button>
        <button
          disabled={!dirty || !!issue || save.isPending}
          onClick={() => parsed.success && save.mutate(parsed.data)}
        >
          {save.isPending ? 'Guardando…' : 'Guardar cambios'}
        </button>
      </div>
    </section>
  );
}

function Num({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint?: ReactNode;
  value: number;
  onChange: (n: number) => void;
}) {
  return (
    <label>
      {label}
      <input type="number" value={shown(value)} onChange={(e) => onChange(num(e.target.value))} />
      {hint && <span className="small muted">{hint}</span>}
    </label>
  );
}

function Money(props: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <label>
      {props.label}
      <span className="money-input">
        $
        <input
          type="number"
          min={0}
          step={0.5}
          value={shown(props.value)}
          onChange={(e) => props.onChange(num(e.target.value))}
        />
      </span>
    </label>
  );
}

/** Radios de búsqueda: se capturan en km, se guardan en metros. */
function Radii({ radiiM, onChange }: { radiiM: number[]; onChange: (r: number[]) => void }) {
  return (
    <div>
      <span>Radios de búsqueda (km)</span>
      <div className="radii">
        {radiiM.map((m, i) => (
          <span key={i} className="money-input">
            {i + 1}.
            <input
              type="number"
              min={0.2}
              max={50}
              step={0.5}
              value={shown(m / 1000)}
              onChange={(e) =>
                onChange(
                  radiiM.map((r, j) => (j === i ? Math.round(num(e.target.value) * 1000) : r)),
                )
              }
            />
            {radiiM.length > 1 && (
              <button
                className="link"
                aria-label="Quitar radio"
                onClick={() => onChange(radiiM.filter((_, j) => j !== i))}
              >
                ✕
              </button>
            )}
          </span>
        ))}
        {radiiM.length < 5 && (
          <button
            className="link"
            onClick={() => onChange([...radiiM, (radiiM[radiiM.length - 1] ?? 0) + 5000])}
          >
            + Agregar radio
          </button>
        )}
      </div>
      <p className="small muted">
        Primero se buscan conductores libres dentro del radio más chico; si nadie acepta, se pasa al
        siguiente.
      </p>
    </div>
  );
}

/** Cuánto saldría un viaje de ejemplo con los valores que se están editando (sin guardar). */
function FarePreview({ fare, valid }: { fare: FareConfig; valid: boolean }) {
  const [km, setKm] = useState(5);
  const [min, setMin] = useState(15);
  const calc = (night: boolean) =>
    estimateFare({
      distanceM: km * 1000,
      durationS: min * 60,
      // De noche: justo a la hora en que empieza el recargo. De día: sin horario nocturno
      at: new Date(`2026-01-01T${night ? fare.nightStart : '12:00'}:00Z`),
      timeZone: 'UTC',
      fare: night ? fare : { ...fare, nightStart: '00:00', nightEnd: '00:00' },
    }).amount;
  const ok = valid && km >= 0 && min >= 0;
  return (
    <div className="fare-preview">
      <span className="small">Ejemplo: un viaje de</span>
      <input
        type="number"
        min={0}
        step={0.5}
        value={km}
        onChange={(e) => setKm(Number(e.target.value))}
      />
      <span className="small">km y</span>
      <input type="number" min={0} value={min} onChange={(e) => setMin(Number(e.target.value))} />
      <span className="small">min cuesta</span>
      {ok ? (
        <strong>
          {money(calc(false))} de día · {money(calc(true))} de noche
        </strong>
      ) : (
        <span className="small muted">— (corrige la tarifa)</span>
      )}
    </div>
  );
}
