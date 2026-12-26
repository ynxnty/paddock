FROM node:22-trixie-slim AS base
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

FROM base AS build
RUN pnpm install --frozen-lockfile
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN pnpm build

FROM base AS production-dependencies
RUN pnpm install --frozen-lockfile --prod

# An empty directory for the images below: a new volume takes over its owner, so both
# containers can write to the database as the same unprivileged user.
FROM base AS data
RUN mkdir /data

FROM litestream/litestream:0.5.21 AS litestream
COPY litestream.yml /etc/litestream.yml
COPY --from=data --chown=1000:1000 /data /data
USER 1000:1000
CMD ["replicate"]

FROM node:22-trixie-slim AS bot
ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./
COPY drizzle ./drizzle
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=data --chown=1000:1000 /data /data
USER 1000:1000
CMD ["node", "dist/index.js"]
