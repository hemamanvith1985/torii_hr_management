@echo off
title Toriiminds HRM System
cd /d "%~dp0"

if not exist "node_modules" (
  echo Dependencies not installed yet. Running Install Torii HRMS.bat first...
  call "Install Torii HRMS.bat"
)

if not exist "frontend\.next" (
  echo Building Next.js + TypeScript application...
  call npm run build
)

if not exist "backend\dist\server.js" (
  echo Building Backend application...
  call npm --workspace=backend run build
)

echo Starting Toriiminds HRM System in background...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$root = (Get-Location).Path; $vbs = Join-Path $root 'scripts\start-hidden.vbs'; $url = 'http://127.0.0.1:8080'; $rtFile = Join-Path $env:LOCALAPPDATA 'ToriiHRMS\logs\runtime.json'; if (Test-Path $rtFile) { try { $rt = Get-Content $rtFile -Raw | ConvertFrom-Json; if ($rt.url) { $url = $rt.url } } catch {} }; $ready = $false; try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 \"$url/api/health\"; if ($r.StatusCode -eq 200) { $ready = $true } } catch {}; if (-not $ready) { Start-Process -FilePath 'wscript.exe' -ArgumentList ('\"' + $vbs + '\"'); for ($i = 0; $i -lt 60; $i++) { Start-Sleep -Milliseconds 500; if (Test-Path $rtFile) { try { $rt = Get-Content $rtFile -Raw | ConvertFrom-Json; if ($rt.url) { $url = $rt.url } } catch {} }; try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 \"$url/api/health\"; if ($r.StatusCode -eq 200) { $ready = $true; break } } catch {} } }; Start-Process $url; Write-Output \"Toriiminds HRM System opened at $url\""
exit /b 0
