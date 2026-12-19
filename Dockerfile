# syntax=docker/dockerfile:1

# Home Alone — grocery cost map.
#
# The app is a pure-runtime Node service: no build step. The static frontend
# (public/) is baked into the image. The dataset is a RUNTIME concern, not a
# build concern: it lives in a writable store at /app/data (a Railway Volume in
# production, a local bind mount in dev) and is NOT baked in. The image ships a
# one-time SEED copy at /app/data-seed; entrypoint.sh copies it into an empty
# /app/data on first boot, then leaves a populated store untouched — so adding or
# editing a data/locations/ file needs no `docker build` and survives a redeploy.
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

# Run as an unprivileged user and install su-exec for dropping privileges from root in entrypoint.
RUN addgroup -S app && adduser -S app -G app \
    && apk add --no-cache su-exec

# Installed dependencies from the deps stage.
COPY --from=deps /app/node_modules ./node_modules

# Application source and static frontend.
COPY src ./src
COPY public ./public
COPY package.json ./
# (users.json is excluded in Docker builds; production admin credentials come
# from the AUTH_USERS_JSON environment variable provided via Terraform/Railway secret.)

# One-time SEED of the dataset, kept at a path a volume/mount does NOT shadow.
# Only the runtime's needs are baked: the locations/ dataset and the schema. The
# dev tooling (validate.py, check_schema.py, __pycache__, data/README.md) is
# deliberately left out. entrypoint.sh copies this into /app/data on first boot.
COPY data/locations ./data-seed/locations
COPY data/prices.schema.json ./data-seed/prices.schema.json

# Entrypoint seeds an empty store, then execs the app.
COPY entrypoint.sh ./entrypoint.sh
RUN chmod +x ./entrypoint.sh

# The writable store. Created here so the no-mount local case has a writable
# /app/data for the app user; a mounted volume shadows this path at runtime.
RUN mkdir -p /app/data && chown app:app /app/data

# Port to listen on. Railway overrides this at deploy time.
ENV PORT=3000
EXPOSE 3000

# (Container starts as root; entrypoint.sh seeds /app/data, chowns it to app:app, and drops privileges via su-exec app)

# Health check: Node 18+ ships a global fetch, so no extra tooling is needed.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# Seed an empty store, then run the app. The CMD is the app command the
# entrypoint execs; a mounted volume or bind mount supplies the live dataset.
ENTRYPOINT ["sh", "./entrypoint.sh"]
CMD ["node", "src/server.js"]
