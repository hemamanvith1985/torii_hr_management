@echo off
title Toriiminds HRM System
cd /d "%~dp0"

if not exist "node_modules" (
  echo Dependencies not installed yet. Running Install Torii HRMS.bat first...
  call "Install Torii HRMS.bat"
)

if not exist "frontend\.next" (
  echo Building Next.js + TypeScript application...
  call npm run build
)

echo Starting Toriiminds HRM System on http://127.0.0.1:8000 ...
start "" cmd /c "timeout /t 3 >nul && start http://127.0.0.1:8000"
node scripts/start-monorepo.mjs
pause
