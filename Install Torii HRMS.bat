@echo off
title Torii HR Management System - One-Time Setup
cd /d "%~dp0"

echo ============================================================
echo   TORII HR MANAGEMENT SYSTEM - ONE-TIME WINDOWS SETUP
echo ============================================================
echo.

if not exist ".venv\Scripts\python.exe" (
    echo Creating Python virtual environment...
    where python >nul 2>nul
    if %errorlevel% neq 0 (
        if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" (
            "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" -m venv .venv
        ) else (
            echo ERROR: Python 3.12 was not found. Please install Python 3.12 first.
            pause
            exit /b 1
        )
    ) else (
        python -m venv .venv
    )
)

echo Installing required packages...
".venv\Scripts\pip.exe" install -r requirements.txt
if %errorlevel% neq 0 (
    echo ERROR: Failed to install packages. Check your internet connection during setup.
    pause
    exit /b 1
)

echo Setting up local database in %LOCALAPPDATA%\ToriiHRMS...
".venv\Scripts\python.exe" manage.py migrate
if %errorlevel% neq 0 (
    echo ERROR: Database migration failed.
    pause
    exit /b 1
)

echo.
echo Setup complete! You can now double-click "Start Website.bat" anytime.
echo.
pause
