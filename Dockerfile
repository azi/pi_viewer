# syntax=docker/dockerfile:1
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY tsconfig.json tsconfig.server.json vite.config.ts ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3456 \
    SESSIONS_DIR=/data/sessions \
    STUDY_DIR=/data/study \
    DATA_DIR=/data/viewer \
    ALLOWED_HOSTS=localhost,127.0.0.1,[::1]
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# Viewer-owned data (indexes, preferences in later phases). Sources stay read-only.
RUN mkdir -p /data/viewer && chown node:node /data/viewer
USER node
EXPOSE 3456
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- --header "Host: localhost" http://127.0.0.1:3456/api/health || exit 1
CMD ["node", "dist/server/server/index.js"]
