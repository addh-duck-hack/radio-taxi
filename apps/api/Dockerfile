# Se construye desde la raíz del repo: docker compose usa context: .
FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production

# Primero solo los manifiestos, para aprovechar la caché de capas
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/panel/package.json apps/panel/
COPY apps/driver/package.json apps/driver/
RUN npm ci --omit=dev --workspace=@radiotaxi/api && npm cache clean --force

COPY packages/shared packages/shared
COPY apps/api apps/api

USER node
WORKDIR /app/apps/api
EXPOSE 3000

# node directo (sin npm) para recibir SIGTERM y apagar limpio
CMD ["node", "--import", "tsx", "src/server.ts"]
