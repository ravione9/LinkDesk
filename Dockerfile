FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN apk add --no-cache iputils-ping \
  && npm install --omit=dev --no-audit --no-fund

COPY server ./server
COPY public ./public

ENV NODE_ENV=production
EXPOSE 3015

CMD ["node", "server/index.js"]