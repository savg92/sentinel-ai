FROM oven/bun:1-slim
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY prisma/ ./prisma/
RUN bunx prisma generate
COPY tsconfig.json ./
COPY src/ ./src/
RUN bun run build
EXPOSE 3000
# Migrations run at container start (postgres is healthy via depends_on).
# Migrate as owner; the app prefers DATABASE_URL_APP when present.
CMD ["sh", "-c", "export DATABASE_URL=$(cat /run/secrets/database_url) && bunx prisma migrate deploy && bun run start"]
