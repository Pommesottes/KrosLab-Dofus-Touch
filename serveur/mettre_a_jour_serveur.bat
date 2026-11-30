@echo off
rem Met le serveur a jour avec le dernier commit, puis redemarre le labo (un combat en cours sur le serveur est coupe).
rem " mettre_a_jour_serveur.bat --donnees " renvoie aussi le cache et les donnees.
setlocal
cd /d "%~dp0.."
call "%~dp0_commun.bat" || (pause & exit /b 1)
if "%~1"=="--donnees" (call "%~dp0installer_serveur.bat" --donnees & exit /b)
call "%~dp0_envoyer_code.bat" || (pause & exit /b 1)
echo.
echo == Redemarrage du labo
%SSH% "cd ~/labo-dt && npm install --omit=dev --no-audit --no-fund --loglevel=error && sudo systemctl restart labo-dt && sleep 3 && systemctl is-active labo-dt && node serveur/codes.js"
echo.
pause
