@echo off
net session >nul 2>&1 || (echo Please right-click this file and choose "Run as administrator". & pause & exit /b 1)
schtasks /end /tn "AirRadarCompanion"
schtasks /delete /f /tn "AirRadarCompanion"
pause
