FROM oven/bun:1-slim
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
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
EXPOSE 3000
CMD ["bun", "run", "start"]
