# Built from the repo root (the server imports packages/game):
#   fly deploy            (fly.toml is at the root)
#   docker build -f apps/server/Dockerfile .
FROM oven/bun:1.4-slim
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/landing/package.json apps/landing/
COPY packages/game/package.json packages/game/
RUN bun install --production --frozen-lockfile --filter @package/server
COPY packages/game packages/game
COPY apps/server/src apps/server/src
WORKDIR /app/apps/server
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0
EXPOSE 8080
CMD ["bun", "src/index.ts"]
