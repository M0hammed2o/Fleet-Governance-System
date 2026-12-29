# syntax=docker/dockerfile:1.7
FROM node:24-bookworm-slim AS base
RUN apt-get update \
    && apt-get install --yes --no-install-recommends ca-certificates fonts-dejavu-core openssl \
    && rm -rf /var/lib/apt/lists/*

FROM base AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN mkdir -p apps/mobile packages/api-client packages/mobile-ui packages/shared-types
COPY apps/mobile/package.json ./apps/mobile/
COPY packages/api-client/package.json ./packages/api-client/
COPY packages/mobile-ui/package.json ./packages/mobile-ui/
COPY packages/shared-types/package.json ./packages/shared-types/
RUN npm ci

FROM base AS builder
WORKDIR /app
# Pilot V1 — `next build`'s own "Running TypeScript..." step (separate from,
# and earlier than, the "Collecting page data" phase experimental.cpus
# already guards in next.config.ts) started OOMing under this build
# container's ~7.7GB memory ceiling once the schema/codebase grew enough
# this phase (many new Prisma models and repository files). Node's default
# old-space heap limit left too little headroom for a TypeScript program
# this large; pinning it explicitly leaves enough room under typical
# constrained build hosts. Confirmed fix: rebuilding with this set completes
# successfully where it previously OOM'd.
ENV NEXT_TELEMETRY_DISABLED=1 \
    DATABASE_URL="postgresql://build:build@127.0.0.1:5432/build?schema=public" \
    NODE_OPTIONS="--max-old-space-size=6144"
COPY --from=dependencies /app/node_modules ./node_modules
# npm workspaces does not hoist every mobile-only devDependency (e.g.
# @capacitor/cli) to the root node_modules — some stay nested under
# apps/mobile/node_modules instead. Copying only /app/node_modules silently
# drops those, which breaks the root `next build` typecheck.
COPY --from=dependencies /app/apps/mobile/node_modules ./apps/mobile/node_modules
COPY . .
RUN npx prisma generate && npm run build

FROM base AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    HOME=/tmp
RUN groupadd --system --gid 1001 nodejs && useradd --system --uid 1001 --gid nodejs nextjs
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
# The standalone output only traces node_modules actually imported by the
# running server — it excludes the prisma CLI, its full dependency closure
# (cherry-picking these one missing transitive module at a time proved
# impractical — @prisma/config alone needs 'effect', which needs more),
# and the schema/migrations directory, since none of that is imported by
# application code. Render's pre-deploy command runs a migration against
# this same runtime image, so the complete, already-resolved builder
# node_modules is copied over the pruned standalone one instead. HOME must
# also be writable (the system `nextjs` user has no home directory
# otherwise, which fails npm/npx with EACCES) even though this avoids
# needing npx to fetch anything. Invoke the CLI via its real entry point
# (node_modules/prisma/build/index.js), not `npx prisma` /
# node_modules/.bin/prisma — Docker COPY dereferences that bin symlink into
# a broken file whose relative `require('./cli.js')` no longer resolves.
COPY --from=builder --chown=nextjs:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=nextjs:nodejs /app/prisma ./prisma
COPY --from=builder --chown=nextjs:nodejs /app/prisma.config.ts ./prisma.config.ts
# `npm run client-demo:reset` provisions the fictional demo tenants from inside this image, through
# the same storage and service code the app uses. It refuses any database that is not explicitly
# named and marked as a staging demo (src/lib/fleet-demo/demo-target.ts).
COPY --from=builder --chown=nextjs:nodejs /app/src ./src
COPY --from=builder --chown=nextjs:nodejs /app/package.json /app/tsconfig.json ./
USER nextjs
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health/live').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node", "server.js"]
