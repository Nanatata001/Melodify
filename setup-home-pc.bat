@echo off
rem Double-click on a new Windows PC to install Melodify (Python venv, CUDA/CPU PyTorch, Demucs, web build).
chcp 65001 >nul
cd /d "%~dp0"
title Melodify Setup
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup-home-pc.ps1" %*
echo.
pause
