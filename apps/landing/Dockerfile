# Se construye desde la raíz del repo: docker compose usa context: .
# Página estática: no necesita paso de build, solo nginx sin privilegios en 8080.
FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY apps/landing/nginx.conf /etc/nginx/conf.d/default.conf
COPY apps/landing/index.html /usr/share/nginx/html/index.html
COPY apps/landing/logo.jpeg /usr/share/nginx/html/logo.jpeg
# Páginas legales para Meta: /privacidad y /eliminacion-de-datos (copias de apps/panel/public)
COPY apps/landing/legal /usr/share/nginx/html/legal
COPY apps/landing/privacidad /usr/share/nginx/html/privacidad
COPY apps/landing/eliminacion-de-datos /usr/share/nginx/html/eliminacion-de-datos
EXPOSE 8080
