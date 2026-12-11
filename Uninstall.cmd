@echo off
rem Double-click to uninstall the captions engine.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup.ps1" -Uninstall
echo.
pause
