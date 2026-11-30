@rem Envoie le code du labo au serveur : le dernier commit, sans save\ (personnages, scenarios et etats du serveur gardes)
@git status --porcelain -- . ":(exclude)save" | findstr . >nul && (
  echo.
  echo Attention : des modifications ne sont pas commitees. Seul le dernier commit est envoye.
)
@echo.
@echo == Envoi du code (dernier commit)
@git archive --format=tar -o "%TEMP%\labo-code.tar" HEAD -- . ":(exclude)save" || (echo git introuvable ou dossier hors depot. & exit /b 1)
@%SCP% "%TEMP%\labo-code.tar" %SERVEUR%:/tmp/labo-code.tar || (echo Envoi impossible. & exit /b 1)
@%SSH% "mkdir -p ~/labo-dt && tar -xf /tmp/labo-code.tar -C ~/labo-dt && rm /tmp/labo-code.tar" || exit /b 1
@del "%TEMP%\labo-code.tar"
@exit /b 0
