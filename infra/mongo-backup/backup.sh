#!/usr/bin/env bash
# Respaldo de MongoDB (Fase 6, parte 4).
#
#   backup.sh loop   -> (por defecto) uno al arrancar si hoy no hay, y luego diario a BACKUP_HOUR
#   backup.sh now    -> uno en este momento (docker compose run --rm radiotaxi.backup now)
#   backup.sh list   -> los respaldos guardados en el servidor
#   backup.sh restore <archivo> [base_destino]
#                    -> restaura en base_destino (para revisar) o, sin ella, REEMPLAZA la base de
#                       MONGODB_URI (borra cada colección antes de restaurarla)
#   backup.sh import-config <archivo> <base_origen>
#                    -> copia SOLO la configuración (tarifas, despacho, zona, formas de pago,
#                       horario y textos del bot) de un respaldo de otra base, ej. del servidor
#                       de pruebas a producción. No toca viajes, clientes, conductores ni usuarios
#
# Cada respaldo es un solo archivo comprimido (mongodump --archive --gzip) en /backups, se
# borran los de más de BACKUP_KEEP_DAYS días y, si hay BACKUP_REMOTE, se copia fuera del
# servidor con rclone. El resultado se registra en la colección `backups` para que el panel
# (Estado) lo muestre y la API alerte si falla o se atrasa.
set -uo pipefail

: "${MONGODB_URI:?Falta MONGODB_URI}"
BACKUP_DIR=${BACKUP_DIR:-/backups}
BACKUP_HOUR=${BACKUP_HOUR:-03:30}
BACKUP_KEEP_DAYS=${BACKUP_KEEP_DAYS:-14}
BACKUP_REMOTE=${BACKUP_REMOTE:-}
BACKUP_REMOTE_KEEP_DAYS=${BACKUP_REMOTE_KEEP_DAYS:-60}

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }

# Registra el resultado en la base. Los valores van por variables de entorno, no pegados al
# JavaScript, para que un mensaje de error con comillas no rompa nada.
record() {
  B_OK="$1" B_FILE="$2" B_SIZE="$3" B_OFFSITE="$4" B_ERROR="$5" \
    mongosh "$MONGODB_URI" --quiet --eval '
      const e = process.env;
      db.backups.insertOne({
        at: new Date(),
        ok: e.B_OK === "true",
        file: e.B_FILE || null,
        sizeBytes: e.B_SIZE ? Number(e.B_SIZE) : null,
        offsite: e.B_OFFSITE === "true",
        error: e.B_ERROR || null,
      });' >/dev/null ||
    log "AVISO: no se pudo registrar el respaldo en la base"
}

run_backup() {
  local stamp file tmp err size offsite=false remote_err=""
  stamp=$(date +%Y-%m-%d_%H%M)
  file="radiotaxi_${stamp}.archive.gz"
  tmp="${BACKUP_DIR}/.${file}.partial"

  log "Respaldando en ${file}…"
  if ! err=$(mongodump --uri="$MONGODB_URI" --archive="$tmp" --gzip --quiet 2>&1); then
    rm -f "$tmp"
    log "ERROR mongodump: ${err}"
    record false "" "" false "mongodump: $(echo "$err" | tail -c 300)"
    return 1
  fi
  mv "$tmp" "${BACKUP_DIR}/${file}"
  size=$(stat -c %s "${BACKUP_DIR}/${file}")
  log "Listo: ${file} (${size} bytes)"

  # Rotación local
  find "$BACKUP_DIR" -maxdepth 1 -name 'radiotaxi_*.archive.gz' -mtime +"$((BACKUP_KEEP_DAYS - 1))" \
    -print -delete | sed 's/^/Borrado (antiguo): /'

  if [ -n "$BACKUP_REMOTE" ]; then
    if err=$(rclone copy "${BACKUP_DIR}/${file}" "$BACKUP_REMOTE" 2>&1); then
      offsite=true
      log "Copiado a ${BACKUP_REMOTE}"
      rclone delete "$BACKUP_REMOTE" --min-age "${BACKUP_REMOTE_KEEP_DAYS}d" \
        --include 'radiotaxi_*.archive.gz' 2>&1 | sed 's/^/rclone: /'
    else
      log "ERROR rclone: ${err}"
      remote_err="copia fuera del servidor: $(echo "$err" | tail -c 300)"
    fi
  fi
  record true "$file" "$size" "$offsite" "$remote_err"
}

