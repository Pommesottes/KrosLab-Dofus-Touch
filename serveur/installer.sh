#!/usr/bin/env bash
# Labo DT : installation sur un serveur Linux (Ubuntu, testé pour Oracle Cloud Always Free, ARM ou AMD).
# Lancé par serveur\installer_serveur.bat depuis le PC, dans le dossier du labo (~/labo-dt). Peut être relancé sans risque.
#  - Node.js 24, dépendances npm
#  - service systemd « labo-dt » : démarre avec la machine, redémarre en cas d'arrêt
#  - Tailscale Funnel : adresse https publique fixe (*.ts.net), sans ouvrir de port ni payer de domaine
set -euo pipefail
cd "$(dirname "$0")/.."
DIR="$(pwd)"
ME="$(id -un)"
say() { printf '\n\033[1;33m== %s\033[0m\n' "$*"; }

say "Paquets de base et mises à jour de sécurité automatiques"
sudo apt-get update -qq
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl ca-certificates tar gzip unattended-upgrades fail2ban >/dev/null
echo 'APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";' | sudo tee /etc/apt/apt.conf.d/20auto-upgrades >/dev/null
sudo systemctl enable --now unattended-upgrades fail2ban >/dev/null 2>&1 || true

say "SSH : clé obligatoire, pas de mot de passe ni de connexion root"
sudo tee /etc/ssh/sshd_config.d/90-labo.conf >/dev/null <<'EOF2'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
EOF2
sudo sshd -t && (sudo systemctl reload ssh 2>/dev/null || sudo systemctl reload sshd 2>/dev/null || true)

# Petite machine (1 Go de mémoire) : un fichier d'échange évite les arrêts faute de mémoire
if [ "$(awk '/MemTotal/ {print $2}' /proc/meminfo)" -lt 2000000 ] && ! swapon --show | grep -q /swapfile; then
  say "Fichier d'échange de 2 Go (machine à 1 Go de mémoire)"
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile >/dev/null && sudo swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  say "Node.js 24"
  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash - >/dev/null
  sudo apt-get install -y -qq nodejs >/dev/null
fi
echo "Node $(node -v)"

# Sauvegardes (codes d'accès, personnages, scénarios) lisibles par toi seul
mkdir -p save && chmod 700 save
say "Dépendances du labo"
npm install --omit=dev --no-audit --no-fund --loglevel=error

if [ ! -d cache ] || [ ! -d donnees ]; then
  echo "ATTENTION : cache/ ou donnees/ manquent. Relance installer_serveur.bat sur le PC pour les envoyer."
fi

say "Service labo-dt (démarre avec la machine)"
sudo tee /etc/systemd/system/labo-dt.service >/dev/null <<EOF
[Unit]
Description=Labo de combat Dofus Touch
After=network-online.target
Wants=network-online.target

[Service]
User=$ME
WorkingDirectory=$DIR
# Mode serveur : personne n'est « local », tout le monde entre par un code ; le labo n'écoute que 127.0.0.1 (Funnel s'y connecte)
Environment=LABO_SERVEUR=1
ExecStart=$(command -v node) server.js --sans-navigateur
Restart=always
RestartSec=3
UMask=0077
# Cloisonnement : même compromis, le labo ne peut ni devenir root (sudo), ni modifier le système
NoNewPrivileges=true
ProtectSystem=full
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
LockPersonality=true
RestrictRealtime=true
RestrictNamespaces=true

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable labo-dt >/dev/null 2>&1
sudo systemctl restart labo-dt
sleep 3
systemctl is-active --quiet labo-dt && echo "Labo lancé." || { echo "Le labo ne démarre pas :"; sudo journalctl -u labo-dt -n 30 --no-pager; exit 1; }

say "Tailscale"
command -v tailscale >/dev/null || curl -fsSL https://tailscale.com/install.sh | sh
if ! tailscale status >/dev/null 2>&1; then
  echo "Connecte cette machine à ton compte Tailscale : ouvre le lien qui va s'afficher, puis reviens ici."
  sudo tailscale up --hostname=labo-dt
fi
sudo tailscale set --operator="$ME"

say "Funnel (accès depuis Internet)"
echo "La première fois, Tailscale peut afficher un lien pour autoriser Funnel : ouvre-le et accepte, la commande continue toute seule."
tailscale funnel --bg 8090

URL="https://$(tailscale status --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).Self.DNSName.replace(/\.$/,"")))')"
CODES="$(node serveur/codes.js)"
say "Terminé"
echo "Lien du labo : $URL/labo"
echo "$CODES"
echo "Entre avec le code administrateur pour retrouver ton labo et le bouton Partager."
