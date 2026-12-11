import {
  SYSTEM_ALERTS_EVENT,
  type AlertCode,
  type AlertLevel,
  type SystemAlert,
} from '@radiotaxi/shared';
import { realtime } from '../realtime/emitter.js';

/**
 * Alertas del sistema (Fase 6, parte 4). Los módulos llaman `alerts.raise()` cuando algo falla;
 * una alerta se activa al llegar a `threshold` veces dentro de `windowMs`, se avisa al panel
 * (Socket.IO) y al webhook de alertas, y se apaga sola tras `CLEAR_AFTER_MS` sin repetirse (o
 * con `resolve()` cuando el módulo sabe que ya se arregló).
 *
 * En memoria: la API es una sola instancia y, si se reinicia, lo que siga fallando vuelve a
 * levantar su alerta.
 */
const CLEAR_AFTER_MS = 30 * 60_000;
/** Si sigue activa, se vuelve a avisar al webhook cada tanto. */
const RENOTIFY_MS = 6 * 3600_000;

export interface RaiseOptions {
  level: AlertLevel;
  title: string;
  detail?: string | null;
  threshold?: number;
  windowMs?: number;
}

interface State {
  alert: SystemAlert | null;
  hits: number[];
  notifiedAt: number;
}

export interface AlertNotifier {
  (text: string, alert: SystemAlert, resolved: boolean): Promise<void>;
}

interface Logger {
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
  info(obj: object, msg: string): void;
}

const states = new Map<AlertCode, State>();
let notifier: AlertNotifier | null = null;
let log: Logger | null = null;
let now = () => Date.now();

export function configureAlerts(opts: {
  notifier?: AlertNotifier | null;
  log?: Logger | null;
  clock?: () => number;
}) {
  if (opts.notifier !== undefined) notifier = opts.notifier;
  if (opts.log !== undefined) log = opts.log;
  if (opts.clock) now = opts.clock;
}

function isLive(s: State | undefined): s is State & { alert: SystemAlert } {
  return !!s?.alert && now() - Date.parse(s.alert.lastAt) < CLEAR_AFTER_MS;
}

function notify(alert: SystemAlert, resolved: boolean) {
  realtime.toOperators(SYSTEM_ALERTS_EVENT, {});
  if (!notifier) return;
  const icon = resolved ? '✅' : alert.level === 'critical' ? '🚨' : '⚠️';
  const text =
    `${icon} RadioTaxi: ${resolved ? 'resuelto — ' : ''}${alert.title}` +
    (!resolved && alert.detail ? `\n${alert.detail}` : '');
  notifier(text, alert, resolved).catch((err) =>
    log?.error({ err }, 'no se pudo mandar la alerta al webhook'),
  );
}

export const alerts = {
  raise(code: AlertCode, opts: RaiseOptions) {
    const t = now();
    const windowMs = opts.windowMs ?? 10 * 60_000;
    const s = states.get(code) ?? { alert: null, hits: [], notifiedAt: 0 };
    states.set(code, s);
    s.hits = [...s.hits.filter((h) => t - h < windowMs), t];

    if (isLive(s)) {
      s.alert = {
        ...s.alert,
        count: s.alert.count + 1,
        lastAt: new Date(t).toISOString(),
        detail: opts.detail ?? s.alert.detail,
      };
      if (t - s.notifiedAt >= RENOTIFY_MS) {
        s.notifiedAt = t;
        notify(s.alert, false);
      }
      return;
    }
    if (s.hits.length < (opts.threshold ?? 1)) return;

    s.alert = {
      code,
      level: opts.level,
      title: opts.title,
      detail: opts.detail ?? null,
      count: s.hits.length,
      since: new Date(s.hits[0]!).toISOString(),
      lastAt: new Date(t).toISOString(),
    };
    s.notifiedAt = t;
    const write = opts.level === 'critical' ? 'error' : 'warn';
    log?.[write]({ alert: code, detail: opts.detail }, `alerta: ${opts.title}`);
    notify(s.alert, false);
  },

  /** El problema se arregló (ej. Redis reconectó): se apaga y se avisa que se resolvió. */
  resolve(code: AlertCode) {
    const s = states.get(code);
    const live = isLive(s);
    states.delete(code);
    if (live) {
      log?.info({ alert: code }, `alerta resuelta: ${s.alert.title}`);
      notify(s.alert, true);
    }
  },

  active(): SystemAlert[] {
    return [...states.values()]
      .filter(isLive)
      .map((s) => s.alert)
      .sort((a, b) =>
        a.level === b.level ? b.lastAt.localeCompare(a.lastAt) : a.level === 'critical' ? -1 : 1,
      );
  },

  /** Solo pruebas. */
  reset() {
    states.clear();
  },
};

/**
 * Webhook de alertas (ALERT_WEBHOOK_URL). Slack y Google Chat reciben `text`, Discord `content`
 * (Google Chat rechaza campos que no conoce). Cualquier otra URL recibe todo:
 * `{ text, content, alert, resolved }`, para un relay propio (Telegram, correo…).
 */
export function alertPayload(url: string, text: string, alert: SystemAlert, resolved: boolean) {
  const host = new URL(url).hostname;
  if (host === 'chat.googleapis.com' || host === 'hooks.slack.com') return { text };
  if (host === 'discord.com' || host === 'discordapp.com') return { content: text };
  return { text, content: text, alert, resolved };
}

export function webhookNotifier(url: string, http: typeof fetch = fetch): AlertNotifier {
  return async (text, alert, resolved) => {
    const res = await http(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(alertPayload(url, text, alert, resolved)),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`webhook de alertas respondió ${res.status}`);
  };
}
