@echo off
title Stop Toriiminds HRM System
echo Stopping local Toriiminds HRM System servers...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-NetTCPConnection -LocalPort 8080,8081,4000,4001 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }; Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and ($_.CommandLine -like '*start-monorepo.mjs*' -or $_.CommandLine -like '*HR Website*backend*dist*server.js*' -or $_.CommandLine -like '*HR Website*node_modules*next*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
echo Done. Local Toriiminds HRM System servers stopped cleanly.
pause
