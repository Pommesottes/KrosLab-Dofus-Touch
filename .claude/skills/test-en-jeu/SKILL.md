---
name: test-en-jeu
description: Tester en jeu, par script, un combat du Labo DT avec le vrai client Dofus Touch (préconfiguration ou scénario, sorts, tours d'IA, erreurs serveur et client). À utiliser pour vérifier une mécanique, un boss ou un sort après une modification, ou pour dérouler la batterie de tests en jeu.
---

# Test en jeu par script

Le labo tourne sur http://localhost:8090/labo. La page charge à la demande une aide, `labo/tests-jeu.js` (`window.laboTest`), qui lance les combats, joue les actions et relève les erreurs. On la pilote depuis le navigateur intégré (`mcp__Claude_Browser__javascript_tool`).

## 1. Préparer

1. Le serveur tourne-t-il ? `curl -s -m 5 http://localhost:8090/labo/api/status`. Sinon, lancer `node server.js` en arrière-plan depuis la racine du projet (ou `preview_start` avec le nom `labo` de `.claude/launch.json`).
2. Ouvrir la page dans le navigateur intégré : `navigate` vers `http://localhost:8090/labo`.
3. Charger l'aide, puis attendre le jeu :
   ```js
   await import('/labo/tests-jeu.js?' + Date.now()); const T = window.laboTest; await T.ready()
   ```
   Recharger l'aide (même ligne) après chaque modification de `labo/tests-jeu.js` ou rechargement de la page.
4. Si une fenêtre « Enregistrer le nom de compte » couvre le jeu (profil de navigateur neuf), cliquer « VALIDER ». C'est le faux compte local, mais le client se reconnecte alors sur une **nouvelle session** : le combat en cours est perdu, il faut le relancer.

## 2. Dérouler un test

Toujours `T.backup()` avant de toucher au scénario et `T.restore()` à la fin : la page garde le scénario de l'utilisateur.

| Appel | Effet |
|---|---|
| `T.preset('Comte Harebourg')` | préconfiguration de donjon (nom sans accents ou identifiant) : carte, monstres au grade max, placement auto |
| `T.scenario('id')` | scénario enregistré (`api('scenarios')` pour la liste) |
| `T.start()` | lance, attend la phase de placement (côté serveur), envoie Prêt, attend le tour 1. `{ ready: false }` pour rester en placement |
| `T.state(n)` / `T.me()` | tour, combattants (PV, PA, PM, case, états), `n` dernières lignes du journal / combattant joué |
| `T.cast(spellId, cellId)` | lance un sort (0 = arme ou coup de poing), renvoie les nouvelles lignes du journal |
| `T.endTurn()` / `T.turns(n)` | fin de tour, attend que la main revienne à l'équipe (un allié joué compte : un tour par membre) |
| `T.edit({ id, cell, life, ap, mp, dispel, kill, cooldowns })` | édite un combattant (`states/edit`). Déplacer ainsi ne déclenche ni murs ni pièges |
| `T.msg(nom, données)` | message brut au serveur, par le client |
| `T.errors()` | erreurs depuis `T.start()` : lignes de `labo.log` (erreur, exception…) et erreurs JavaScript du client |
| `T.log(grep)` | lignes de `labo.log` depuis le lancement, filtrées |
| `T.client()` | vue du client : combattants avec PV et états, nombre de marques au sol |
| `T.finish()` | tue les ennemis restants et attend la fin du combat |

Exemple :
```js
const T = window.laboTest; T.backup()
await T.preset('Missiz Frizz'); await T.start()
const me = await T.me(); const r = await T.cast(0, me.cell + 14)
const tours = await T.turns(3); const err = await T.errors()
await T.finish(); T.restore()
JSON.stringify({ r, tours: tours.map(t => t.log.slice(-5)), err })
```

**Garder le panneau du navigateur affiché** (`mcp__ccd_view__show_pane` « preview ») : masqué, le client ne dessine plus, les marches de monstres ne finissent jamais et le combat se fige (faux bug).

Un appel `javascript_tool` est coupé au bout de **45 s** (le script continue alors dans la page : attendre puis relire `T.state()` avant de relancer). Un tour de monstres prend 5 à 15 s : boucler sur `T.endTurn(15000)` avec un plafond de ~28 s par appel, puis rappeler. Renvoyer du JSON court (`slice`, `map`, `filter` sur le journal).

## 3. Repères

- Identifiants des sorts : `donnees/raw/fr/Spells.json` (`nameId`), sorts de classe dans `Breeds.json` (`breedSpellsId`). Un lancer refusé n'écrit rien dans le journal : vérifier PA, portée, ligne de vue, `needTakenCell`, états requis ou interdits, relance initiale.
- Géométrie : 560 cases, voisines à `|dx|+|dy| = 1` (voir CLAUDE.md, « Géométrie des cases »). +14 ou −14 donne souvent une case voisine, pas toujours.
- Le client ne passe `isFighting` à vrai qu'au début du combat, pas en placement : se fier à `api('states').phase` (`placement`, `fighting`, `ending`, `ended`).
- `api('status')` peut dire `connected: true` pour une ancienne session : `T.ready()` attend aussi `gameReady`.
- Le panneau du navigateur est petit : préférer `T.state()`, `T.client()` et `read_page` aux captures. Prendre une capture seulement pour un résultat visuel (marques, pastilles, frise).
- Ne pas cliquer « Pas cette fois » ni rien qui touche un vrai compte Ankama. Tout est local.

## 4. Rendre compte

Pour chaque test : ce qui a été joué, le résultat attendu, le résultat obtenu (lignes du journal, PV), les erreurs relevées. Dire clairement ce qui n'a pas pu être vérifié. Si le test vient du document de tests manuels (CLAUDE.md, « Document de tests manuels »), proposer de remplir la ligne correspondante.
