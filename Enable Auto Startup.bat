@echo off
title Enable Auto-Startup - Toriiminds HRM System
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$root = (Get-Location).Path; $vbs = Join-Path $root 'scripts\start-hidden.vbs'; $startup = [Environment]::GetFolderPath('Startup'); $lnk = Join-Path $startup 'Toriiminds HRM System.lnk'; $sh = New-Object -ComObject WScript.Shell; $sc = $sh.CreateShortcut($lnk); $sc.TargetPath = 'wscript.exe'; $sc.Arguments = ('\"' + $vbs + '\"'); $sc.WorkingDirectory = $root; $sc.Description = 'Auto-start Toriiminds HRM System on Windows login'; $sc.Save(); Write-Output \"Auto-startup enabled: $lnk\""
pause
