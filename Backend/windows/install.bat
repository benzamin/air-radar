@echo off
rem Right-click > Run as administrator. Pairs with the TV, then starts the companion with Windows (no login needed).
cd /d "%~dp0"
net session >nul 2>&1 || (echo Please right-click this file and choose "Run as administrator". & pause & exit /b 1)
set /p TVIP=TV IP address: 
radar-companion.exe pair %TVIP% || (pause & exit /b 1)
schtasks /end /tn "AirRadarCompanion" >nul 2>&1
schtasks /create /f /tn "AirRadarCompanion" /sc onstart /ru SYSTEM /tr "\"%~dp0radar-companion.exe\" run" || (pause & exit /b 1)
powershell -NoProfile -Command "$t=Get-ScheduledTask 'AirRadarCompanion'; $t.Settings.ExecutionTimeLimit='PT0S'; $t.Settings.DisallowStartIfOnBatteries=$false; $t.Settings.StopIfGoingOnBatteries=$false; Set-ScheduledTask -InputObject $t | Out-Null"
schtasks /run /tn "AirRadarCompanion"
echo Installed. Activity is written to companion.log in this folder.
pause
