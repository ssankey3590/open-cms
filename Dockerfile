# OpenCMS — single image: Express API + built React client.
# Builds with `docker build .` from the repo root
# (npm workspaces need the root package-lock.json).

ARG NODE_IMAGE=docker.io/library/node:22-bookworm-slim
# draw.io, for diagram fields: its webapp is copied out of jgraph's image (Apache 2.0),
# pinned by digest. The only pin: CI's e2e job (drawio-files) and scripts/drawio.sh (for
# host-based dev) read it from here. .build/drawio-update.sh moves it to a new release; a
# scheduled workflow (.github/workflows/drawio-update.yml) runs it and opens a pull request.
ARG DRAWIO_IMAGE=docker.io/jgraph/drawio:32.6.9@sha256:77bf6d04657320efc972575327461b5e3acc04a123182faf907f13fc7d75200b

# ── draw.io's webapp, without the Java servlet parts (WEB-INF, META-INF) ─────
FROM ${DRAWIO_IMAGE} AS drawio-image
FROM ${NODE_IMAGE} AS drawio
COPY --from=drawio-image /usr/local/tomcat/webapps/draw /drawio
RUN rm -rf /drawio/WEB-INF /drawio/META-INF

# ── Build: install all deps, compile shared + server + client ────────────────
FROM ${NODE_IMAGE} AS build
WORKDIR /app

# Chromium comes from apt in the runtime stage; don't download Puppeteer's copy.
ENV PUPPETEER_SKIP_DOWNLOAD=true

COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY client/package.json client/
COPY server/package.json server/
RUN npm ci

COPY packages packages
COPY client client
COPY server server
# Help articles: the client bundles them (client/src/help/helpContent.ts).
COPY docs/help docs/help

# The compiled server loads @opencms/shared from its dist/, so build it first.
RUN npm run build --workspace=@opencms/shared --workspace=server

WORKDIR /app/client
RUN npm run build

# ── Runtime: production deps, Chromium for PDF export, compiled output ───────
FROM ${NODE_IMAGE} AS runtime

# chromium: Puppeteer PDF export and diagram rendering.
# Fonts: the generated documents need real fonts to render text.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      chromium ca-certificates fonts-liberation fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    PORT=3001 \
    CLIENT_DIST_DIR=/app/client/dist \
    PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium \
    DRAWIO_DIR=/app/drawio

WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY client/package.json client/
COPY server/package.json server/
RUN npm ci --omit=dev --workspace=server && npm cache clean --force

COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/client/dist client/dist
COPY --from=drawio /drawio drawio

# Strip CR in case the script was checked out with Windows line endings.
COPY docker/opencms-entrypoint.sh /usr/local/bin/opencms-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/opencms-entrypoint.sh \
 && chmod 755 /usr/local/bin/opencms-entrypoint.sh

# Build version, reported by /api/health. Set by .build/package.sh (git tag or describe).
# Declared late so a new version only rebuilds these final metadata layers.
ARG APP_VERSION=dev
ARG GIT_SHA=unknown
ENV APP_VERSION=${APP_VERSION}
LABEL org.opencontainers.image.title="opencms-cms" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${GIT_SHA}"

USER node
WORKDIR /app/server
EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://localhost:'+(process.env.PORT||3001)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Load *_FILE secrets, apply pending migrations (indexes), then start the API.
ENTRYPOINT ["opencms-entrypoint.sh"]
CMD ["sh", "-c", "node dist/migrate.js && exec node dist/index.js"]
