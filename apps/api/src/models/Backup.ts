import { Schema, model } from 'mongoose';

/**
 * Registro de cada respaldo de MongoDB. Lo escribe el contenedor radiotaxi.backup
 * (infra/mongo-backup/backup.sh, con mongosh) y la API lo lee para el Estado y las alertas.
 */
const BackupSchema = new Schema(
  {
    at: { type: Date, required: true },
    ok: { type: Boolean, required: true },
    file: String,
    sizeBytes: Number,
    offsite: { type: Boolean, default: false },
    error: String,
  },
  { collection: 'backups', versionKey: false },
);
BackupSchema.index({ at: -1 });

export const Backup = model('Backup', BackupSchema);
