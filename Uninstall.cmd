@echo off
rem Doble clic para desinstalar el motor de subtitulos.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup.ps1" -Uninstall
echo.
pause
