# Care Console 2.0 (next). Owner: Customer Care team (Care Console 2.0 squad).
# Build context: this folder only (ARCHITECTURE.md section 2).

# ---- Build: type check and Vite build ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json vite.config.ts index.html ./
COPY src ./src
COPY public ./public
RUN npm run build

# ---- Run: a small static server, non-root, port 8080 ----
FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY nginx/default.conf /etc/nginx/conf.d/default.conf
COPY nginx/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /app/dist /usr/share/nginx/html/care/next
# Optional, for the demo with no gateway (CARE_API_DIRECT_URL): the browser calls the Care API directly.
# See nginx/40-care-api-direct.sh.
COPY --chmod=755 nginx/40-care-api-direct.sh /docker-entrypoint.d/40-care-api-direct.sh
# The base image runs as the non-root user "nginx" (uid 101).
USER 101
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
