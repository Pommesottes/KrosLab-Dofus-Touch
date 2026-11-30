@rem Reglages communs aux scripts du serveur : adresse du serveur et cle SSH (serveur\config.bat, cree au premier lancement)
@set "CLE=%USERPROFILE%\.ssh\labo_oracle"
@if not exist "%CLE%" (
  echo Cle SSH introuvable : lance d'abord serveur\creer_cle.bat
  exit /b 1
)
@if exist "%~dp0config.bat" goto :charge
@echo.
@set /p IP=Adresse IP publique du serveur (page de l'instance chez Oracle) :
@if "%IP%"=="" exit /b 1
@set /p UTIL=Nom d'utilisateur [ubuntu] :
@if "%UTIL%"=="" set "UTIL=ubuntu"
@> "%~dp0config.bat" echo @set "SERVEUR=%UTIL%@%IP%"
@echo Enregistre dans serveur\config.bat (a modifier si l'adresse change).
:charge
@call "%~dp0config.bat"
@set SSH=ssh -i "%CLE%" -o StrictHostKeyChecking=accept-new -o IdentitiesOnly=yes -o ServerAliveInterval=30 %SERVEUR%
@set SCP=scp -i "%CLE%" -o StrictHostKeyChecking=accept-new -o IdentitiesOnly=yes
@exit /b 0
