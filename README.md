# RadioTaxi

Pedidos de taxi por WhatsApp con asignación a la unidad más cercana. La documentación de arquitectura y el roadmap viven en el vault de Obsidian `~/Documents/Obsidian/RadioTaxi`.

## Estructura

```
apps/api        API (Fastify + Mongoose)
apps/panel      Panel de operadora (React + Vite)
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

## Comandos

| Comando                           | Qué hace                                                  |
| --------------------------------- | --------------------------------------------------------- |
| `npm run dev`                     | API y panel en modo desarrollo                            |
| `npm run seed`                    | Carga datos de prueba (se puede correr varias veces)      |
| `npm test`                        | Pruebas (usa una MongoDB en memoria, no toca tu servidor) |
| `npm run typecheck`               | Revisión de tipos de todos los paquetes                   |
| `npm run lint` / `npm run format` | ESLint y Prettier                                         |

## API (`/api/v1`)

| Ruta                                                          | Rol                      |
| ------------------------------------------------------------- | ------------------------ |
| `POST /auth/login`, `POST /auth/driver-login`, `GET /auth/me` | público / con token      |
| `GET/POST /users`                                             | admin                    |
| `GET /drivers`, `GET /drivers/:id`                            | admin, operadora         |
| `POST /drivers`, `PATCH /drivers/:id`                         | admin                    |
| `GET /vehicles` · `POST`, `PATCH /vehicles/:id`               | admin, operadora · admin |
| `GET/POST /shifts`, `POST /shifts/:id/end`                    | admin, operadora         |

## Licencia

Software propietario de Duck-Hack. Todos los derechos reservados. Ver [LICENSE](LICENSE).
