#!/usr/bin/env bash
# AI Office - Docker startup (Linux / macOS)
set -euo pipefail
cd "$(dirname "$0")"

echo "======================================="
echo "  AI Office - Docker startup (Unix)"
echo "======================================="

if ! command -v docker >/dev/null 2>&1; then
  echo "[AI Office] Docker was not found. Install Docker Engine or Docker Desktop."
  exit 1
fi

if [ ! -f ".env" ]; then
  echo "[AI Office] Creating .env from .env.example..."
  cp .env.example .env
  echo "[AI Office] Edit .env if you need to change APP_ORIGIN or secrets."
fi

echo "[AI Office] Building and starting containers..."
docker compose up -d --build

echo
echo "[AI Office] Web app: http://localhost:3000"
echo "[AI Office] Run this once to create your admin login:"
echo '  docker compose run --rm -e NEW_PASSWORD=change-me web node dist/cli.js user you@company.com admin "*"'
echo "[AI Office] View logs: docker compose logs -f"
echo "[AI Office] Stop:       docker compose down"
