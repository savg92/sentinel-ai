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
# Migrations run at container start (postgres is healthy via depends_on);
# DATABASE_URL comes from the database_url secret at runtime.
CMD ["sh", "-c", "bunx prisma migrate deploy && bun run start"]
