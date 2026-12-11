# RadioTaxi

Pedidos de taxi por WhatsApp con asignación a la unidad más cercana. La documentación de arquitectura y el roadmap viven en el vault de Obsidian `~/Documents/Obsidian/RadioTaxi`.

## Estructura

```
apps/api        API (Fastify + Mongoose)
apps/panel      Panel de operadora (React + Vite)
apps/driver     App del conductor: PWA instalable (React + Vite + vite-plugin-pwa)
packages/shared Estados del viaje, roles y validaciones (Zod) compartidos
```

## Requisitos

- Node.js 22 o superior
- Un servidor MongoDB 6+ (usa una base exclusiva para desarrollo, por ejemplo `radiotaxi_dev`)

## Primeros pasos

```bash
npm install
cp .env.example .env      # llena MONGODB_URI, JWT_SECRET y SEED_ADMIN_PASSWORD
npm run seed              # admin, operadora, 3 conductores (PIN 1234) y 3 unidades
npm run dev               # API en :3000 y panel en http://localhost:5173
```

El panel usa un proxy de Vite hacia la API, así que en desarrollo no hace falta configurar CORS.

## Servidor con Docker

```bash
cp .env.example .env                    # llena MONGODB_URI, JWT_SECRET y SEED_ADMIN_PASSWORD
docker compose up -d --build
docker compose exec radiotaxi.api npm run seed    # solo la primera vez
```

Los contenedores no publican puertos: se sirven por Nginx Proxy Manager a través de la red externa `npm` (debe existir en el servidor).

| Dominio (provisional)            | Contenedor         | Puerto | Qué es                                                      |
| -------------------------------- | ------------------ | ------ | ----------------------------------------------------------- |
| `taxi-panel.duck-hack.cloud`     | `radiotaxi.panel`  | 8080   | nginx con el panel; redirige `/api` a la API (mismo origen) |
| `taxi-api.duck-hack.cloud`       | `radiotaxi.api`    | 3000   | API directa (Node 22), para el webhook de WhatsApp          |
| `taxi-conductor.duck-hack.cloud` | `radiotaxi.driver` | 8080   | nginx con la app del conductor; redirige `/api` a la API    |

En los tres proxy hosts activar **Websockets Support** (Socket.IO va en `/api/socket.io`) y SSL: la app del conductor necesita HTTPS para el GPS y para instalarse.

En `.env` del servidor: `PANEL_ORIGIN=https://taxi-panel.duck-hack.cloud` y `PUBLIC_API_URL=https://taxi-api.duck-hack.cloud`.

- MongoDB es externo: la API se conecta solo con `MONGODB_URI`.
- Redis va en su propio compose (`infra/redis/`), compartido en la red `npm` con el alias interno `redis.duck-hack.cloud`. No publica puertos ni pasa por Nginx Proxy Manager:

  ```bash
  cd infra/redis
  cp .env.example .env               # REDIS_PASSWORD (openssl rand -hex 32)
  docker compose up -d
  ```

  En el `.env` de RadioTaxi: `REDIS_URL=redis://default:<REDIS_PASSWORD>@redis.duck-hack.cloud:6379/0`.

- Logs: `docker compose logs -f radiotaxi.api`.
- Simulador de flota (conductores falsos que mandan GPS y contestan ofertas):
  `docker compose exec radiotaxi.api npm run simulate -- --drivers 5`. Ctrl+C los pone "No disponible"; `-- --remove` los da de baja. Opciones en `apps/api/scripts/simulate-drivers.ts`.

## Comandos

| Comando                           | Qué hace                                                  |
| --------------------------------- | --------------------------------------------------------- |
| `npm run dev`                     | API y panel en modo desarrollo                            |
| `npm run seed`                    | Carga datos de prueba (se puede correr varias veces)      |
| `npm test`                        | Pruebas (usa una MongoDB en memoria, no toca tu servidor) |
| `npm run typecheck`               | Revisión de tipos de todos los paquetes                   |
| `npm run lint` / `npm run format` | ESLint y Prettier                                         |

## API (`/api/v1`)

| Ruta                                                             | Rol                      |
| ---------------------------------------------------------------- | ------------------------ |
| `POST /auth/login`, `POST /auth/driver-login`, `GET /auth/me`    | público / con token      |
| `GET/POST /users`, `PATCH /users/:id`, `PUT /users/:id/password` | admin                    |
| `GET /drivers`, `GET /drivers/:id`                               | admin, operadora         |
| `POST /drivers`, `PATCH /drivers/:id`                            | admin                    |
| `GET /vehicles` · `POST`, `PATCH /vehicles/:id`                  | admin, operadora · admin |
| `GET/POST /shifts`, `POST /shifts/:id/end`                       | admin, operadora         |
| `GET /bot-messages` · `PUT`, `DELETE /bot-messages/:key`         | admin                    |
| `GET /payment-methods` · `PUT /payment-methods`                  | admin, operadora · admin |
| `GET /rides`, `POST /rides/:id/offer`, `POST /rides/:id/cancel`  | admin, operadora         |
| `POST /rides/:id/dispatch` (búsqueda automática)                 | admin, operadora         |
| `GET /rides/:id/candidates`, `POST /rides/:id/reassign`          | admin, operadora         |
| `PATCH /rides/:id/place` (corregir recogida o destino)           | admin, operadora         |
| `POST /rides/phone`, `GET /rides/caller`, `POST /rides/geocode`  | admin, operadora         |
| `GET /rides/history` · `/history.csv` · `/rides/:id/timeline`    | admin, operadora         |
| `GET /reports/rides` · `/reports/drivers.csv`                    | admin                    |
| `PUT /auth/password` (su propia contraseña)                      | admin, operadora         |
| `GET /chats`, `GET /chats/:customerId`                           | admin, operadora         |
| `POST /chats/:customerId/messages` · `/take` · `/release`        | admin, operadora         |
| `GET /settings` · `PUT /settings` (tarifas, despacho, zona)      | admin                    |
| `GET /settings/dispatch` · `PUT /settings/dispatch`              | admin, operadora · admin |
| `GET /settings/operator-hours` · `PUT` (horario de operadoras)   | admin, operadora · admin |
| `GET /driver/me`, `POST /driver/me/availability`                 | conductor                |
| `POST /driver/me/offers/:rideId` (aceptar/rechazar)              | conductor                |
| `POST /driver/me/rides/:rideId/status` · `/release`              | conductor                |

### Tiempo real (Socket.IO en `/api/socket.io`)

Se autentica con el mismo JWT (`auth: { token }`). El conductor manda `location` (con ack) y recibe `offer:new`, `offer:cancelled` y `ride:updated`; el panel (room `operators`) recibe `ride:updated`, `driver:location` y `driver:status`.

### Webhook de WhatsApp (fuera de `/api/v1`)

`GET/POST /webhooks/whatsapp` en `https://taxi-api.duck-hack.cloud`. Solo se activa si el `.env` tiene `REDIS_URL` y las cuatro `WA_*`; si falta algo, la API arranca igual y lo avisa en el log. Sin `GOOGLE_MAPS_API_KEY` el bot funciona pero no calcula tarifas ni busca direcciones escritas.

En Meta (WhatsApp → Configuración → Webhook): URL de devolución `https://taxi-api.duck-hack.cloud/webhooks/whatsapp`, token de verificación = `WA_VERIFY_TOKEN`, y suscribirse al campo **messages**.

## Licencia

Software propietario de Duck-Hack. Todos los derechos reservados. Ver [LICENSE](LICENSE).
