FROM node:24-bookworm-slim
RUN apt-get update && apt-get install --no-install-recommends -y openssl ca-certificates && rm -rf /var/lib/apt/lists/* && npm install --global pnpm@11.25.0
WORKDIR /workspace
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared-types/package.json packages/shared-types/package.json
RUN pnpm install --frozen-lockfile --filter @finora/api...
COPY apps/api apps/api
COPY packages/shared-types packages/shared-types
RUN pnpm --filter @finora/api build
ENV NODE_ENV=production API_PORT=4000 PORT=4000 BIND_HOST=0.0.0.0 FINORA_RESTRICTED_PREVIEW=1 FINORA_COMPANION_PERSONAL=0
USER node
WORKDIR /workspace/apps/api
EXPOSE 4000
CMD ["node", "dist/main.js"]
