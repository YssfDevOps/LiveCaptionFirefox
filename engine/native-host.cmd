@echo off
rem Firefox lanza este archivo cuando el add-on activa los subtítulos.
cd /d "%~dp0"
".venv\Scripts\python.exe" -m livecaptions
