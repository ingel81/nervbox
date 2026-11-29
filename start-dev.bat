@echo off
rem Nervbox Dev-Setup - Wrapper fuer start-dev.ps1 (Doppelklick = start)
rem Nutzung: start-dev.bat [start|stop|status|logs|restart] [-NoLogs]
where pwsh >nul 2>&1 || (echo PowerShell 7 ^(pwsh^) nicht gefunden: winget install Microsoft.PowerShell & pause & exit /b 1)
pwsh -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-dev.ps1" %*
set RC=%ERRORLEVEL%
rem Bei Fehler Fenster offen lassen, sonst ist die Meldung beim Doppelklick weg
if not "%RC%"=="0" pause
exit /b %RC%
