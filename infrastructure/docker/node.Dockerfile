FROM node:24-bookworm-slim
RUN apt-get update && apt-get install --no-install-recommends -y openssl ca-certificates && rm -rf /var/lib/apt/lists/* && npm install --global pnpm@11.25.0
WORKDIR /workspace
COPY . .
RUN pnpm install --frozen-lockfile && pnpm --filter @finora/api exec prisma generate && chown -R node:node /workspace
USER node
