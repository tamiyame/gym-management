FROM node:20-alpine AS builder
WORKDIR /app

RUN apk add --no-cache openssl
RUN corepack enable && corepack prepare pnpm@10.33.1 --activate

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY prisma ./prisma
RUN pnpm prisma:generate

COPY tsconfig*.json nest-cli.json ./
COPY src ./src
RUN pnpm build
RUN node_modules/.bin/tsc prisma/seed.ts --outDir dist/prisma \
    --target ES2022 --module commonjs --esModuleInterop --skipLibCheck --resolveJsonModule \
    --experimentalDecorators --emitDecoratorMetadata

# ---------- runtime image ----------
FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

RUN apk add --no-cache openssl tini

# Copy the entire node_modules from builder — pnpm keeps packages in
# node_modules/.pnpm/ with symlinks; cherry-picking .prisma/@prisma/client
# doesn't work because they live inside the virtual store.
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY package.json pnpm-lock.yaml ./
COPY prisma ./prisma
COPY public ./public

EXPOSE 3000
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && node dist/src/main.js"]
