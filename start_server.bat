@echo off
title NAVIX Assistive Navigation Server
echo ====================================================
echo   NAVIX Assistive Navigation System - Local Server
echo ====================================================
echo Starting HTTP server on http://localhost:8000 ...
echo (This enables full Chrome & Edge Voice Recognition)
echo.
python -m http.server 8000
pause
