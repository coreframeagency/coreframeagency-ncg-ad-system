@echo off
title NCG Express ad system
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install the LTS version from https://nodejs.org then run this again.
  pause & exit /b 1
)
for /f %%v in ('node -p "process.versions.node.split('.')[0]"') do set NODEMAJOR=%%v
if %NODEMAJOR% LSS 22 (
  echo Your Node.js is too old. Install version 22 or newer from https://nodejs.org then run this again.
  pause & exit /b 1
)
if not exist node_modules (
  echo Installing, this takes a minute the first time...
  call npm install --omit=dev
)
if "%ADMIN_PASSWORD%"=="" set /p ADMIN_PASSWORD=Choose an admin password: 
echo.
echo Starting. Keep this window open while you test. Press Ctrl+C to stop.
echo.
node server.js
pause
