@echo off
title HerdGuard Server
cd /d "%~dp0"
set "PY_EXE=C:\Users\Yashas P\AppData\Local\Python\bin\python.exe"
if not exist "%PY_EXE%" set "PY_EXE=python"

echo Starting HerdGuard on http://127.0.0.1:8080 ...
start "" http://127.0.0.1:8080
"%PY_EXE%" server.py
if errorlevel 1 (
    echo.
    echo HerdGuard stopped with an error. Press any key to close.
    pause >nul
)
