FROM node:22-slim AS build
WORKDIR /app
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ARG NEXT_PUBLIC_TYPEKIT_ID=
ARG NEXT_PUBLIC_DEMO_PHONE=
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL NEXT_PUBLIC_TYPEKIT_ID=$NEXT_PUBLIC_TYPEKIT_ID NEXT_PUBLIC_DEMO_PHONE=$NEXT_PUBLIC_DEMO_PHONE NEXT_TELEMETRY_DISABLED=1 DOCKER_BUILD=1
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
EXPOSE 3000
CMD ["node", "server.js"]
