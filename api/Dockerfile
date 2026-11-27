FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY api/package.json api/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY api/ ./
COPY configurations /app/configurations
RUN npm run build
ENV NODE_ENV=production CONFIGURATIONS_DIR=/app/configurations
EXPOSE 4000
CMD ["npm", "run", "start:prod"]
