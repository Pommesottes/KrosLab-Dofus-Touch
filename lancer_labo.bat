@echo off
chcp 65001 >nul
cd /d "%~dp0"
title KrosLab (serveur de developpement)
if not exist node_modules (
  if exist "..\DT Local\serveur\node_modules" (
    echo Reprise des dependances depuis DT Local...
    xcopy /e /i /q /y "..\DT Local\serveur\node_modules" node_modules >nul
  ) else (
    echo Installation des dependances...
    call npm install --no-audit --no-fund
  )
)
if not exist donnees\raw (
  echo Dossier donnees introuvable : le labo ne peut pas demarrer sans lui.
  pause
  exit /b 1
)
node server.js %*
echo.
echo Le labo s est arrete.
pause
