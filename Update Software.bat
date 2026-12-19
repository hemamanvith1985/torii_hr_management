@echo off
title Update TORII HR Management System
cd /d "%~dp0"

echo Pulling latest updates from GitHub (preserving your local %LOCALAPPDATA%\ToriiHRMS data)...
git pull origin main
call npm install
call npm run build
echo Update complete! Double-click "Start Website.bat" to launch.
pause
