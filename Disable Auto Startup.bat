@echo off
title Disable Auto-Startup - Toriiminds HRM System
powershell -NoProfile -ExecutionPolicy Bypass -Command "$startup = [Environment]::GetFolderPath('Startup'); $lnk = Join-Path $startup 'Toriiminds HRM System.lnk'; if (Test-Path $lnk) { Remove-Item $lnk -Force; Write-Output 'Auto-startup disabled.' } else { Write-Output 'Auto-startup was not enabled.' }"
pause
