FROM node:24-alpine AS ui
WORKDIR /web
COPY web/package*.json ./
RUN npm install --include=dev
COPY web/ ./
RUN sed -i 's/This local demo/This read-only demo/g;s/Local demonstration/Hosted demonstration/g' src/main.tsx && npm run build

FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --include=dev
COPY tsconfig.json ./
COPY src/ ./src/
COPY scripts/demo.ts ./scripts/demo.ts
COPY render-demo/ ./render-demo/
COPY --from=ui /web/dist/ ./public/
RUN node render-demo/prepare.mjs
USER node
ENV NODE_ENV=production
EXPOSE 10000
CMD ["node","--import","tsx","render-demo/start.mjs"]
