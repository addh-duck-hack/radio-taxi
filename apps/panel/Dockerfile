# Se construye desde la raíz del repo: docker compose usa context: .
FROM node:22-alpine AS build

WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/panel/package.json apps/panel/
COPY apps/driver/package.json apps/driver/
# Solo panel + raíz (typescript); evita instalar las dependencias de pruebas de la API
RUN npm ci --workspace=@radiotaxi/panel --include-workspace-root

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/panel apps/panel
RUN npm run build --workspace=@radiotaxi/panel

# nginx sin privilegios: corre como usuario no root y escucha en 8080
FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY apps/panel/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/panel/dist /usr/share/nginx/html
EXPOSE 8080
