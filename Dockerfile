FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN apk add --no-cache iputils-ping \
  && npm install --omit=dev --no-audit --no-fund

COPY server ./server
COPY public ./public
COPY data ./data

ENV NODE_ENV=production
ENV LINKDESK_USE_ENV_PORTS=1
EXPOSE 3015 3443

CMD ["node", "server/index.js"]