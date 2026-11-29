# Labo de combat Dofus Touch

Mise à jour : 5 novembre 2026, fin de la session Claude Desktop.

## Préférences de l'utilisateur
- Réponses en français, directes et concises, sans remplissage ni liste d'options inutile.
- « continuons », « on continue » ou « poursuis » veut dire : avancer seul sur la suite logique, puis faire un bilan court.
- Il teste lui-même en jeu et signale ce qui ne va pas. Exemple : « la mécanique du Comte Harebourg avec les π n'est pas opérationnelle ».

## Objectif
Un outil local pour **préparer et rejouer des combats Dofus Touch**. Tout se fait sur une seule page, http://localhost:8090/labo.

**Préparer**
- Choisir une carte et retoucher le terrain : murs, trous, sol.
- Placer les monstres (grade, profil d'IA) et l'équipe : son personnage + jusqu'à 7 alliés joués tour par tour, comme en multi-compte.
- Régler l'équipement et les caractéristiques de chaque membre. Les objets sont retouchables pour coller à un stuff des serveurs classiques : lignes, exos, malus, dégâts et zone d'arme.
- Choisir les défis (6 au maximum) et le chrono des tours (ou sans chrono).

**Combattre**
- Le vrai client Dofus Touch tourne dans la page et se connecte tout seul.
- Sauvegardes d'état façon TAS, au début de chaque tour et après chaque action, rechargeables à tout moment.
- Journal du combat et édition des combattants en plein combat.

**Exclu volontairement**
- L'apparence réelle des équipements : les données n'ont pas de lien objet → skin.
- Le jeu en ligne et les serveurs Ankama. Tout tourne en local : le serveur émule le protocole et sert le client officiel, mis en cache.

## Architecture
Les fichiers sont à la racine de `dossier du projet`. Node.js, dépendances `primus` et `ws`.

| Fichier / dossier | Rôle |
|---|---|
| `server.js` | Serveur HTTP + Primus (messages JSON du protocole Dofus Touch), port 8090. Proxy et cache des assets, des données et du client Ankama (`cache/`). Faux compte local. Recharge `game.js`/`fight.js` à chaud (fs.watch). Recharge `labo.js` quand sa date de modification change. Journal dans `labo.log`, vidé à chaque démarrage. `--offline` : uniquement le cache. Au premier lancement, recopie `cache`, `data/raw` et `save` depuis `..\DT Local` s'il existe. |
| `game.js` | Logique hors combat : personnages (`save/personnages.json`), stats (`statsMessage`), objets (`itemLines`, `labWeapon`, `labEquipBonus`), sorts, cartes. Côté labo : `selectCharacter`, `applySelf`, `startLabFight`, `makeAlly`, `labRestore`, `labPreview`. Sauvegardes d'état sur disque dans `save/labo/_etats.json` (écrites toutes les 5 s, 200 par personnage). Gère `restart.flag` (voir plus bas). Recharge `fight.js` en même temps que lui. |
| `fight.js` | Le moteur de combat (≈ 150 ko, voir le détail plus bas). |
| `labo.js` | API REST `/labo/api/...` : `status`, `maps`, `map/:id`, `monsters`, `breeds`, `presets` (q), `succes` (monsters), `slots`, `items` (q, pos, ids), `item/:gid`, `statkeys`, `preview`, `challenges`, `scenarios`, `launch`, `states` (GET : liste + journal + combattants ; `save`, `clear`, `edit`, `:id/load`). `build()` valide le scénario ; `clean()` le nettoie avant de l'enregistrer (`save/labo/`). |
| `labo/` | Interface : `index.html`, `labo.css`, `labo.js` (front). Deux modes, Préparer et Combat ; le jeu tourne dans une iframe. Panneau de combat : onglets États / Journal / Combattants. |
| `client/` | Page du client Dofus Touch (`index.html`) et correctifs (`fixes.js`, `fixes.css`). `labo-auto.js` est le pilote automatique, chargé avec `?labo=1` : connexion, choix du serveur et du personnage, `postMessage` vers la page. |
| `donnees/raw/fr/*.json` | Données du jeu en français : Spells, SpellLevels, Monsters, Items, SpellBombs, SpellStates… |
| `cache/` | Assets, cartes, `client/script.js` (client officiel patché à la volée) et `data/map/*.json` (classes de données téléchargées, dont SpellEffects). |
| `save/` | Personnages, scénarios et états du labo. |
| `outils/papycha/` | Scripts qui ont produit `donnees/presets_donjons.json` : 1 liste les fiches de papycha.fr, 2 lit leurs salles, 3 construit les préconfigurations. |
| `tests/` | Tests hors jeu du moteur, sans serveur (voir « Lancer et tester »). |
| `experience.json` | Paliers d'XP. |
| `lancer_labo.bat` | Installe ou recopie `node_modules`, ouvre le navigateur, lance `node server.js`. |
| `LISEZMOI.txt` | Mode d'emploi pour l'utilisateur. |

### fight.js : repères
- **Combattants** : `characterFighter`, statistiques tacle, fuite, esquive et retrait. Alliés jouables via `SlaveSwitchContextMessage` (`slaveSwitch`, `allyStats`, `refreshAlly`, `controlled`).
- **Tours** : `startTurn` (async), `playTurn`, `endTurn`, `snapshot` (400 états en mémoire), `exports.restore`, `exports.labEdit`.
- **Sorts** : `castSpell` → `applyEffect` → `addBuff`.
  - Effets immédiats et effets à durée.
  - Masques de cible complets dans `targetsFor` : `a`/`A`, `c`/`C`, `E#`, `*E#`, `F#`…
  - Zones dans `zoneCells`.
  - Sous-sorts : `castSub` (profondeur ≤ 14).
  - Déclencheurs : `fireTriggers` et `trigToken`, mêmes codes que le client (`verifyEffectTrigger`). `damageEvent` et `withCtx` décrivent le coup en cours (arme, glyphe, piège, début ou fin de tour).
  - Effets à retardement (`e.delay`) : buff `delayed`, décompté au début des tours du lanceur (`delayedEffects`).
  - `DIRECT_EFFECTS` : effets appliqués tout de suite même si les données leur donnent une durée.
- **Mécaniques** :
  - dégâts et soins : `computeDamage`, `loseLife` (érosion, renvoi, interception, bouclier…), `gainLife` ;
  - poussée : `pushTarget` (dommages de poussée) ;
  - marques : `addMark` (glyphes, pièges) ;
  - Roublard : `explodeBomb`, `updateWalls` (murs de bombes) ;
  - Pandawa : `carry` / `throwCarried` ;
  - `revive` ; `makeControllable` (effet 2027).
- **Défis** : `CHALLENGES` (29 défis), fonctions `chStart`…`chKill`.
- **IA des monstres** (inspirée d'Araknemu) : `simulate`, `AI_RATE`, `bestCast`, `aiGenerators`, `aiPlan`, `monsterTurn`. Profils : agressif, tactique, soutien, frappe-puis-fuit, bloqueur, immobile.
- **Boss** : bloc `MÉCANIQUES DE BOSS` (`BOSSES`, `bossStart`, `bossTurnStart`, `bossOnPush`, `bossOnHit`, `bossOnKill`) et Harebourg (`hareTurnStart`, `hareMove`, `rotateCell`, `hareRapprochement`).
- **Exports pour les tests** : `_monsterTurn`, `_aiProfile`, `_zoneCells`, `_updateWalls`, `_glyphsAtTurnStart`, `_moveFighter`, `_endTurn`, `_pushTarget`, `_applyEffect`, `_explodeBomb`, `_spellPushDir`, `_targetsFor`, `_trigMatches`, `_delayedEffects`, `_zoneEfficiency`, `_castSub`, `_canCast`, `_fireTriggers`, `_startOfTurn`, `_gainLife`, `_removePoints`, `_teleport`, `_boss`.

## Décisions déjà prises (à ne pas remettre en cause sans raison)
- **Origine des monstres.** Un logo marque ceux qui ne sont pas classiques, d'après leur super-race (`originOf` dans `labo.js`) : Dédale (51, 53, 57, race 269), raid (45), Ascension (27, race 148). Les classiques passent en premier dans la recherche. Plusieurs monstres portent le même nom : le Comte Harebourg 4468 est une version Dédale, sans mécanique, le classique est le 3416.
- **Préconfigurations de donjon.** `donnees/presets_donjons.json` (hors Git, 99 entrées) : salle du boss d'après Papycha (lu le 7 novembre 2026, liste « Monstres présents » de la salle qui contient un boss). Carte : l'ordre de `Dungeons.mapIds` n'est pas celui des salles ; `MapPositions.nameId` nomme les salles (« Première salle », « Salle de Klime », « Sortie »). On prend la salle au nom d'un boss du scénario (partie après le tiret), sinon une salle finale nommée ou « Salle du/de … », sinon le plus grand numéro ; jamais Sortie, Entrée, Annexe. Absent de Papycha : boss (nom le plus proche du donjon) et 3 compagnons estimés (monstres du donjon, mot commun avec le boss puis niveau proche). Comte Harebourg : une entrée par variante (avec Klime, Frizz, Nileza, Sylargh). Cœur élémentaire : une entrée par âme, toutes sur la carte de la fiche Papycha (les quatre donjons ont la même sous-zone). Retours du document de tests appliqués par `outils/papycha/4_corrections.js` (à relancer après `3_presets.js`) : compagnons des boss, tanières à un seul monstre, Kralamoure seul, Blop Multicolore avec les 4 royaux, Donjon des Blops en 4 variantes, carte de la Tanière Givrefoux (59516162, choisie à l'œil, à confirmer). Non repris : Mucane et Ul'Khan (Ascension), Chouque, Cratère Minus, Tanière de l'Arakne (cartes inconnues). Catégorie (`kind`, `listPresets`) : `Dungeons.dungeonType` d'abord (1 donjon, 4 tanière, 2 raid, 5 paliers du Dédale), sinon origine du boss. La Pyramide du Roi Skaille reste un donjon même si ses monstres viennent de l'île de l'Ascension. Aucune salle d'Ascension (Mucane, Ul'Khan) ni du Dédale dans la liste : pas de carte connue. Étiquette et filtres (Tout, Donjons, Tanières, Raids…) en haut de la liste, seulement pour les catégories présentes. Dans Préparer, onglet Carte : la préconfiguration choisit la carte, met les monstres au grade max, place le personnage puis lance le placement automatique.
- **Succès de donjon.** Ce sont les défis de la catégorie 3 de `Challenge.json` (339, ex. « Comte Harebourg (Duo) » = 257) ; le critère du succès (`EH>263`) renvoie à ce défi. `achievementRule` (fight.js) lit la règle dans le nom : défi classique entre parenthèses (Statue, Versatile…, suivi par le même code via `track`), Duo (2 personnages, N tours au plus), Chrono (moins de N tours), Premier, Dernier, Sans se presser, ou combiné (« Harebourg et Klime » : gagner). Non gérés (grisés dans Préparer) : Insaisissable, Liberté, Rapide et furieux, Planté dans le sol, Statique, Contamination, A bras le corps. 4 succès au plus par scénario (`achievements`), proposés d'après les monstres (`succes?monsters=`). Le client les affiche comme des défis.
- **Équipement.** Les données de Touch donnent `itemSetIds` (tableau), pas `itemSetId` : `setOf(it)` (game.js). Avant ce correctif, aucun bonus de panoplie n'était appliqué. `labValidate` : un objet n'est porté que si son niveau ≤ celui du personnage, sans doublon (anneau de panoplie, Dofus, trophée), et si ses conditions sont remplies (`CS>20`… : CS/CA/CI/CC/CV/CW total, minuscules = base, CP/CM PA/PM, PL niveau, PG classe ; autres codes ignorés) ; recalcul jusqu'à stabilité ; refus listés dans l'aperçu. Emblèmes de maîtrise (sur-type 51) dans les emplacements de Dofus ; arme légendaire (sur-type 23) dans l'emplacement 30 propre au labo, non envoyé au client. Parchemins jusqu'à 150. Exos +1 PA/PM/PO/Invocation dans l'éditeur d'objet. Effets de sort d'équipement (281 à 294, 2822) : `labSpellMods` → `c.labSpellMods`, envoyés au client (`spellModifications`, types 1 à 13) et appliqués par `effLevel` (`f.itemMods`) ; 283/293 en buff `spellBoost`, 2822 lancé au début du combat (Dofus Tâcheté : sort 8959, effets 2909/2915 = déplacements occasionnés/subis +1, `carac.pushForce` et `moveResist`).
- **Sorts communs** (type 21) donnés à toutes les classes : Flamiche, Boomerang perfide, Marteau de Moon, Cawotte, Libération, Foudroiement, Maîtrise d'Arme (`COMMON_SPELLS`). Barre de sorts sur 30 emplacements. `SpellChangeRequestMessage` : niveau choisi dans le grimoire, gardé dans `c.spellGrades` ; le « − » ne demande plus le pack élite (correctif de `server.js`).
- **Caractéristiques des monstres.** Absentes des données Touch. `donnees/stats_monstres.json` (téléchargé de api.dofusdb.fr le 7 novembre 2026, probablement Dofus PC, hors Git) les donne par grade avec leur fiabilité : `exact` (même nom, niveaux et PV), `nom` (mêmes niveaux, PV différents), `niveau` (autre niveau, ramené au niveau de Touch si l'écart dépasse 10 %). Sans correspondance : 3,3 × le niveau, 5,8 × jusqu'au niveau 50. Un logo « ≈ stats » signale `niveau` et les estimations. Les bombes prennent les caractéristiques de leur lanceur.
- **Sorts classiques uniquement, pour l'instant.** Les versions de la fonctionnalité Dédale (« - Novice », « - Expert », « - Maître α/β », monstres β) sont exclues : ne pas s'y référer, leurs effets diffèrent. La référence, c'est `breedSpellsId` de la classe (`donnees/raw/fr/Breeds.json`).
- **Le moteur suit les données du jeu.** Les effets sont lus dans SpellLevels. Les effets `isPreview` servent seulement à l'infobulle et ne sont jamais appliqués. Une durée de -1 veut dire permanent.
- **Cibles figées au lancement d'un sort.** Les cibles sont calculées au début du sort (`_targets`), sinon les combos partent en cascade. `_targets` est retiré avant d'être stocké dans un buff, sinon les sauvegardes JSON cassent.
- **Un masque qui ne contient que `C`** s'applique au lanceur, où qu'il soit.
- **Messages enrichis par le proxy d'Ankama.** Le client attend des champs absents du protocole : `fighters` dans la liste des tours (sinon la frise reste vide), `_scriptParams` dans les lancers de sort (animations, tirés de `scriptParams` dans `Spells.json`).
- **Déplaçable ou téléportable** : `UNMOVABLE` (6, 97, 157) pour les poussées, `UNTELEPORTABLE` (6, 7, 97) pour les téléportations et échanges, comme le client. L'état 7 (Pesanteur) n'empêche pas la poussée.
- **Dommages** : `computeDamage` ajoute les dommages fixes, ceux de l'élément (`elemDamages`, effets 422 à 430) et les dommages critiques (`critDamage`).
- **Réduction de zone** : `zoneEfficiency`, comme `getShapeEfficiency` du client. 10 % par case sur 4 cases par défaut, précisé par la zone (`C5,1,20`). Appliquée après les caractéristiques et avant le combo.
- **`DT` n'est pas un déclencheur** : pour le client, c'est un effet direct, comme `I`.
- **Masques de cible** : mêmes règles que le client (`verifySpellEffectMask`). `a` inclut le lanceur s'il est dans la zone, `g` l'exclut ; `P`/`p` = lié ou non par invocation.
- **Poussées et attirances de sort** : comme le client (`_pullPushEffects`), dans `spellPushDir`. Référence : case visée pour les zones à taille minimale, sinon lanceur ; cible au centre : lanceur. `diceSide` n'est pas un dé mais un mode (1 à 4). Diagonale exacte : 2 de force par case ; sinon axe le plus proche.
- **IA façon Araknemu.** Chaque lancer possible est simulé puis noté selon le profil du monstre. « Ramener un allié mort » passe en premier. Les ennemis invisibles sont ignorés.
- **Rechargement d'un état** : il passe d'abord par le mode hors combat. Ordre : `labRestore` → CurrentMap → MapInformationsRequest → `fight.restore`. Ensuite :
  - le message de reprise doit contenir `spellCasts: []` et `slavesInfo: []`, sinon le client plante (`_restoreSpellInfos`) ;
  - `TurnResume` est envoyé 1,5 s plus tard, sinon le joueur ne peut plus agir.
- **Alliés = invocations contrôlables pour le client** (`SlaveSwitchContextMessage`). La barre de sorts vise le personnage principal (`entityType 0`).
- **Boss** :
  - leurs mécaniques passives **sont dans les données**, dans des sorts qui n'appartiennent à aucun monstre, sans lien officiel monstre → passif (260 sorts candidats : `Spells` non possédés, non référencés, avec effets permanents ou déclencheurs). `BOSS_PASSIVES` et `GLOURS_PASSIVES` les lancent au début du combat : Galuchat 3485 (Klime), Congère 3517 (Frizz), Cohobation 3545 (Nileza), Chambranle 3606 (Sylargh), Gloursongeur 2511, 8285, 9617 (Glourséleste, un par version), Légende élémentaire 6140 (âmes du Cœur élémentaire), Corruption Végétale 6112 (Damadrya), Canalisation Magique 10833 (Belladone Exaltée), Masque de circonstance 4208 (Mucane), Démonstration de force 4254 (Ul'Khan : Shushus aux tours 1 à 3, Offrande et prise de contrôle des Shushbouls), Végétation indomptable 10561 niveau 1 sur chaque monstre de la salle de Belladone. Flamme éternelle 9219 pour Dark Vlad (le compteur de coups repart à zéro à chaque tour, d'après Papycha : 10 coups dans le même tour). `SUMMON_PASSIVES` fait de même pour une invocation (Transmutations des cœurs). Le Dojo du Vent n'a pas de racine : invulnérabilité et jauges posées dans `bossStart`, le reste passe par les sorts des monstres. Regarder **tous les niveaux** d'un sort : le premier et le dernier peuvent n'avoir rien à voir (Transmutation) ;
  - **le Comte Harebourg** reste codé à la main d'après ses sorts passifs, dont la racine est Carillon 3642 : Bon vieux temps 3644 (glyphe), Comtoise 3646 (confusion selon le % de vie), Pendultimatum 3643, Alternance 3647, Mi-temps 3648, Gousset 3657, Fuseau 3649, Rapprochement 4346. La parité des tours (pair : Gousset, impair : Fuseau) est confirmée par Papycha ;
  - l'invulnérabilité est l'état 56 (déjà géré par les dégâts et l'IA), avec `b.boss = true` pour qu'un désenvoûtement (132) ne la retire pas ;
  - une vulnérabilité dure jusqu'au début du prochain tour du joueur qui l'a déclenchée (`vulnUntil`). L'effet 952 sur l'état 56 passe par `makeVulnerable` ;
  - Klime fait exception : le passif dit « poussé sans dégâts », les guides « un allié poussé contre lui », et Papycha précise que pousser Klime ne marche pas. `bossOnPush` suit les guides, à partir du tour 3 (retardement de 2 dans Galuchat) ;
  - sources, par ordre de confiance : les données, le client, Papycha (dédié à Touch), Atlas, puis DPLN (plateforme non indiquée, il contredit parfois les données).
- **Murs de bombes.** Le client dessine une marque d'après la zone de son effet. `markType 3` a donc besoin d'un `effectId` dont la zone est une liste de cases (Z ou ;), d'où `wallEffect()`. Avec `effectId 0`, le client plante.
- **Batterie de tests à la fin.** L'utilisateur veut une batterie de tests en jeu une fois la majorité des tâches faites : ne pas tester chaque ajout en jeu d'ici là, sauf besoin pour comprendre un bug.
- **Prise de contrôle (2027).** L'invocation est marquée `controllable` et non `isPlayer`, pour ne pas casser les 19 endroits qui supposent un `character`.
- **Déroulé retenu.** Chaque état garde son `parent` ; `s.labHead` pointe sur le dernier état joué ou rechargé (remis à `null` au lancement d'un combat). Le filtre « Déroulé retenu » remonte la chaîne depuis `head` : les branches abandonnées après un rechargement n'y sont pas. `states/keep` (bouton « Garder », un nom) épingle la chaîne et l'ajoute aux `replays`, choisis ensuite dans `#replayPick`. `trimStates` (fight.js) coupe les plus anciens états non épinglés (400 en mémoire, 200 sur disque) : un état épinglé n'est jamais supprimé.
- **Sauvegarde et chargement rapides.** F2 et F4 par défaut (actions `quickSave` / `quickLoad`, réglables dans l'onglet Raccourcis). Le jeu envoie `postMessage({labo})` à la page, qui appelle `states/save` (« Sauvegarde rapide », épinglée) ou recharge le premier état épinglé. Les réglages enregistrés reçoivent les touches par défaut des actions ajoutées depuis (`bindings()`).
- **Dommages indirects** (Dofus Ébène et autres) : effets d'objet de caractéristique 0 lus par `EXTRA_STATS` (game.js, 3031 à 3037). En combat, `loseLife` applique `carac.indirectPct` de l'auteur (ou de son invocateur) et `carac.indirectResist` de la cible quand le coup vient d'un glyphe, d'un piège ou d'un début/fin de tour (`ctx.glyph`, `ctx.trap`, `ctx.phase`).
- **Emblèmes** : emplacements 31 et 32 propres au labo (sur-type 51), plus dans ceux des Dofus (qui n'acceptent que le sur-type 13). Les emplacements ≥ 30 ne sont pas envoyés au client.
- **Rien en ligne côté navigateur.** `server.js` réécrit les URL du CDN d'Ankama dans `/build/styles-native.css` (images de l'interface servies depuis le cache) et neutralise le ping FingerprintJS (`__fpjs_d_m`). Le serveur ne va chercher chez Ankama que ce qui manque au cache, et rien avec `--offline`. Restent des liens (site, Discord, boutique) chargés seulement si on clique dessus.
- **Cases de placement du jeu.** Elles sont dans chaque carte : bit 8 de `cells[i].l` = case rouge (équipe du joueur), bit 16 = case bleue (monstres) ; `l` vaut 75 ou 83 sur ces cases. L'API `map/:id` les renvoie (`red`, `blue`), Préparer les colore. Placement automatique et préconfigurations : ton équipe sur les rouges, les monstres au hasard sur les bleues (comme le jeu), puis l'ancienne méthode pour ceux qui restent. En combat, `positionsForChallengers` = cases du scénario + cases rouges libres : le joueur peut se replacer pendant la phase de placement. Combat hors labo : rouges et bleues de la carte, sinon `placementCells`.
- **Apparence des équipements : impossible** pour coiffe, cape, bouclier. `appearanceId` vaut 0 pour tous les objets de Touch sauf les familiers (et quelques types proches), DofusDB aussi, et le client n'a aucune table objet → skin (revérifié le 27 novembre 2026). Familiers et montiliers : **impossible aussi** (vérifié le 29 novembre 2026). Leur `appearanceId` est une peau (`skins/684.json` existe chez Ankama), mais aucune source (Touch, classe Appearances d'Ankama : 130 entrées sans familier, DofusDB) ne donne l'os sur lequel la poser ; un essai d'acteurs sur la carte n'a rien donné de lisible. `Mounts.json` ne décrit que des dragodindes, pas les montiliers.
- **Zones = copie du client** (27 novembre 2026). `zoneCells` reprend la table `w` de `getSpellEffectZone` (fonctions de forme, direction lanceur → cible par signe des deux axes, taille 1 par défaut comme `parseZone`, taille minimale en 2e paramètre pour X T C Q + # - U R). `U` = demi-cercle tourné vers le lanceur (Dagues Boomerang), `-` = ligne perpendiculaire (Espingole), `l` = une case. Seuls `D` (damier) et `B` (= G) restent à nous. Lanceur sur la case visée : les formes orientées se réduisent au centre, comme le client.
- **Glyphe-aura (1091)** (Glyphe d'Escapade, glyphes de Damadrya) : `updateAuras`, appelé en fin de séquence ; les effets valent tant qu'on est dedans (buffs marqués `aura`), retirés en sortant. Pas déclenché en début de tour ni par Téléglyphe.
- **Glyphe de fin de tour (402)** : ce qu'il donne est décompté au tour de celui qui l'a reçu (`b.tickTarget`), pas de l'auteur du glyphe (sinon l'état 152 de Klime tombait avant la vague de mort de Carcassetagne).
- **Pièges déclenchés** : le retrait du dessin part dans la séquence du déclenchement (`fireMark(…, unmark)`), sinon le client le gardait (pièges glacials de Frizz).
- **Dommages de poussée** : `damageEvent.push` ; ils ne déclenchent ni `DM` ni `DR` (échange de Nileza).
- **Relance initiale** (`initialCooldown`) gérée par `cooldownLeft`, réduite par l'effet 1036 (`initialCut`). L'effet 1036 envoie au client la relance restante (le client fait `forceCooldown(value)`), pas la variation. Bouton « Relances à zéro » par combattant (`states/edit` `cooldowns: true`).
- **Barre de sorts** : `spellOrder` (ordre de la classe puis sorts communs ; un objet aux clés numériques se trie par numéro) et 30 emplacements pour les alliés ; après un rechargement, `mainBar` renvoie la barre du personnage (les bascules sur les alliés laissaient celle d'un allié, sorts grisés). Un état ancien reçoit les sorts ajoutés depuis (`s.character.spells`).
- **IA** : sorts d'illusions (1097, Multicomte) lancés en fin de tour, après les déplacements ; `BOSS_OPENERS` (Shulshok d'Ul'Khan) lancés dès que possible ; Ul'Khan en profil agressif.
- **Dojo du Vent** : racine trouvée, Maîtrise du Kin-Fu 4721 (Hanshi, Shihan : jauges à 5/10, invulnérables, Harmonie 4733 = partage des dommages 1061, `kind 'share'`), Souffle du Wukin 4561 sur les élèves (Fangshu, Ino-Naru, Kurookin, Lichangoro, Uchiwang). Coup reçu : Wukin +1, Wukang −1.
- **Ul'Khan** : Démonstration de force lancée à son premier tour (`castPassives` dans `bossTurnStart`), sinon il invoquait avant de jouer. Le « rollback » = Shulshok 4253 (retour aux positions de départ, relance initiale 3, −1 tour par coup reçu).
- **Roublard** : `_isBomb` envoyé au client (sinon son compteur de bombes ne redescendait jamais : 3 bombes par combat) ; bombe lancée sur une case occupée → `instantSpellId` ; invocations « contrôlables/maîtrisables » d'après la description des sorts (`playableSummons` : Roublabot, Groute, Épée Volante, Chaton, Grimace) prises en main à l'invocation ; le Roublabot explose à la fin de son tour.
- **Comte Harebourg** : Indéplaçable (97), donc ni Libération ni Aimantation ne le bougent (voulu). Pendultimatum = effet 771, confusion horaire comme Comtoise au-dessus de 90 %.
- **Armes légendaires** : condition `Oo=N` = arme équipée (emplacement 1) de type N (`critCheck`, `ctx.weaponType`).
- **Client** (`client/fixes.js`, `fixes.css`) : frise remise dans l'ordre des tours après chaque `refreshTimeline` (le client gardait l'ordre de la phase de placement), cadre doré sur le combattant actif (le client ne montre que la barre du chrono), états affichés en pastilles au-dessus des combattants (`#laboStates`, noms et couleurs de `gui.databases.SpellStates`, position via `mapScene.convertSceneToCanvasCoordinate` et `actor.bbox`). Vulnérabilité d'un boss signalée dans le chat (`G.info`) et dans l'onglet Combattants.
- **Lot du 27 novembre 2026 (2)** :
  - glyphes : les effets d'un glyphe partent de son centre (`_pushRef` : Glyphe agressif attire vers le centre, plus vers le Féca) et ne touchent que celui qui est dedans ; Rétention (1172) lit `value` quand `diceNum` vaut 0 ;
  - effets aléatoires (`random` = pourcentage) : un seul par groupe à chaque lancer (`randomSkip`, castSpell et castSub). Boomerang perfide : un élément sur quatre ;
  - arme ou coup de poing (sort 0) ajouté à la barre après les sorts (`spellBar`, game.js ; le client crée lui-même le sort 0) ;
  - `CHARAC` complété : esquive PA/PM (27, 28), retrait PA/PM (82, 83), dommages et résistance de poussée (84, 85), résistance critique (87, retirée des coups critiques dans `computeDamage`), renvoi (50), pièges (69, 70). Avant, ces lignes d'objet étaient perdues (58 trophées sans effet : Fugitif, Rempart…). Ajoutées aussi à `STAT_NAMES` (labo.js), sinon `clean()` les supprimait ;
  - boucliers : `shieldBonuses` × niveau maximal du modèle (`ShieldModelsLevels`, 100 niveaux), comme la fenêtre du client. L'effet 2861 n'est qu'un texte (InfoMessages) ;
  - familiers : aucune caractéristique dans les données de Touch (nourriture, côté serveur). `donnees/familiers.json` (hors Git) produit par `outils/papycha/5_familiers.js` (guide Papycha lu le 27 novembre 2026) : 164 familiers, première variante par défaut, les autres (« A / B » = selon la nourriture) proposées dans l'éditeur d'objet (`variants`) ;
  - armes légendaires : stats lues normalement ; refusées si l'arme équipée n'est pas du type demandé (`Oo`). Les versions « Endormie » n'ont aucune stat (texte seulement) ;
  - copier le stuff d'un membre de l'équipe sur un autre (objets et retouches, pas les caractéristiques) : liste sous « Équipement ».
- **Sources externes** : rien trouvé sous le nom Dofensive ; les coûts en PA, lancers par tour et relances des sorts (monstres et classes) sont déjà dans SpellLevels de Touch. Seules les caractéristiques des monstres manquent (DofusDB, déjà utilisé). Revu le 28 novembre 2026 : `Monsters.json` de Touch a déjà PV, PA, PM, résistances, esquives et sagesse par grade ; il ne manque que force, intelligence, chance, agilité, dommages et puissance. Le combat ne les envoie pas au client (`GameFightMinimalStats`), donc capturer le trafic (Lindo) n'apporte rien. dofapi/Crawlit : données de Touch de 2019, encyclopédie officielle en 403. Krosmoz (émulateur PC 2.14, sans combat) et Cytrus (téléchargeur PC) : inutiles. API Papycha : réservée aux comptes, ses fiches publiques suffisent. Piste gardée pour plus tard : recaler les dégâts des monstres sur les coups « environ N » des descriptions Papycha.
- **Recalage Papycha des monstres** (29 novembre 2026) : `outils/papycha/6_degats.js` lit les « environ N » des fiches de monstres (73 pages, 377 fiches) et en déduit la caractéristique élémentaire (formule de `computeDamage`, grade max, autres grades au prorata du niveau, caractéristiques sans indice multipliées par le même rapport) → `donnees/stats_papycha.json` (hors Git). Seulement 22 monstres exploitables. Appliqué (`statTable`, source `papycha`, logo « ≈ stats ») **uniquement si DofusDB n'est pas `exact`** : sur les monstres du Comte, Papycha (≈ 550) contredit DofusDB exact (≈ 724), alors que DofusDB a été confirmé en jeu (Contretemps 783 pour ≈ 800).
- **Pastilles d'états** (`client/fixes.js`) : un état à paliers (« Combo I » … « Combo X », ou nombre final) n'affiche que son plus haut palier. Au-delà de 4 états : les 3 premiers et « +N états » ; survoler la pile la déplie, Alt (maintenu dans le jeu) déplie tout. Bouton « États » (`laboStatesButton`, `localStorage` `labo:etats`) à côté du bouton « Fin » de la fenêtre de fin de combat : les deux sont créés par la même liste `TOGGLES` ; `window.laboToggleOn(clé)` lit leur réglage.
- **Document de tests manuels** (Claude Docs) : https://claude.ai/artifact/9vTNX5yKc3x2BP5vDgCrmm. Préconfigurations, boss, monstres des salles de boss, sorts de classe, équipement, outils du labo, avec des colonnes à remplir.

## Lancer et tester
- **Démarrer** : double-clic sur `lancer_labo.bat`, ou `node server.js` (`npm start`). Hors ligne : `node server.js --offline`. La page est http://localhost:8090/labo.
- **Appliquer une modification** :
  - `fight.js` ou `game.js` : rechargé à chaud dès l'enregistrement (ligne « … modifié : logique de jeu rechargée » dans `labo.log`) ;
  - `labo.js` : rechargé à la requête suivante ;
  - `labo/*` : recharger la page ;
  - `server.js` : redémarrage nécessaire. Arrêter puis relancer le .bat, ou créer `restart.flag` puis modifier `game.js` : au rechargement, game.js relance `lancer_labo.bat --sans-navigateur` et le serveur courant s'arrête (Windows seulement).
- **Logs** : `labo.log`.
- **Tests hors jeu** (Node seul, sans serveur), depuis la racine :
  - `node tests/hare.js` : Comte Harebourg ;
  - `node tests/boss.js` : Klime, Frizz, Nileza, Sylargh (signale ses `ÉCHEC` et renvoie 1) ;
  - `node tests/walls.js` : murs de bombes, poussées, masques ;
  - `node tests/sorts.js` : déclencheurs, effets à retardement, effets directs, téléportations ;
  - `node tests/zones.js` : dessin des zones ;
  - `node tests/run.js "Nom du monstre" ["Monstre 2"]` : tour d'IA d'un monstre.

  `tests/donnees.js` lit `donnees/raw/fr` puis `cache/data/map`. Ces tests tournent depuis ce dossier Windows (vérifié le 5 novembre 2026, Node 24). ⚠ `hare.js` renvoie le code de sortie 0 même en cas d'échec : chercher les lignes `ÉCHEC` dans la sortie. `walls.js` et `sorts.js` signalent leurs `ÉCHEC` et renvoient 1. `zones.js` et `run.js` n'ont pas de vérification automatique, leur sortie se lit à la main.
- **Tester en jeu par script** : compétence `test-en-jeu` (`.claude/skills/test-en-jeu/SKILL.md`). Elle charge `labo/tests-jeu.js` (`window.laboTest` : `preset`, `start`, `cast`, `endTurn`, `turns`, `edit`, `errors`, `finish`, `backup`/`restore`), qui s'appuie sur la route `log` (lignes de `labo.log`), sur `phase` dans `states` et sur le numéro `n` des lignes du journal de combat. Sous la compétence, des globales existent aussi dans la console de la page `/labo` : `sc` (scénario courant), `api(path, {method, body})`, `launch()`, `gameFrame`. Exemples :
  - `gameFrame.contentWindow.dofus.sendMessage('GameFightReadyMessage', {isReady:true})` ;
  - `GameFightTurnFinishMessage` `{isAfk:false}` ;
  - `GameActionFightCastRequestMessage` `{spellId, cellId}` (spellId 0 = coup d'arme) ;
  - `api('states/edit', {method:'POST', body:{id, cell, life, ap, mp, dispel:true, kill:true}})`.

  Penser à remettre `sc` dans son état d'origine après un test.
- **Géométrie des cases** : 560 cases, coordonnées `P(cell)` → `{x, y}`. Les cases voisines sont à `|dx|+|dy| = 1`, les diagonales du jeu à `|dx| = |dy|`.

## Ce qui fonctionne (vérifié en jeu sauf mention)
- Préconfigurations de donjon : Comte Harebourg chargé et lancé en jeu par script le 7 novembre 2026 ; les 99 cartes répondent à `map/:id`.
- Préparation complète, alliés jouables, stuff et caractéristiques, objets retouchables, arme (zones, 75 % hors case visée).
- Tacle / fuite, esquive PA/PM, érosion, dommages de poussée.
- États, y compris liés à un sort et les déclencheurs.
- Effets de classe : Féca, Iop, Osamodas.
- Invisibilité (Sram), interception et châtiment (Sacrieur), bombes du Roublard, porter et lancer du Pandawa.
- Effets fréquents de monstres et de boss ; ramener un allié mort (Mamansot).
- Défis, sauvegardes d'état sur disque, journal, édition des combattants.
- Poussées et attirances de zone, Aimantation (combo compris), Botte : vérifiées en jeu par script le 7 novembre 2026. Rechargement à chaud en plein combat aussi. Combo cumulé des explosions et mort à la formation d'un mur : hors jeu seulement.
- Murs de bombes : vérifiés en jeu le 5 novembre 2026 par script (bombes et mur visibles, dégâts à la formation, poussée et attirance arrêtées sur le mur, poussée arrêtée sur un piège, dégâts en début et fin de tour, combo d'une bombe). Cumul du combo de plusieurs bombes vérifié hors jeu seulement (`tests/walls.js`). Déplacer un combattant avec `states/edit` ne déclenche pas les murs ni les pièges.
- Zones de sort : copiées du client le 27 novembre 2026 (voir Décisions) ; immunité à un sort (1044) vérifiée hors jeu seulement.
- Lot du 27 novembre 2026, vérifié en jeu par script : barre de sorts complète et lançable après rechargement (F4), barre d'un allié dans l'ordre et complète, frise dans l'ordre avec cadre doré, pastilles d'états, condition des armes légendaires. Hors jeu seulement : glyphe-aura, Klime (état 152), Dojo, Ul'Khan, Multicomte en fin de tour, Shulshok. Vérifiés en jeu le 29 novembre 2026 : Roublabot contrôlable (déplacé par le joueur, explose en fin de tour), limite de 3 bombes et compteur du client qui redescend, explosion en chaîne, dommages de poussée (66 PV pour 2 cases bloquées), relances à zéro, pièges de Frizz effacés, échange de Nileza, compteur d'Envoûtement forestier de Damadrya. Le glyphe noir de Damadrya (Aura Mortelle 5560, carré de 3 cases autour d'elle) tue un joueur sans l'état 575 qui s'y trouve à son début de tour : conforme aux données et à Papycha (« Os »).
- Comte Harebourg : Fuseau, confusion selon la vie, glyphe en croix, dégâts (Contretemps à 783 pour environ 800 chez Papycha) vérifiés en jeu par script. Frise des combattants et animations de sort aussi. Pendultimatum vérifié en jeu le 29 novembre 2026 (+π/2 au corps à corps).
- Damadrya, Belladone Exaltée, Mucane, Dark Vlad, Glourséleste, Cœur élémentaire, Dojo du Vent : passifs lancés sans plantage en jeu, mécaniques vérifiées hors jeu (`tests/boss.js`). Effet 1190 (Flamme éternelle) non géré.
- Klime, Missiz Frizz, Nileza, Sylargh : passifs lancés au début du combat sans plantage en jeu ; congères, glyphes et poussée en chaîne vus en jeu, le reste vérifié hors jeu (`tests/boss.js`).
- IA : profils vérifiés hors jeu (`tests/run.js`).
- **Batterie en jeu du 7 novembre 2026** (par script dans la page, client réel) :
  - les 100 préconfigurations de donjon lancées, 2 tours de monstres chacune, puis fin du combat : aucune erreur serveur ni client. Ul'Khan (5 tours) et Mucane (3 tours) aussi ;
  - sorts de classe : chacune des 15 classes lance ses 22 sorts. Tous partent sauf ceux qu'une règle du jeu bloque (états requis ou interdits : Hypoglyphe, Momification, Duel, porter du Pandawa, masques du Zobal ; relance initiale de Téléportation) ou que le placement du test empêchait (portée, ligne de vue) ;
  - rechargement d'un état (PV revenus, le joueur rejoue aussitôt), Recommencer, 6 défis, terrain retouché, allié, arme, enregistrement et relecture d'un scénario ;
  - morts instantanées vues en jeu, toutes conformes : Poupée Mortelle (Festin), Paître des Tanières du Bouftou, Congère, glyphe du Comte (effet 141 « Tue la cible », confirmé par Papycha).

## Reste à faire (par priorité)
1. **Comte Harebourg** : faire valider par l'utilisateur en jeu. Points incertains :
   - sens de `rotateCell` : horaire à l'écran d'après les directions du client, à confirmer en jeu ;
    - Illusions (effet 1097, aussi Roublardise) : `mirrorImages`, cases tournées de 90° autour du lanceur, déduit de l'aperçu du client et de Papycha.
2. **Frigost 3** : passifs de Klime, Frizz, Nileza et Sylargh branchés d'après les données (voir Décisions). Vérifiés hors jeu, et en jeu pour l'affichage des congères et des glyphes et la poussée en chaîne. Reste à valider en jeu : résurrection et explosion des zombies, échange de Nileza, paliers des tours 3, 5, 7 et 9. Klime compté dans la vague de Carcassetagne seulement à partir du tour 5 (Papycha) : codé dans `applyEffect` (effet 141 du sort 3486), vérifié en jeu le 29 novembre 2026 (survie aux tours 1 à 4 sans Peau lisse, mort au tour 5).
3. **Boss** : tous les boss visés sont branchés, Ul'Khan compris. Prise de contrôle des Shushbouls vérifiée en jeu le 29 novembre 2026 : coup au corps à corps dans l'élément du Shushboul → Favori, Manipulateur, il passe dans l'équipe et le joueur joue son tour. Chaque Shushboul reçoit à son apparition son passif Démon Doline 4228 (`SUMMON_PASSIVES`), qui pose Offrande dans son élément (Feu 3659, Terre 3656, Eau 3660). Shulshok part au tour 4 (`monsterGrade` exclut les niveaux qui ne sont que des sous-sorts). Silhouette d'Ombre est un monstre du Dédale, hors périmètre. Méthode pour un boss : chercher qui pose les états cités par Papycha, remonter à la racine, lire tous les niveaux, puis `BOSS_PASSIVES`.
4. **Prise de contrôle (2027)** : vérifiée en jeu (Shushbouls, Roublabot). Tour sauté (effet 140) : `tickBuffs` ne décompte plus `skipTurn` (il tombait avant d'être lu), vérifié hors jeu seulement. États et déclencheurs permanents : pas de doublon (durée > 500, car `tickBuffs` décompte aussi les 999).
5. **Effets au sens inconnu** : réglés le 29 novembre 2026. 2945 et 2947 (Ataraxie, Fanfaronnade, vagues…) : inactifs dans Effects, sans description, valeur = identifiant de texte → `COSMETIC_EFFECTS`. 1190 = « +N bombes » (caractéristique 93) → `carac.bombLimit`, ajouté aux 3 bombes de base dans `summon` (Flamme éternelle de Dark Vlad : +10, sans effet visible). Zone `B` traitée comme le carré `G` (comme le client) ; zone `Z` inconnue, traitée comme une seule case ; `;` sert aux invocations sur case fixe. Aucun sort de classe n'utilise B, Z ni `;`. Effets d'apparence ou de couleur ignorés (cosmétiques).
6. Orientation déduite, non confirmée, des zones cône (V), demi-cercle (U) et damier (D).
7. **Murs de bombes, points à confirmer en jeu** : arrêt en marchant (supposé), limite d'activations par tour (guide).
8. **Sorts classiques, ce qui manque encore** (509 sorts atteignables depuis les classes ; inventaire fait en passant chaque effet dans le moteur) : déclencheurs `HC`, `HCP`, `MPC` (Fanfaronnade), absents de la table du client (`R` traité comme un retrait de portée, déduit de Gloursongeur et de Papycha) ; qualificatif de masque `T` (téléporté), ignoré. « Géré » veut dire que le moteur le traite, pas que chaque sort est vérifié en jeu : c'est le rôle de la batterie de tests prévue à la fin.

## Pièges déjà rencontrés
- Le client n'accepte pas n'importe quel message. Toujours vérifier dans `cache/client/script.js` ce qu'il lit, par exemple `addMark` lit `SpellEffects[effectId].rawZone`.
- Un sort peut exiger une case occupée (`needTakenCell`, par exemple Aimantation) : sinon le serveur refuse le lancer sans rien écrire dans le journal de combat.
- Dans les tests hors jeu, l'objet combat doit avoir `map`, sinon aucune case n'est praticable. La fin de combat appelle `G.setLife` et `G.xpPreview` : à simuler, ou quitter avec `process.exit`.
- Liste des états : utiliser le sélecteur `[data-tab]`, il entrait en conflit avec un autre sélecteur.
- PM négatifs en début de tour : valeur bornée à 0.
- Identifiants d'état en double : `s.labStateSeq`.
- L'iframe du jeu s'affiche minuscule : `fitGame` déclenche un redimensionnement.
- Une bombe sur la ligne bloque la ligne de vue pour poser la suivante.
- Le Mansot Royal n'a pas le sort de résurrection. Pour tester la résurrection, prendre le Mamansot.
- Le jet de Karcham doit être lancé en ligne (`castInLine`).
- `labo.log` peut sembler figé si on le relit sans qu'il ait changé.
- Recharger `fight.js` pendant un combat est sûr : `DATA` survit dans `global.__laboData` et chaque version prend une plage d'identifiants neuve. Si `loadData` change, redémarrer le serveur.
- `parseLook` : beaucoup de monstres ont un look sans `|` (`{1562}`, 839 sur 2 540). Avant le correctif, ils prenaient l'os 1 et restaient invisibles.
- Le client se déconnectait seul après 10 min sans clic dans le jeu (`disconnect("INACTIVITY")`) : retiré par un correctif de `server.js`. Il se recharge aussi parfois seul (redimensionnement) ; `labo-auto.js` refait alors la connexion (« JOUER / COMPTE ANKAMA » puis « VALIDER »), et `client/index.html` le charge dès que le client tourne dans la page du labo, même sans `labo=1`.
- `fs.watch` signale parfois `game.js` modifié sans écriture : le rechargement n'a lieu que si la date de modification change.
- Une arme ne touche jamais son porteur (masque `g`) : le marteau, en croix, le touchait au corps à corps.
- Sans arme, le sort 0 est le Coup de poing des données (3 PA, 5 à 6 Neutre au contact, masque `m,M` : monstres seulement), lancé au niveau 1. Le bouton d'arme du client (croix verte) l'utilise ; il est aussi dans la barre, juste après les sorts (`ShortcutSpell` spellId 0).
- Correctifs du client dans `server.js` (`patches`, appliqués à la volée à `script.js`) : pas de déconnexion ni de fenêtre d'inactivité ; barre de menu réduite à Caractéristiques, Sorts, Inventaire et Bestiaire ; `U&&U.rollback` dans la téléportation. Sans ce dernier, une téléportation hors d'un lancer de sort (édition d'un combattant, début de tour) levait une exception : la file des messages de combat du client restait bloquée, fin de combat comprise (le client restait en mode combat). Boutique (et son encart flottant), émoticônes et bouton spectateur masqués dans `client/fixes.css`. Options sans objet (boussole et quêtes, Almanax, tutoriel, notifications, montures, filtre du chat, CGU, suppression du compte) masquées par `client/fixes.js` (liste `HIDE`, par début de texte de la ligne). Masqués aussi (`fixes.css`) : kamas, pods, banque, couleurs élite, onglets Ressources et Objets de quête de l'inventaire (s'il s'ouvre dessus, `fixes.js` passe sur Équipement), vente/recherche/recettes d'un objet, énergie et expérience des caractéristiques, boutons d'aide, statut du chat. Chat : `EnabledChannelsMessage` n'active que Général (canal 0). Aussi masqués : onglets du grimoire autres que Sorts et Bestiaire, en combat les boutons bloquer, aide, mode secret, émoticônes et l'indicateur réseau, profils de chat 3 à 5 (privé, commerce, PNJ). Bouton du labo `laboEndFightButton` (icône œil, à la place du bouton spectateur) : afficher ou non la fenêtre de fin de combat (`localStorage` `labo:finDeCombat`). L'encart des défis est vidé au début de chaque combat (`GameFightStartingMessage`, `GameFightResumeMessage`), sinon il gardait ceux du combat précédent après une relance. Défis : `ChallengeInfoMessage` doit contenir `_name`, `_description`, `_gfxId` (ajoutés par le proxy d'Ankama), sinon icône « undefined.png » : `sendChallenge`. Bombes : `summonableMaximumBombs` à 3 (à 0, le client grisait les bombes). Effets permanents envoyés avec `turnDuration: -1` (le moteur garde 999), sans « (Infini) » dans le journal (correctif de `server.js`).
- Le client envoie `GameMapMovementConfirmMessagе` avec un « е » cyrillique : `game.js` ramène les noms de messages à l'alphabet latin.
- `client/keymaster2.js` (supprimé le 7 novembre 2026) : faux keymaster que rien n'utilisait, qui cachait un téléchargement de `/icon.png` et une fenêtre avec un lien. Ne pas le remettre.
- **Raccourcis clavier en combat** (`client/labo-auto.js`) : touches physiques (`event.code`), 30 emplacements de la page affichée de la barre de sorts (1 à 0, puis A à P et Q à M en AZERTY), `²` arme ou coup de poing, Espace fin du tour ou Prêt, Échap annule. Un emplacement est sélectionné par `slot.tap()` (`gui.shortcutBarManager.shortcutBars.playerBar._panels.spell.slotList`, 30 par page, `index` = page). Réglables dans l'onglet Raccourcis du panneau Combat (`localStorage` `labo:raccourcis`, partagé avec le jeu) ; la page du labo transmet au jeu les touches tapées hors de lui (`postMessage` `laboKey`). La touche s'affiche sur chaque sort (`.laboKey`).
- Sur un profil de navigateur neuf, la connexion passe par « Jouer / Compte Ankama » (faux compte local) puis « Valider » pour enregistrer le compte. Le bouton invité échoue, et la redirection `/?code=local-code` perd `labo=1` : recharger l'iframe avec `/?labo=1`.
- La classe Roublard est la 13 (18 = Ouginak).
- Les identifiants de `SpellEffects` sont triés par numéro, pas dans l'ordre du sort : ne pas se fier à l'index pour la zone (`addMark` cherche celui qui a la bonne zone).
- Le client ne joue marques et animations que dans une séquence : tout effet envoyé hors d'un `sequence()` est perdu pour l'affichage. `fireTriggers` et `delayedEffects` s'en chargent.
- Personnage sans capital ni parchemins (`base`, `scroll` vides) : il n'a que les caractéristiques de son stuff, donc peu de dégâts. Cela se règle dans l'onglet Équipes.
- Dans les tests, `timeline` et `fighters` doivent être deux tableaux : sinon une invocation compte double et la limite de 4 est vite atteinte.
- Des sorts de test « Trigger XX - … » documentent des codes de déclencheurs (`K`, `KE`, `KA`, `TPA`, `DD`, `AD`…).
- Les marques du client sont dans `window.background.zones`, pas dans `isoEngine.background`.
- `api('status')` peut répondre `connected: true` pour une ancienne session : attendre `gameReady` avant de lancer un combat par script.
- Pour les règles de combat, les meilleures sources sont dans le projet : `descriptionId` des sorts (`donnees/raw/fr/Spells.json`) et l'aperçu de dégâts du client (`cache/client/script.js`, par exemple `getBombSpells`). Les guides en ligne sont souvent anciens ou décrivent la version PC.
