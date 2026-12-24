@echo off
title Stop Toriiminds HRM System
echo Stopping local Toriiminds HRM System Node processes...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":8080 :8081 :4000 :4001" ^| findstr "LISTENING"') do (
  taskkill /PID %%a /F >nul 2>&1
)
echo Done. Local HRMS servers stopped cleanly.
pause
