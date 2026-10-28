@echo off
setlocal

cd /d "%~dp0"

if not exist node_modules (
  call npm install
  if errorlevel 1 pause & exit /b 1
)

echo Starting local PUBG Stats with legacy OBS URL support...
set ENABLE_LEGACY_NODE_ROUTES=1
set NODE_ENV=development
echo New widget editor: http://127.0.0.1:3000/
echo OBS Browser URL example:
echo http://localhost:3000/overlay.html?platform=steam^&player=YOUR_NICK^&mode=fpp-squad^&refresh=60000
echo.

call npm start
