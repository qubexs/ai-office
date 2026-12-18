@echo off
setlocal
cd /d "%~dp0"

echo ======================================
echo   AI Office - Docker startup (Windows)
echo ======================================

where docker >nul 2>nul
if errorlevel 1 (
  echo [AI Office] Docker Desktop / Docker CLI was not found.
  echo Install Docker Desktop from https://www.docker.com/products/docker-desktop/
  pause
  exit /b 1
)

if not exist ".env" (
  echo [AI Office] Creating .env from .env.example...
  copy /y ".env.example" ".env" >nul
  echo [AI Office] Edit .env if you need to change APP_ORIGIN or secrets.
)

echo [AI Office] Building and starting containers...
docker compose up -d --build
if errorlevel 1 goto :fail

echo.
echo [AI Office] Web app: http://localhost:3000
echo [AI Office] Run this once to create your admin login:
echo   docker compose run --rm -e NEW_PASSWORD=change-me web node dist/cli.js user you@company.com admin "*"
echo [AI Office] View logs: docker compose logs -f
echo [AI Office] Stop:       docker compose down
exit /b 0

:fail
echo.
echo [AI Office] Docker startup failed. See the error above.
pause
exit /b 1
