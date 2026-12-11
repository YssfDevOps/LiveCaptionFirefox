@echo off
rem Doble clic para instalar o actualizar el motor de subtitulos.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup.ps1" %*
echo.
pause
