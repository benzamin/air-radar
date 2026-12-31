@echo off
rem Installs Air Radar on your LG TV from a Windows PC. Double-click it, or run:  deploy.bat 192.168.1.50
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 20 or newer is needed. Get it from https://nodejs.org, then run this again.
  pause
  exit /b 1
)
node LgApp\tools\deploy.js %*
set RESULT=%errorlevel%
if "%~1"=="" pause
exit /b %RESULT%
