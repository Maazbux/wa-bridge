# FROM node:20-slim

# WORKDIR /app

# COPY package*.json ./
# RUN npm ci --omit=dev || npm install --omit=dev

# COPY src ./src

# ENV NODE_ENV=production
# ENV PORT=3000
# ENV AUTH_DIR=/app/auth_info

# VOLUME ["/app/auth_info"]
# EXPOSE 3000

# CMD ["node", "src/index.js"]
FROM node:20-slim

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev || npm install --omit=dev

COPY src ./src
COPY config ./config

ENV NODE_ENV=production
ENV PORT=5050
ENV AUTH_DIR=/app/auth_info

RUN mkdir -p /app/auth_info && chown -R node:node /app
USER node

VOLUME ["/app/auth_info"]
EXPOSE 5050

CMD ["node", "src/index.js"]