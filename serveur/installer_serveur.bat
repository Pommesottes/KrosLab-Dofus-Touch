@echo off
rem Installe le labo sur le serveur : envoie le code (dernier commit, sans save\), le cache et les donnees,
rem puis lance serveur/installer.sh (Node, service, Tailscale Funnel). Peut etre relance sans risque.
setlocal
cd /d "%~dp0.."
call "%~dp0_commun.bat" || (pause & exit /b 1)

echo.
echo == Connexion a %SERVEUR%
%SSH% "echo ok" || (echo Connexion impossible : verifie l'adresse dans serveur\config.bat et que l'instance tourne. & pause & exit /b 1)

call "%~dp0_envoyer_code.bat" || (pause & exit /b 1)

%SSH% "test -d ~/labo-dt/cache && test -d ~/labo-dt/donnees" && if not "%~1"=="--donnees" goto :installer
echo.
echo == Envoi du cache et des donnees (environ 900 Mo, une seule fois : compte plusieurs minutes)
"%SystemRoot%\System32\tar.exe" -czf "%TEMP%\labo-donnees.tgz" cache donnees || (echo Archive impossible. & pause & exit /b 1)
%SCP% "%TEMP%\labo-donnees.tgz" %SERVEUR%:/tmp/labo-donnees.tgz || (echo Envoi impossible. & pause & exit /b 1)
%SSH% "tar -xzf /tmp/labo-donnees.tgz -C ~/labo-dt && rm /tmp/labo-donnees.tgz"
del "%TEMP%\labo-donnees.tgz"

:installer
echo.
echo == Installation sur le serveur
ssh -t -i "%CLE%" -o StrictHostKeyChecking=accept-new -o IdentitiesOnly=yes %SERVEUR% "cd ~/labo-dt && sed -i 's/\r$//' serveur/installer.sh && bash serveur/installer.sh"
echo.
pause
