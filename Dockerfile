FROM node:20-alpine AS deps
WORKDIR /app
RUN apk add --no-cache openssl
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS migrator
COPY prisma ./prisma
COPY lib ./lib
COPY tsconfig.json ./tsconfig.json
RUN npx prisma generate

FROM node:20-alpine AS builder
WORKDIR /app
RUN apk add --no-cache openssl
ENV NEXT_TELEMETRY_DISABLED=1
ARG NEXT_PUBLIC_GPS_TIMEOUT_MS=8000
ARG NEXT_PUBLIC_GPS_CACHE_MAX_AGE_MS=900000
ARG NEXT_PUBLIC_GPS_MAX_ACCURACY_METERS=1000
ENV NEXT_PUBLIC_GPS_TIMEOUT_MS=${NEXT_PUBLIC_GPS_TIMEOUT_MS}
ENV NEXT_PUBLIC_GPS_CACHE_MAX_AGE_MS=${NEXT_PUBLIC_GPS_CACHE_MAX_AGE_MS}
ENV NEXT_PUBLIC_GPS_MAX_ACCURACY_METERS=${NEXT_PUBLIC_GPS_MAX_ACCURACY_METERS}
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npx prisma generate
RUN npm run build

FROM node:20-alpine AS runner
WORKDIR /app
RUN apk add --no-cache openssl
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN chown -R node:node /app
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public

USER node
EXPOSE 3000
CMD ["node", "server.js"]
