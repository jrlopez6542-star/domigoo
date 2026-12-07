# syntax=docker/dockerfile:1.7
# Build at the repository root: docker buildx build --platform linux/amd64 -f infra/cloud-run/Dockerfile --target api .
ARG NODE_IMAGE=node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5
FROM ${NODE_IMAGE} AS deps
WORKDIR /src
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@10.33.4
COPY . .
RUN pnpm install --frozen-lockfile

FROM deps AS api-build
RUN pnpm --filter @domigoo/api build

# Keep the migration CLI in the build target only. The runtime image never migrates or seeds on start.
# Explicit lab-only target: the database network has no egress at runtime.
# Pinned schema engine for Prisma 7.10.1; the lockfile owns the CLI version.
FROM api-build AS api-migrate
RUN node --input-type=module -e 'import { createHash } from "node:crypto"; import { gunzipSync } from "node:zlib"; import { writeFileSync } from "node:fs"; if (process.arch !== "x64") throw Error("Use linux/amd64"); const u = "https://binaries.prisma.sh/all_commits/d1b3f377ca835d73fd50954a5e22128b9ebdd6b8/debian-openssl-3.0.x/schema-engine.gz"; const r = await fetch(u, {redirect:"error",signal:AbortSignal.timeout(120000)}); if (!r.ok) throw Error("No se descargó el motor Prisma"); const b = Buffer.from(await r.arrayBuffer()); if (createHash("sha256").update(b).digest("hex") !== "5827f56149193f0249b2f4b8a64e60c300c3129ed6514bad0a11c340e1cffad6") throw Error("Huella Prisma inválida"); writeFileSync("/tmp/domigoo-prisma-schema-engine",gunzipSync(b),{mode:0o755});'
ENV PRISMA_SCHEMA_ENGINE_BINARY=/tmp/domigoo-prisma-schema-engine
RUN /tmp/domigoo-prisma-schema-engine --version

FROM ${NODE_IMAGE} AS api-deps
WORKDIR /src
RUN npm install --global pnpm@10.33.4
COPY . .
RUN pnpm --filter @domigoo/api install --prod --frozen-lockfile

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=8080
EXPOSE 8080

FROM runtime AS api
COPY --from=api-deps --chown=node:node /src/node_modules /app/node_modules
WORKDIR /app/apps/api
COPY --from=api-deps --chown=node:node /src/apps/api/node_modules ./node_modules
COPY --from=api-build --chown=node:node /src/apps/api/package.json ./package.json
COPY --from=api-build --chown=node:node /src/apps/api/dist ./dist
USER node
CMD ["node", "dist/main.js"]

FROM deps AS web-build
ARG NEXT_PUBLIC_MAP_TILES_URL=""
ENV NEXT_PUBLIC_MAP_TILES_URL=${NEXT_PUBLIC_MAP_TILES_URL}
RUN node infra/cloud-run/prepare-next.mjs web && pnpm --filter @domigoo/web build

FROM runtime AS web
COPY --from=web-build --chown=node:node /src/apps/web/.next/standalone ./
COPY --from=web-build --chown=node:node /src/apps/web/.next/static ./apps/web/.next/static
COPY --from=web-build --chown=node:node /src/apps/web/public ./apps/web/public
USER node
CMD ["node", "apps/web/server.js"]

FROM deps AS admin-build
RUN node infra/cloud-run/prepare-next.mjs admin && pnpm --filter @domigoo/admin build

FROM runtime AS admin
COPY --from=admin-build --chown=node:node /src/apps/admin/.next/standalone ./
COPY --from=admin-build --chown=node:node /src/apps/admin/.next/static ./apps/admin/.next/static
COPY --from=admin-build --chown=node:node /src/apps/admin/public ./apps/admin/public
USER node
CMD ["node", "apps/admin/server.js"]
