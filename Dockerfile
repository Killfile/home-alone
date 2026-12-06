# syntax=docker/dockerfile:1

# Home Alone — grocery cost map.
#
# The app is a pure-runtime Node service: no build step. It reads the raw YAML
# dataset (data/, schema/) and the static frontend (public/) at runtime, so all
# of those directories are baked into the image.
#
# The server listens on $PORT (Railway injects it); it defaults to 3000 locally.

# ---- deps ------------------------------------------------------------------
# Install dependencies in their own layer so the final image stays lean and the
# install is cached unless the package files change.
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# ---- runtime ---------------------------------------------------------------
FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

# Run as an unprivileged user.
RUN addgroup -S app && adduser -S app -G app

# Installed dependencies from the deps stage.
COPY --from=deps /app/node_modules ./node_modules

# Application source, static frontend, and the dataset + schemas.
COPY src ./src
COPY public ./public
COPY data ./data
COPY schema ./schema
COPY package.json ./

# Port to listen on. Railway overrides this at deploy time.
ENV PORT=3000
EXPOSE 3000

USER app

# Health check: Node 18+ ships a global fetch, so no extra tooling is needed.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/server.js"]
