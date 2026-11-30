@echo off
rem Ouvre un terminal sur le serveur (journal du labo : journalctl -u labo-dt -f ; quitter : exit)
setlocal
call "%~dp0_commun.bat" || (pause & exit /b 1)
%SSH%
