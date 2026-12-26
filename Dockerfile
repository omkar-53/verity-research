FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY index.html tsconfig.json vite.config.mjs ./
COPY server ./server
COPY src ./src
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY research_engine/requirements.txt ./research_engine/
RUN python3 -m venv /opt/verity-python && /opt/verity-python/bin/pip install --no-cache-dir -r research_engine/requirements.txt
COPY research_engine/app ./research_engine/app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY server ./server
COPY evaluation ./evaluation
COPY package.json ./
USER node
ENV HOST=0.0.0.0
EXPOSE 4173
CMD ["node","server/production.mjs"]
