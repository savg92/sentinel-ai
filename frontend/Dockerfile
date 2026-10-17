# syntax=docker/dockerfile:1.7
FROM oven/bun:1-slim
WORKDIR /app
COPY package.json bun.lock ./
# Cache mount: dependencies stay warm across rebuilds (Next.js rebuilds are
# frequent here) without growing the image or the host build cache.
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile
COPY . ./
# NEXT_PUBLIC_* bake in at build time. Compose forwards host env (or the
# defaults below, matching .env.example); see docker-compose.yml `args:`.
ARG NEXT_PUBLIC_API_URL=https://sentinel.local/api/v1
ARG NEXT_PUBLIC_WS_URL=wss://sentinel.local/socket.io
ARG NEXT_PUBLIC_SITE_ID=
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_WS_URL=$NEXT_PUBLIC_WS_URL
ENV NEXT_PUBLIC_SITE_ID=$NEXT_PUBLIC_SITE_ID
RUN bun run build
# Drop root for runtime: the dashboard holds no secrets and mounts no volumes,
# so it needs no privileges. next start writes image-cache files under
# /app/.next, hence the chown before switching user.
RUN chown -R bun:bun /app
USER bun
EXPOSE 3000
CMD ["bun", "run", "start"]
