@echo off
title Stop Torii HR Management System
echo Stopping local Torii HR Management System server...
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*run_torii_server*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
echo Server stopped (if it was running).
pause
