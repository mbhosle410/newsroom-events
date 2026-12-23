# One image recipe for both consumers: docker build --build-arg SERVICE=search .
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY services/search/package.json services/search/
COPY services/cache-invalidator/package.json services/cache-invalidator/
RUN npm ci
COPY packages packages
COPY services services
RUN npx tsc -b packages/shared services/search services/cache-invalidator && npm prune --omit=dev

FROM node:22-alpine
ARG SERVICE
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared ./packages/shared
COPY --from=build /app/services/${SERVICE} ./services/${SERVICE}
WORKDIR /app/services/${SERVICE}
USER node
CMD ["node", "--require", "@newsroom/shared/dist/tracing.js", "dist/main.js"]
