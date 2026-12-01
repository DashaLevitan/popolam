#!/bin/bash
# Пополам — запуск приложения на Маке. Двойной клик по этому файлу.
cd "$(dirname "$0")" || exit 1

echo "=================================================="
echo "   Пополам — запускаю приложение"
echo "=================================================="
echo

if ! command -v npm >/dev/null 2>&1; then
  echo "❌ Не найден Node.js. Поставь с https://nodejs.org (кнопка LTS) и запусти этот файл снова."
  echo "Окно можно закрыть."
  exit 1
fi

if ! grep -q "ANTHROPIC_API_KEY=sk-ant" .env 2>/dev/null; then
  echo "⚠️  В .env не вижу ключ — распознавание чека не сработает (всё остальное будет работать)."
  echo
fi

echo "Проверяю зависимости (первый раз и после обновлений — подольше, нужен интернет)…"
if ! npm install; then
  echo "❌ Не удалось поставить зависимости. Пришли мне то, что написано выше."
  echo "Окно можно закрыть."
  exit 1
fi
echo

lsof -ti tcp:8787 2>/dev/null | xargs kill -9 2>/dev/null
lsof -ti tcp:5173 2>/dev/null | xargs kill -9 2>/dev/null

echo "Запускаю сервер и экран…"
npx tsx server/index.ts > /tmp/popolam-server.log 2>&1 &
SRV=$!
npx vite --port 5173 --strictPort > /tmp/popolam-web.log 2>&1 &
VITE=$!
trap 'kill $SRV $VITE 2>/dev/null; exit 0' INT TERM EXIT

printf "Жду, пока всё поднимется"
for i in $(seq 1 45); do
  if curl -s -o /dev/null "http://localhost:5173/" 2>/dev/null; then break; fi
  printf "."
  sleep 1
done
echo
open "http://localhost:5173/"

echo
echo "=================================================="
echo "   ✅ Готово! Открылся браузер с приложением."
echo
echo "   Создай поездку → добавь людей → добавь трату"
echo "   (фото чека или вручную) → «Разложить по людям»."
echo
echo "   Чтобы остановить — просто закрой это окно."
echo "=================================================="
wait
