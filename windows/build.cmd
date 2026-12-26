@echo off
setlocal
for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VS=%%i"
if not defined VS exit /b 1
call "%VS%\VC\Auxiliary\Build\vcvars64.bat" || exit /b 1
set "JOBS=%JIEQI_BUILD_JOBS%"
if not defined JOBS set "JOBS=%NUMBER_OF_PROCESSORS%"
if not defined JOBS set "JOBS=6"
cd /d "%~dp0..\vendor"
set "SRC=..\res\source\src"
rem Match the 8 MiB search thread stack in thread_win32_osx.h for deep searches.
cl /nologo /MP%JOBS% /std:c++17 /O2 /EHsc /utf-8 /DNDEBUG /DUSE_POPCNT /Fe:PikaJieQi.exe %SRC%\*.cpp %SRC%\nnue\evaluate_nnue.cpp %SRC%\nnue\features\half_ka_v2_hm.cpp %SRC%\compression\zip.cpp advapi32.lib /link /STACK:8388608 || exit /b 1
cl /nologo /std:c++17 /O2 /EHsc /utf-8 /LD ..\windows\reader.cpp /Fe:reader.dll
