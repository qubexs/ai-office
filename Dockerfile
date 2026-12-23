FROM node:22-trixie-slim AS build
WORKDIR /app
COPY package*.json ./
# The runtime image installs Chromium from Debian, so skip Puppeteer's own download.
ENV PUPPETEER_SKIP_DOWNLOAD=1
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY web ./web
RUN npm run build && npm prune --omit=dev

FROM node:22-trixie-slim
ENV NODE_ENV=production
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
# Chromium is needed for the WhatsApp and web QR sessions.
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-noto-color-emoji ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/web/dist ./web/dist
COPY data/extensions ./data/extensions
# Everything written at run time must belong to the unprivileged user. New volumes copy this ownership.
RUN mkdir -p /data .extension-sessions .wwebjs_auth .wwebjs_cache \
  && touch .extension-service.log \
  && chown -R node:node /data /app/data .extension-sessions .wwebjs_auth .wwebjs_cache .extension-service.log
USER node
CMD ["node", "dist/server.js"]
