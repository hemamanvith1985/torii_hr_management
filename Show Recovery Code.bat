@echo off
title Toriiminds HRM System - Local Recovery Code
cd /d "%~dp0"

if not exist "backend\dist\config\env.js" (
  echo Building backend first...
  call npm --workspace=backend run build
)

echo ============================================================
echo   TORIIMINDS HRM SYSTEM — LOCAL PASSWORD RECOVERY CODE
echo ============================================================
node -e "import('./backend/dist/config/env.js').then(m => { const code = m.getOrCreateRecoveryCode(); console.log(''); console.log('  Recovery Code: ' + code); console.log('  Saved File   : ' + m.resolveDataDir() + '\\\\RECOVERY_CODE.txt'); console.log(''); })"
echo Use this code inside "Forgot Password?" on the Sign In screen.
echo.
pause
