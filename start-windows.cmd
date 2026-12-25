@echo off
setlocal
cd /d "%~dp0"
if not exist vendor\www\index.html goto prepare
if not exist vendor\venv\Scripts\pythonw.exe goto prepare
if not exist vendor\PikaJieQi.exe goto prepare
if not exist vendor\reader.dll goto prepare
if not exist vendor\engines\Latest\PikafishNext.exe goto prepare
goto launch
:prepare
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-windows.ps1" -SourceOnly
if errorlevel 1 (
    pause
    exit /b 1
)
:launch
start "" "vendor\venv\Scripts\pythonw.exe" "windows\app.py"
