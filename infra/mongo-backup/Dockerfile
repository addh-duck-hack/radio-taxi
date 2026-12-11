# Respaldo diario de MongoDB (Fase 6, parte 4). Se construye desde docker-compose.yml de la raíz.
# mongo:8.0 trae mongodump/mongorestore y mongosh (para registrar cada respaldo en la base).
# Sus herramientas funcionan con servidores MongoDB 4.2 o más nuevos.
FROM mongo:8.0

RUN apt-get update \
  && apt-get install -y --no-install-recommends rclone tzdata ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /backups \
  && chown mongodb:mongodb /backups

# COPY + chmod (y no COPY --chmod): --chmod solo existe con BuildKit, y el servidor usa el
# builder clásico de Docker
COPY backup.sh /usr/local/bin/backup.sh
RUN chmod 755 /usr/local/bin/backup.sh

USER mongodb
VOLUME /backups
ENTRYPOINT ["/usr/local/bin/backup.sh"]
CMD ["loop"]
