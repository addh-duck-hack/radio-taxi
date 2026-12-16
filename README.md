# RadioTaxi

Pedidos de taxi por WhatsApp con asignación a la unidad más cercana. La documentación de arquitectura y el roadmap viven en el vault de Obsidian `~/Documents/Obsidian/RadioTaxi`.

## Estructura

```
apps/api        API (Fastify + Mongoose)
apps/panel      Panel de operadora (React + Vite)
apps/driver     App del conductor: PWA instalable (React + Vite + vite-plugin-pwa)
apps/landing    Página estática "en construcción" para el dominio raíz del cliente
packages/shared Estados del viaje, roles y validaciones (Zod) compartidos
```

## Requisitos

- Node.js 22 o superior
- Un servidor MongoDB 6+ (usa una base exclusiva para desarrollo, por ejemplo `radiotaxi_dev`)

## Primeros pasos

```bash
npm install
cp .env.example .env      # llena MONGODB_URI, JWT_SECRET y SEED_ADMIN_PASSWORD
npm run seed:demo         # admin, operadora, 3 conductores (PIN 1234) y 3 unidades
npm run dev               # API en :3000 y panel en http://localhost:5173
```

El panel usa un proxy de Vite hacia la API, así que en desarrollo no hace falta configurar CORS.

## Servidor con Docker

```bash
cp .env.example .env                    # llena MONGODB_URI, JWT_SECRET y SEED_ADMIN_PASSWORD
docker compose up -d --build
docker compose exec radiotaxi.api npm run seed       # solo el admin (producción)
docker compose exec radiotaxi.api npm run seed:demo  # o con datos de prueba (servidor de pruebas)
```

Los contenedores no publican puertos: se sirven por Nginx Proxy Manager a través de la red externa `npm` (debe existir en el servidor).

| Dominio (provisional)            | Contenedor         | Puerto | Qué es                                                      |
| -------------------------------- | ------------------ | ------ | ----------------------------------------------------------- |
| `taxi-panel.duck-hack.cloud`     | `radiotaxi.panel`  | 8080   | nginx con el panel; redirige `/api` a la API (mismo origen) |
| `taxi-api.duck-hack.cloud`       | `radiotaxi.api`    | 3000   | API directa (Node 22), para el webhook de WhatsApp          |
| `taxi-conductor.duck-hack.cloud` | `radiotaxi.driver` | 8080   | nginx con la app del conductor; redirige `/api` a la API    |
| (dominio raíz del cliente)       | `radiotaxi.landing`| 8080   | página estática "en construcción" con `/privacidad` y `/eliminacion-de-datos`, sin `/api` ni Websockets |

En panel, API y conductor activar **Websockets Support** (Socket.IO va en `/api/socket.io`) y SSL: la app del conductor necesita HTTPS para el GPS y para instalarse. En landing solo activar SSL.

En `.env` del servidor: `PANEL_ORIGIN=https://taxi-panel.duck-hack.cloud` y `PUBLIC_API_URL=https://taxi-api.duck-hack.cloud`.

- MongoDB es externo: la API se conecta solo con `MONGODB_URI`.
- Redis va en su propio compose (`infra/redis/`), compartido en la red `npm` con el alias interno `redis.duck-hack.cloud`. No publica puertos ni pasa por Nginx Proxy Manager:

  ```bash
  cd infra/redis
  cp .env.example .env               # REDIS_PASSWORD (openssl rand -hex 32)
  docker compose up -d
  ```

  En el `.env` de RadioTaxi: `REDIS_URL=redis://default:<REDIS_PASSWORD>@redis.duck-hack.cloud:6379/0`.