# Deja en $DB la base de MONGODB_URI y en $BASE la URI sin esa base en la ruta (mongorestore no
# la quiere junto con --archive). Si no había authSource, se autentica contra esa misma base.
# Se llama sin $(…) para que las variables lleguen a quien la usa.
uri_without_db() {
  DB=$(mongosh "$MONGODB_URI" --quiet --eval 'db.getName()') || return 1
  BASE=$(echo "$MONGODB_URI" | sed -E 's#^(mongodb(\+srv)?://[^/?]+)/[^?]*#\1/#')
  case "$BASE" in
    *authSource=*) ;;
    *\?*) BASE="${BASE}&authSource=${DB}" ;;
    *) BASE="${BASE}?authSource=${DB}" ;;
  esac
}

import_config() {
  local file="${1:-}" from="${2:-}"
  if [ -z "$file" ] || [ -z "$from" ] || [ ! -f "${BACKUP_DIR}/${file}" ]; then
    echo "Uso: backup.sh import-config <archivo> <base_origen>  (ej. radiotaxi_dev)" >&2
    return 2
  fi
  uri_without_db || return 1
  log "Copiando la configuración de ${from} (${file}) a ${DB}…"
  mongorestore --uri="$BASE" --gzip --drop --archive="${BACKUP_DIR}/${file}" \
    --nsInclude="${from}.settings" --nsInclude="${from}.bottexts" \
    --nsFrom="${from}.*" --nsTo="${DB}.*"
}

restore() {
  local file="${1:-}" target="${2:-}"
  if [ -z "$file" ] || [ ! -f "${BACKUP_DIR}/${file}" ]; then
    echo "Uso: backup.sh restore <archivo> [base_destino]. Archivos:" >&2
    ls -1 "$BACKUP_DIR" | grep 'archive.gz$' >&2
    return 2
  fi
  uri_without_db || return 1
  if [ -n "$target" ]; then
    log "Restaurando ${file} en la base ${target} (la de uso, ${DB}, no se toca)…"
    mongorestore --uri="$BASE" --gzip --archive="${BACKUP_DIR}/${file}" \
      --nsInclude="${DB}.*" --nsFrom="${DB}.*" --nsTo="${target}.*"
  else
    log "REEMPLAZANDO la base ${DB} con ${file}…"
    mongorestore --uri="$BASE" --gzip --drop --archive="${BACKUP_DIR}/${file}" \
      --nsInclude="${DB}.*"
  fi
}

case "${1:-loop}" in
  list)
    ls -lh "$BACKUP_DIR" | grep 'archive.gz$'
    ;;
  restore)
    restore "${2:-}" "${3:-}"
    exit $?
    ;;
  import-config)
    import_config "${2:-}" "${3:-}"
    exit $?
    ;;
  now)
    run_backup
    exit $?
    ;;
  loop)
    log "Respaldo diario a las ${BACKUP_HOUR} (${TZ:-UTC}); se guardan ${BACKUP_KEEP_DAYS} días" \
      "${BACKUP_REMOTE:+y se copian a ${BACKUP_REMOTE}}"
    # Si hoy todavía no hay respaldo (servidor nuevo o contenedor caído), uno de una vez
    if ! ls "${BACKUP_DIR}/radiotaxi_$(date +%Y-%m-%d)_"*.archive.gz >/dev/null 2>&1; then
      run_backup
    fi
    while true; do
      now=$(date +%s)
      next=$(date -d "today ${BACKUP_HOUR}" +%s)
      [ "$next" -le "$now" ] && next=$(date -d "tomorrow ${BACKUP_HOUR}" +%s)
      log "Siguiente respaldo: $(date -d "@${next}" '+%Y-%m-%d %H:%M')"
      sleep $((next - now))
      run_backup
    done
    ;;
  *)
    echo "Uso: backup.sh [loop|now|list|restore <archivo> [base_destino]|import-config <archivo> <base_origen>]" >&2
    exit 2
    ;;
esac
