@echo off
title Torii HR Management System (Local Server)
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
    echo First-time setup has not been run yet. Please double-click "Install Torii HRMS.bat" first.
    pause
    exit /b 1
)

set TORII_DEBUG=0
echo Ensuring database schema is up to date...
".venv\Scripts\python.exe" manage.py migrate --noinput

echo.
echo Starting TORII HR MANAGEMENT SYSTEM at http://127.0.0.1:8000
echo Keep this window open while using the HR website.
echo To stop safely, press Ctrl+C or run "Stop Website.bat".
echo.

".venv\Scripts\python.exe" manage.py run_torii_server --port 8000
pause
