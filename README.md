<p align="center"><img src="electron/icon.png" alt="Logo KrosLab" width="128"></p>

# KrosLab

**Prépare, joue et rejoue tes combats Dofus Touch, en local sur ton PC.**

**[Rejoindre le Discord](https://discord.gg/y8Z4JcatWh)** : aide à l'installation, bugs, idées et nouveautés.

KrosLab est un laboratoire de combat : tu choisis une carte, tu places les monstres et ton équipe, puis tu joues le combat dans le vrai client Dofus Touch. Un tour raté ? Recharge un état et essaie autre chose.

Tu peux aussi t'en servir pour **créer des combats inédits** et relever des défis hors du commun : les boss que tu veux réunis sur une même carte, un terrain modifié, des monstres renforcés, des règles choisies par toi.

![Un combat inédit en préparation : cinq boss de Frigost contre quatre personnages](images/preparation.jpg)

Le combat tourne entièrement sur ta machine : un serveur local émule le jeu, sans compte Ankama ni connexion à ses serveurs de jeu. Seuls les cartes et graphismes qui manquent au cache sont téléchargés chez Ankama.

## Préparer

- **Carte et terrain** : recherche d'une carte, murs, trous et sol à retoucher.
- **Préconfigurations** : plus de 100 donjons, tanières et salles de boss prêts à lancer.
- **Équipe** : ton personnage et jusqu'à 7 alliés que tu joues toi-même, comme en multi-compte.
- **Équipement** : objets, panoplies, exos, parchemins, emblèmes et armes légendaires. Import depuis DofusBook et DTStuff.
- **Monstres** : grade, profil d'IA, PV, PA, PM et résistances réglables.
- **Règles** : jusqu'à 6 défis, chrono des tours, ordre de jeu.
- **Ascension** : étages, familles, défis et score.

![Le bestiaire, pour choisir les monstres](images/bestiaire.jpg)

## Combattre

- **États sauvegardés** au début de chaque tour et après chaque action, à recharger quand tu veux.
- **Mécaniques de boss** : Comte Harebourg, Missiz Frizz, Klime, Nileza, Sylargh, Ul'Khan, Dark Vlad et d'autres.
- **Journal complet**, et modification des combattants en plein combat.
- **Aides de jeu** : case réellement touchée sous la confusion du Comte (π), raccourcis clavier, mode test.
- **Partage** d'un scénario par simple fichier.

![Un combat contre le Comte Harebourg](images/combat.jpg)

## Installer (Windows)

1. Lance `KrosLab-Setup-<version>.exe`. Les droits d'administrateur ne sont pas nécessaires.
2. Si Windows affiche « Windows a protégé votre ordinateur », clique sur **Informations complémentaires**, puis **Exécuter quand même** : l'installateur n'est pas signé.
3. Ouvre KrosLab. Le jeu se connecte tout seul, et le bouton **Aide** contient le mode d'emploi.

Pour mettre à jour, lance le nouvel installateur : tes scénarios et tes personnages, rangés dans `%APPDATA%\KrosLab`, sont conservés.

## Installer sans l'exécutable

Tu préfères ne pas lancer un `.exe` non signé ? Tu peux faire tourner KrosLab directement depuis son code, que tu peux lire ici avant :

1. Installe [Node.js](https://nodejs.org/fr/download) (version LTS), depuis son site officiel.
2. En haut de cette page, clique sur **Code**, puis **Download ZIP**, et décompresse le fichier.
3. Dans le dossier décompressé, ouvre un terminal (dans la barre d'adresse de l'Explorateur, tape `powershell` puis Entrée) et lance ces deux commandes, l'une après l'autre :

   ```
   npm.cmd install --omit=dev
   ```

   ```
   node server.js
   ```

4. Le labo s'ouvre dans ton navigateur, à l'adresse http://localhost:8090/labo. Laisse le terminal ouvert pendant que tu joues ; pour arrêter, ferme-le.

Les fois suivantes, seule la commande `node server.js` est nécessaire. Le premier chargement est plus long, car les cartes et les images sont téléchargées chez Ankama au fur et à mesure.

Tes scénarios et personnages sont dans le dossier `save`. Pour mettre à jour, télécharge le nouveau ZIP et copie ton dossier `save` dedans.

## Développer

Il faut Windows et Node.js. Le dossier `donnees/` est dans le dépôt ; `cache/` n'y est pas, le serveur le remplit chez Ankama au fil des besoins.

| Commande | Effet |
|---|---|
| `npm install` | installe les dépendances |
| `npm start` | lance le serveur et ouvre http://localhost:8090/labo |
| `npm run offline` | pareil, avec le cache seulement |
| `npm run app` | lance l'application Electron depuis les sources |
| `npm run installeur` | fabrique l'installateur dans `dist/` (`donnees/` et `cache/` requis) |
| `node tests/boss.js` | tests du moteur, sans serveur (aussi `hare`, `walls`, `sorts`, `invisible`, `defis`) |

| Fichier | Rôle |
|---|---|
| `server.js` | serveur local et protocole du jeu |
| `fight.js` | moteur de combat, IA et boss |
| `game.js` | personnages, statistiques et objets |
| `labo.js`, `labo/` | API et interface |
| `client/` | page du client de jeu et correctifs |
| `electron/` | application Windows |

## À savoir

- Le moteur reproduit les règles du jeu à partir de ses données, du client et de vidéos. Certaines valeurs sont estimées, comme les caractéristiques de monstres marquées « ≈ stats », et l'IA reste une imitation.

KrosLab est un outil de fans non officiel, sans lien avec Ankama. Dofus Touch est une marque d'Ankama.
