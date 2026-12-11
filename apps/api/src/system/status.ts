import mongoose from 'mongoose';
import type { BackupInfo, SystemStatus } from '@radiotaxi/shared';
import { Backup } from '../models/index.js';
import { alerts } from './alerts.js';

/** Sin respaldo correcto en este tiempo se levanta la alerta (uno diario + margen). */
export const BACKUP_MAX_AGE_MS = 26 * 3600_000;

/** Lo que solo sabe server.ts (Redis, credenciales); en las pruebas queda todo en "no". */
export interface StatusProbes {
  redis: () => boolean | null;
  whatsapp: boolean;
  google: boolean;
  alertWebhook: boolean;
}

let probes: StatusProbes = {
  redis: () => null,
  whatsapp: false,
  google: false,
  alertWebhook: false,
};
const startedAt = new Date().toISOString();

export function configureStatus(p: Partial<StatusProbes>) {
  probes = { ...probes, ...p };
}

type BackupDoc = {
  at: Date;
  ok: boolean;
  file?: string | null;
  sizeBytes?: number | null;
  offsite?: boolean | null;
  error?: string | null;
};
const backupView = (b: BackupDoc | null): BackupInfo | null =>
  b && {
    at: b.at.toISOString(),
    ok: b.ok,
    file: b.file ?? null,
    sizeBytes: b.sizeBytes ?? null,
    offsite: Boolean(b.offsite),
    error: b.error ?? null,
  };

async function latestBackups() {
  const [last, lastOk] = await Promise.all([
    Backup.findOne().sort({ at: -1 }).lean<BackupDoc>(),
    Backup.findOne({ ok: true }).sort({ at: -1 }).lean<BackupDoc>(),
  ]);
  return { last, lastOk };
}

/** Revisa los respaldos y levanta o apaga sus alertas. Lo llama server.ts cada 30 min. */
export async function checkBackups(now = Date.now()) {
  const { last, lastOk } = await latestBackups();
  if (last && !last.ok) {
    alerts.raise('backup.failed', {
      level: 'critical',
      title: 'Falló el último respaldo de la base de datos',
      detail: last.error ?? 'Revise: docker compose logs radiotaxi.backup',
    });
  } else if (last?.error) {
    // El respaldo local salió bien pero no se pudo copiar fuera del servidor
    alerts.raise('backup.failed', {
      level: 'warning',
      title: 'El respaldo no se pudo copiar fuera del servidor',
      detail: last.error,
    });
  } else {
    alerts.resolve('backup.failed');
  }
  if (!lastOk || now - lastOk.at.getTime() > BACKUP_MAX_AGE_MS) {
    alerts.raise('backup.stale', {
      level: 'warning',
      title: lastOk
        ? 'La base de datos lleva más de un día sin respaldo'
        : 'No hay ningún respaldo de la base de datos',
      detail: 'Revise que el contenedor radiotaxi.backup esté corriendo.',
    });
  } else {
    alerts.resolve('backup.stale');
  }
}

export async function systemStatus(): Promise<SystemStatus> {
  const mongo = mongoose.connection.readyState === mongoose.ConnectionStates.connected;
  const { last, lastOk } = mongo ? await latestBackups() : { last: null, lastOk: null };
  return {
    alerts: alerts.active(),
    checks: {
      mongo,
      redis: probes.redis(),
      whatsapp: probes.whatsapp,
      google: probes.google,
      alertWebhook: probes.alertWebhook,
    },
    lastBackup: backupView(last),
    lastOkBackup: backupView(lastOk),
    startedAt,
  };
}
