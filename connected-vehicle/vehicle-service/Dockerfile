# vehicle-service. Build context: this folder only.
FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=8080 \
    KAFKAJS_NO_PARTITIONER_WARNING=1
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY migrations ./migrations

USER node
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:${PORT}/healthz || exit 1

CMD ["node", "src/server.js"]
