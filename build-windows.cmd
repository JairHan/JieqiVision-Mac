@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-windows.ps1" %*
set "BUILD_EXIT=%ERRORLEVEL%"
echo.
if not "%BUILD_EXIT%"=="0" (
    echo Build failed with exit code %BUILD_EXIT%.
) else (
    echo Build finished successfully.
)

rem Double-clicking this file opens a new console. Keep it open unless the
rem caller explicitly disables the prompt (useful for terminals and CI).
if not defined JIEQI_NO_PAUSE (
    echo %cmdcmdline% | find /i "%~f0" >nul
    if not errorlevel 1 pause
)
endlocal & exit /b %BUILD_EXIT%
