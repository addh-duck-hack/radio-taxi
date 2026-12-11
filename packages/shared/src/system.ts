/**
 * Estado del sistema y alertas (Fase 6, parte 4): lo que el admin ve en Estado y lo que se manda
 * al webhook de alertas (ALERT_WEBHOOK_URL).
 */
export type AlertLevel = 'critical' | 'warning';

export type AlertCode =
  /** Llegan webhooks con firma inválida: WA_APP_SECRET mal puesto o alguien probando. */
  | 'wa.signature'
  /** Meta rechazó el token o los permisos: el bot no puede contestar. */
  | 'wa.auth'
  /** No se pudo enviar a WhatsApp (red, límites de Meta, número). */
  | 'wa.send'
  /** WhatsApp reporta mensajes no entregados. */
  | 'wa.delivery'
  /** Un mensaje entrante falló tras todos los reintentos. */
  | 'wa.inbound'
  | 'redis'
  | 'mongo'
  /** Sin respaldo correcto en más de 26 h (o nunca). */
  | 'backup.stale'
  /** El último intento de respaldo falló. */
  | 'backup.failed';

export interface SystemAlert {
  code: AlertCode;
  level: AlertLevel;
  title: string;
  detail: string | null;
  /** Veces que pasó desde que se activó. */
  count: number;
  since: string;
  lastAt: string;
}

export interface BackupInfo {
  at: string;
  ok: boolean;
  file: string | null;
  sizeBytes: number | null;
  /** Se copió fuera del servidor (rclone). */
  offsite: boolean;
  error: string | null;
}

export interface SystemStatus {
  alerts: SystemAlert[];
  checks: {
    mongo: boolean;
    /** null = no configurado (sin bot de WhatsApp). */
    redis: boolean | null;
    whatsapp: boolean;
    google: boolean;
    alertWebhook: boolean;
  };
  lastBackup: BackupInfo | null;
  lastOkBackup: BackupInfo | null;
  startedAt: string;
}

/** Evento de Socket.IO al room `operators` cuando cambian las alertas activas. */
export const SYSTEM_ALERTS_EVENT = 'system:alerts';
