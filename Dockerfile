FROM node:26-alpine

WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data PORT=3000

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY public ./public

RUN mkdir /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 3000

HEALTHCHECK CMD wget -qO /dev/null "http://127.0.0.1:$PORT/" || exit 1

CMD ["node", "src/server.js"]
