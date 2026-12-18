#!/usr/bin/env bash
# AI Office - Linux / macOS / Git Bash startup (native, no Docker)
set -euo pipefail
cd "$(dirname "$0")"

echo "==============================="
echo "  AI Office - Unix startup"
echo "==============================="

if ! command -v node >/dev/null 2>&1; then
  echo "[AI Office] Node.js 22 or newer is required. Install it from https://nodejs.org"
  exit 1
fi

major="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$major" -lt 22 ]; then
  echo "[AI Office] Node.js 22 or newer is required - found $(node -v)"
  exit 1
fi

if [ ! -f ".env" ]; then
  node scripts/init-env.mjs
fi

if [ ! -d "node_modules" ]; then
  echo "[AI Office] Installing dependencies (npm ci)..."
  npm ci
fi

if [ ! -f "dist/server.js" ] || [ ! -f "web/dist/index.html" ]; then
  echo "[AI Office] Building the app..."
  npm run build
fi

echo "[AI Office] Running database migrations..."
npm run migrate

echo "[AI Office] Starting web app and worker..."
npm start &
WEB_PID=$!
npm run worker &
WORKER_PID=$!

cleanup() {
  echo
  echo "[AI Office] Shutting down..."
  kill "$WEB_PID" "$WORKER_PID" 2>/dev/null || true
  wait 2>/dev/null || true
}
trap cleanup INT TERM EXIT

sleep 2
echo "[AI Office] Ready: http://localhost:3000"
echo "Press Ctrl+C to stop both processes."

wait
