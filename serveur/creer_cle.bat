@echo off
rem Cree la cle SSH qui ouvre le serveur (une seule fois) et copie sa partie publique dans le presse-papiers,
rem a coller chez Oracle a la creation de l'instance (" Coller les cles publiques ").
set "CLE=%USERPROFILE%\.ssh\labo_oracle"
if not exist "%USERPROFILE%\.ssh" mkdir "%USERPROFILE%\.ssh"
if exist "%CLE%" (
  echo La cle existe deja : %CLE%
) else (
  ssh-keygen -t ed25519 -f "%CLE%" -N "" -C "labo-dt" || (echo ssh-keygen introuvable : installe le client OpenSSH de Windows. & pause & exit /b 1)
)
type "%CLE%.pub" | clip
echo.
echo Cle publique copiee dans le presse-papiers :
type "%CLE%.pub"
echo.
echo Colle-la chez Oracle a la creation de l'instance (section " Ajouter des cles SSH " ^> " Coller les cles publiques ").
echo Garde le fichier %CLE% pour toi : c'est lui qui ouvre le serveur.
pause
