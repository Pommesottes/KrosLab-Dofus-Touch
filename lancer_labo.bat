@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Labo de combat Dofus Touch
if not exist node_modules (
  if exist "..\DT Local\serveur\node_modules" (
    echo Reprise des dependances depuis DT Local...
    xcopy /e /i /q /y "..\DT Local\serveur\node_modules" node_modules >nul
  ) else (
    echo Installation des dependances...
    call npm install --no-audit --no-fund
  )
)
rem ouvre le labo dans le navigateur des que le serveur est pret
start "" cmd /c "timeout /t 4 /nobreak >nul & start http://localhost:8090/labo"
node server.js %*
echo.
echo Le labo s est arrete.
pause
