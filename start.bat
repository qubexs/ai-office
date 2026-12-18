@echo off
setlocal
cd /d "%~dp0"

echo ===============================
echo   AI Office - Windows startup
echo ===============================

where node >nul 2>nul
if errorlevel 1 (
  echo [AI Office] Node.js 22 or newer is required. Install it from https://nodejs.org
  pause
  exit /b 1
)

for /f "tokens=1 delims=." %%v in ('node -v') do set NODE_MAJOR=%%v
set NODE_MAJOR=%NODE_MAJOR:v=%
if %NODE_MAJOR% LSS 22 (
  echo [AI Office] Node.js 22 or newer is required - found %NODE_MAJOR%.
  pause
  exit /b 1
)

if not exist ".env" (
  node scripts\init-env.mjs
  if errorlevel 1 goto :fail
)

if not exist "node_modules" (
  echo [AI Office] Installing dependencies ^(npm ci^)...
  call npm ci
  if errorlevel 1 goto :fail
)

if not exist "dist\server.js" (
  echo [AI Office] Building the app...
  call npm run build
  if errorlevel 1 goto :fail
)
if not exist "web\dist\index.html" (
  call npm run build
  if errorlevel 1 goto :fail
)

echo [AI Office] Running database migrations...
call npm run migrate
if errorlevel 1 goto :fail

echo [AI Office] Starting web app and worker in separate windows...
start "AI Office - Web" cmd /k npm start
start "AI Office - Worker" cmd /k npm run worker

timeout /t 3 /nobreak >nul
start "" "http://localhost:3000"
echo [AI Office] Ready: http://localhost:3000
echo Close both "AI Office" windows to stop the app and worker.
exit /b 0

:fail
echo.
echo [AI Office] Startup failed. See the error above.
pause
exit /b 1
