# syntax=docker/dockerfile:1.7
FROM oven/bun:1-slim
WORKDIR /app
# ffmpeg relays live camera audio as streamable MP3 (GET /cameras/:id/audio).
# The live picture itself is MJPEG snapshots and needs no media tooling; this
# is only for the opt-in "listen" control, so it stays a separate layer.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*
COPY package.json bun.lock ./
# Cache mounts keep the dependency layer reusable across rebuilds without
# baking a package cache into the image or into the build cache itself
# (rebuild churn had grown the host's build cache past 20GB).
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile
COPY prisma/ ./prisma/
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bunx prisma generate
COPY tsconfig.json ./
COPY src/ ./src/
RUN bun run build
# Runtime user: intentionally still root. Two hard constraints make dropping
# it non-trivial (tracked as a to-do in 10-roadmap.md):
#   1. Compose secrets are bind-mounted 0600 root:root, so a non-root process
#      cannot read DATABASE_URL / JWT keys at all.
#   2. UI provisioning writes the bind-mounted frigate.yml (managed section),
#      and this is the only service that touches it.
# A future non-root move needs secret delivery reworked first (tmpfs + su-exec,
# or rootless-readable mounts); chmod-ing the secrets instead would weaken
# 07-security.md §3, so the safe state is to stay root and document why.
EXPOSE 3000
# Migrations run at container start (postgres is healthy via depends_on).
# Migrate as owner; the app prefers DATABASE_URL_APP when present.
CMD ["sh", "-c", "export DATABASE_URL=$(cat /run/secrets/database_url) && bunx prisma migrate deploy && bun run start"]
