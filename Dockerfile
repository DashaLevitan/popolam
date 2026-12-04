# Прод-образ «Пополам»: один Node-сервер отдаёт и REST-API, и собранный фронт (Mini App).
# Работает на любой площадке с Docker (Render, Railway, Fly и т. п.).
FROM node:22-bookworm-slim

# Инструменты для сборки нативных модулей (better-sqlite3, sharp) — на случай,
# если под платформу нет готового бинарника.
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Сначала зависимости (кэш слоёв): меняется реже, чем код.
COPY package*.json ./
RUN npm ci

# Остальной код и сборка фронта в dist-web.
COPY . .
RUN npm run build

# Прод-режим: сервер раздаёт статику и слушает 0.0.0.0, порт берёт из PORT (его даёт хостинг).
ENV NODE_ENV=production
ENV SERVE_STATIC=1

# ANTHROPIC_API_KEY и POPOLAM_DB задаются в настройках площадки (не в образе).
CMD ["npm", "start"]
