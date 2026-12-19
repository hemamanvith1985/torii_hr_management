@echo off
title Install TORII HR Management System
cd /d "%~dp0"

echo ================================================
echo   TORII HR MANAGEMENT SYSTEM — ONE-TIME SETUP
echo ================================================
echo.
where node >nul 2>&1
if errorlevel 1 (
  echo ERROR: Node.js 20+ is required. Please install Node.js LTS from https://nodejs.org
  pause
  exit /b 1
)

echo Installing npm packages for backend and frontend...
call npm install
if errorlevel 1 (
  echo ERROR: npm install failed.
  pause
  exit /b 1
)

echo Building TypeScript backend and Next.js frontend...
call npm run build
if errorlevel 1 (
  echo ERROR: Build failed.
  pause
  exit /b 1
)

echo.
echo Setup complete! Double-click "Start Website.bat" to open http://127.0.0.1:8000
pause
