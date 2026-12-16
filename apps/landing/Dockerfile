# Se construye desde la raíz del repo: docker compose usa context: .
# Página estática: no necesita paso de build, solo nginx sin privilegios en 8080.
FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY apps/landing/nginx.conf /etc/nginx/conf.d/default.conf
COPY apps/landing/index.html /usr/share/nginx/html/index.html
COPY apps/landing/logo.jpeg /usr/share/nginx/html/logo.jpeg
EXPOSE 8080
