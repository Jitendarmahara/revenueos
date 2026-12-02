#!/usr/bin/env bash
# RevenueOS — one-command local start: infra + backend + frontend.
set -euo pipefail
cd "$(dirname "$0")"

command -v docker >/dev/null 2>&1 || { echo "Docker is required: https://docs.docker.com/get-docker/"; exit 1; }

echo "▶ Infra (Postgres, Redis, Kafka, S3-mock)…"
docker compose up -d

cd server
[ -d node_modules ] || npm install
if [ ! -f .env ]; then cp .env.example .env; echo "  created server/.env from the template"; fi
if ! grep -q '^DEEPSEEK_API_KEY=.\+' .env; then
  echo "  ⚠  Add DEEPSEEK_API_KEY to server/.env for the AI features — https://platform.deepseek.com"
fi

echo "▶ Database schema…"
for _ in $(seq 1 15); do npm run db:push >/dev/null 2>&1 && break || sleep 2; done

echo "▶ Backend on :4000…"
npm run dev &
BACK=$!
cd ../client
[ -d node_modules ] || npm install
echo "▶ Frontend on :5173…"
npm run dev &
FRONT=$!
cd ..

trap 'echo; echo "Stopping…"; kill "$BACK" "$FRONT" 2>/dev/null || true' INT TERM EXIT
echo
echo "✓ Backend  http://localhost:4000"
echo "✓ Frontend http://localhost:5173   ← open this"
echo "  Ctrl-C to stop both."
wait
