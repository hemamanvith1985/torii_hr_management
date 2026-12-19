@echo off
title Update Torii HR Management System
cd /d "%~dp0"

echo ============================================================
echo   UPDATING TORII HR MANAGEMENT SYSTEM (DATA SAFE)
echo ============================================================
echo Your database, uploaded documents, and backups are stored safely
echo outside this folder in: %LOCALAPPDATA%\ToriiHRMS
echo.

if not exist ".venv\Scripts\python.exe" (
    echo Virtual environment not found. Running Install Torii HRMS.bat...
    call "Install Torii HRMS.bat"
    exit /b 0
)

echo Updating Python packages...
".venv\Scripts\pip.exe" install -r requirements.txt --upgrade
echo Applying any database schema updates without touching your records...
".venv\Scripts\python.exe" manage.py migrate

echo.
echo Update finished! Double-click "Start Website.bat" to launch.
pause
