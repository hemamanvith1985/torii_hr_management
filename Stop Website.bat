@echo off
title Stop TORII HR Management System
echo Stopping local TORII HR Management System Node processes...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":8000 :4000" ^| findstr "LISTENING"') do (
  taskkill /PID %%a /F >nul 2>&1
)
echo Done. Local HRMS servers stopped cleanly.
pause