- Logs: `docker compose logs -f radiotaxi.api` (JSON, una línea por evento; rotan a 5 × 10 MB por servicio). `LOG_LEVEL=debug` en `.env` para investigar. Cada respuesta trae `X-Request-Id` para encontrar su línea en el log.
- Alertas: el admin las ve en el panel → **Estado**. Con `ALERT_WEBHOOK_URL` (webhook entrante de Slack, Discord o Google Chat) también llegan a ese chat.
- Límite de peticiones: 600 por minuto por IP en `/api/v1`, y 5 intentos fallidos de login por cuenta (20 por IP) cada 15 min; responde 429 con `Retry-After`.
- Respaldos de MongoDB: ver [Respaldos](#respaldos).
- Simulador de flota (conductores falsos que mandan GPS y contestan ofertas):
  `docker compose exec radiotaxi.api npm run simulate -- --drivers 5`. Ctrl+C los pone "No disponible"; `-- --remove` los da de baja. Opciones en `apps/api/scripts/simulate-drivers.ts`.

## Respaldos

El contenedor `radiotaxi.backup` (`infra/mongo-backup/`) hace un `mongodump` comprimido al arrancar (si hoy no hay) y luego diario a `BACKUP_HOUR` (hora de la central). Los guarda `BACKUP_KEEP_DAYS` días en el volumen `radiotaxi_backups` y, si hay `BACKUP_REMOTE`, los copia fuera del servidor con rclone (ejemplos de B2 y S3 en `.env.example`). Cada resultado se registra en la colección `backups`: el panel lo muestra en **Estado** y la API alerta si el último falló o tiene más de 26 h.

```bash
docker compose run --rm radiotaxi.backup now        # respaldo inmediato
docker compose run --rm radiotaxi.backup list       # los que hay en el servidor
docker compose logs radiotaxi.backup                # qué pasó en cada uno
```

Restaurar:

```bash
# Primero en una base aparte para revisarla, sin tocar la de uso:
docker compose run --rm radiotaxi.backup restore radiotaxi_2026-12-11_0330.archive.gz radiotaxi_revision

# Reemplazar la base de uso (borra cada colección antes de restaurarla). Detén la API antes:
docker compose stop radiotaxi.api
docker compose run --rm radiotaxi.backup restore radiotaxi_2026-12-11_0330.archive.gz
docker compose start radiotaxi.api
```

Copiar solo la configuración (tarifas, despacho, zona, formas de pago, horario y textos del bot) de un respaldo de otra base, por ejemplo del servidor de pruebas a producción. No toca viajes, clientes, conductores ni usuarios:

```bash
docker compose run --rm radiotaxi.backup import-config radiotaxi_2026-12-11_0330.archive.gz radiotaxi_dev
```

La base es la de `MONGODB_URI`; si la URI no trae `authSource`, se autentica contra esa misma base. Un archivo copiado fuera se baja primero con `docker compose run --rm --entrypoint rclone radiotaxi.backup copy <remoto>:<bucket>/<archivo> /backups`.

## Producción

Guía completa (qué pide el cliente, Meta, Google y la prueba de punta a punta) en el vault: **Puesta en Producción**. En corto:

1. Servidor con Docker, Nginx Proxy Manager y la red `npm`; Redis con `infra/redis`.
2. Cuatro dominios del cliente en NPM: `panel.`, `conductor.` y `api.` con SSL y Websockets (`panel.` → `radiotaxi.panel:8080`, `conductor.` → `radiotaxi.driver:8080`, `api.` → `radiotaxi.api:3000`); el dominio raíz con solo SSL → `radiotaxi.landing:8080` (página "en construcción").
3. `.env` con una base **nueva**, un `JWT_SECRET` nuevo, `PANEL_ORIGIN` y `PUBLIC_API_URL` con esos dominios, credenciales de Meta del número real y la key de Google restringida a la IP del servidor nuevo.
4. `docker compose up -d --build` y `docker compose exec radiotaxi.api npm run seed`. Sin `seed:demo`.
5. Opcional: traer la configuración del servidor de pruebas (tarifas, despacho, zona, formas de pago, horario y textos del bot). Hay que copiar el respaldo de pruebas al volumen de producción y correr `docker compose run --rm radiotaxi.backup import-config <archivo> <base_de_pruebas>`.
6. `docker compose exec radiotaxi.api npm run preflight` hasta que no haya errores. Luego, la prueba de punta a punta.

## Comandos

| Comando                           | Qué hace                                                                                                             |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                     | API y panel en modo desarrollo                                                                                       |
| `npm run seed`                    | Crea el admin de `SEED_ADMIN_*` y la configuración de fábrica (se puede correr varias veces)                         |
| `npm run seed:demo`               | Lo anterior más una operadora, 3 conductores (PIN 1234) y 3 unidades de prueba                                       |
| `npm run preflight`               | Verifica que todo esté listo para producción (en el servidor: `docker compose exec radiotaxi.api npm run preflight`) |
| `npm test`                        | Pruebas (usa una MongoDB en memoria, no toca tu servidor)                                                            |
| `npm run typecheck`               | Revisión de tipos de todos los paquetes                                                                              |
| `npm run lint` / `npm run format` | ESLint y Prettier                                                                                                    |

## API (`/api/v1`)

Entre paréntesis, el módulo que necesita la operadora: el admin le elige los suyos en **Usuarios → Permisos** (las nuevas tienen todos menos Reportes). Sin el módulo la API responde 403 y el panel no lo muestra. El admin siempre tiene todo.

| Ruta                                                             | Rol                                                                               |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `POST /auth/login`, `POST /auth/driver-login`, `GET /auth/me`    | público / con token                                                               |
| `GET/POST /users`, `PATCH /users/:id`, `PUT /users/:id/password` | admin                                                                             |
| `GET /drivers` · `GET /drivers/:id`                              | admin, operadora (Viajes, Historial, Turnos o Conductores · Viajes o Conductores) |
| `POST /drivers`, `PATCH /drivers/:id`                            | admin                                                                             |
| `GET /vehicles` · `POST`, `PATCH /vehicles/:id`                  | admin, operadora (Turnos o Unidades) · admin                                      |
| `GET/POST /shifts`, `POST /shifts/:id/end`                       | admin, operadora (Turnos)                                                         |
| `GET /bot-messages` · `PUT`, `DELETE /bot-messages/:key`         | admin                                                                             |
| `GET /payment-methods` · `PUT /payment-methods`                  | admin, operadora · admin                                                          |
| `GET /rides`, `POST /rides/:id/offer`, `POST /rides/:id/cancel`  | admin, operadora (Viajes)                                                         |
| `POST /rides/:id/dispatch` (búsqueda automática)                 | admin, operadora (Viajes)                                                         |
| `GET /rides/:id/candidates`, `POST /rides/:id/reassign`          | admin, operadora (Viajes)                                                         |
| `PATCH /rides/:id/place` (corregir recogida o destino)           | admin, operadora (Viajes)                                                         |
| `POST /rides/phone`, `GET /rides/caller`, `POST /rides/geocode`  | admin, operadora (Pedidos por teléfono)                                           |
| `GET /rides/history` · `/history.csv` · `/rides/:id/timeline`    | admin, operadora (Historial)                                                      |
| `GET /reports/rides` · `/reports/drivers.csv`                    | admin, operadora (Reportes)                                                       |
| `PUT /auth/password` (su propia contraseña)                      | admin, operadora                                                                  |
| `GET /chats`, `GET /chats/:customerId`                           | admin, operadora (Chats)                                                          |
| `POST /chats/:customerId/messages` · `/take` · `/release`        | admin, operadora (Chats)                                                          |
| `GET /settings` · `PUT /settings` (tarifas, despacho, zona)      | admin                                                                             |
| `GET /settings/dispatch` · `PUT /settings/dispatch`              | admin, operadora · admin                                                          |
| `GET /settings/operator-hours` · `PUT` (horario de operadoras)   | admin, operadora · admin                                                          |
| `GET /system/status` · `GET /system/alerts`                      | admin                                                                             |
| `GET /driver/me`, `POST /driver/me/availability`                 | conductor                                                                         |
| `POST /driver/me/offers/:rideId` (aceptar/rechazar)              | conductor                                                                         |
| `POST /driver/me/rides/:rideId/status` · `/release`              | conductor                                                                         |

### Tiempo real (Socket.IO en `/api/socket.io`)

Se autentica con el mismo JWT (`auth: { token }`). El conductor manda `location` (con ack) y recibe `offer:new`, `offer:cancelled` y `ride:updated`; el panel (room `operators`) recibe `ride:updated`, `driver:location` y `driver:status`.

### Webhook de WhatsApp (fuera de `/api/v1`)

`GET/POST /webhooks/whatsapp` en `https://taxi-api.duck-hack.cloud`. Solo se activa si el `.env` tiene `REDIS_URL` y las cuatro `WA_*`; si falta algo, la API arranca igual y lo avisa en el log. Sin `GOOGLE_MAPS_API_KEY` el bot funciona pero no calcula tarifas ni busca direcciones escritas.

En Meta (WhatsApp → Configuración → Webhook): URL de devolución `https://taxi-api.duck-hack.cloud/webhooks/whatsapp`, token de verificación = `WA_VERIFY_TOKEN`, y suscribirse al campo **messages**.

## Licencia

Software propietario de Duck-Hack. Todos los derechos reservados. Ver [LICENSE](LICENSE).
