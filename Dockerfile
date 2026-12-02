# PIONEER event display: build the Angular app, then serve it with nginx.
#
#   docker compose up            # http://localhost:8080
#
# The bundled simulations live in Git LFS. If they are still LFS pointer
# files the build stops with a message, instead of shipping an app whose
# Simulation dropdown fails to load.

FROM node:22-bookworm-slim AS build
WORKDIR /src
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/phoenix-event-display/package.json packages/phoenix-event-display/
COPY packages/phoenix-ng/package.json packages/phoenix-ng/
# Retries and a persistent npm cache: a dropped connection no longer restarts
# the whole download, packages already fetched are reused on the next attempt.
RUN --mount=type=cache,target=/root/.npm \
    npm ci --fetch-retries=6 --fetch-retry-mintimeout=5000 --fetch-retry-maxtimeout=120000 --fetch-timeout=600000 --prefer-offline
COPY packages ./packages
RUN sh -c 'bad=$(grep -l "^version https://git-lfs" packages/phoenix-ng/projects/phoenix-app/public/assets/files/root/simulations/*.root 2>/dev/null || true); \
    if [ -n "$bad" ]; then echo "ERROR: these simulation files are Git LFS pointers, not data:"; echo "$bad"; echo "Run: git lfs install && git lfs pull   (then build again)"; exit 1; fi'
RUN npm run build

FROM nginx:1.27-alpine
LABEL org.opencontainers.image.title="PIONEER event display" \
      org.opencontainers.image.description="Browser event display for PIONEER simulations: mount a run folder at /data" \
      org.opencontainers.image.source="https://github.com/edwinthemathman/PIONEER-event-loader"
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY docker/10-user-data.sh /docker-entrypoint.d/10-user-data.sh
RUN chmod +x /docker-entrypoint.d/10-user-data.sh
COPY --from=build /src/packages/phoenix-ng/dist/phoenix-app/browser /usr/share/nginx/html
EXPOSE 80
