// Labo de combat Dofus Touch — logique de jeu : connexion, personnages, carte du scénario, combat.
// Chaque message non géré est journalisé : c'est la liste de travail pour la suite.
'use strict'

const fs = require('fs')
const path = require('path')

const DATA = process.env.LABO_DATA || __dirname // sauvegardes (%APPDATA%KrosLab dans l'application)
const DB_FILE = path.join(DATA, 'save', 'personnages.json')

// Redémarrage à distance : si restart.flag est présent au chargement, le serveur se relance lui-même
// (nouvelle fenêtre lancer_labo.bat après 3 s, puis arrêt de celui-ci).
;(() => {
  const flag = path.join(__dirname, 'restart.flag')
  if (process.env.LABO_APP || !fs.existsSync(flag)) return
  try { fs.unlinkSync(flag) } catch {}
  if (process.platform !== 'win32') return
  const { spawn } = require('child_process')
  spawn('cmd.exe', ['/c', 'start "Labo-DT" cmd /c "timeout /t 3 /nobreak >nul & lancer_labo.bat --sans-navigateur"'],
    { cwd: __dirname, detached: true, stdio: 'ignore', windowsHide: false, windowsVerbatimArguments: true }).unref()
  setTimeout(() => process.exit(0), 1200)
})()
let log = console.log
exports.setLogger = f => { log = f }
exports.versions = { build: '1.0.0', app: '1.0.0' }

// Paliers d'XP (niveaux 1..200), table Dofus 2
const XP = JSON.parse(fs.readFileSync(path.join(__dirname, 'experience.json'), 'utf8'))
const xpOf = c => (c.xp === undefined ? (c.xp = XP[c.level - 1]) : c.xp)
const levelFor = xp => { let l = 1; while (l < 200 && xp >= XP[l]) l++; return l }

const SERVER = { id: 405, name: 'Herdegrize' } // id réel -> nom/drapeau issus des données Servers
const START = { mapId: 148376581, cellId: 300 } // Astrub (5,-18) — modifiable

// ------------------------------------------------------------------ persistance
function loadDb() {
  try { return JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) } catch { return { nextId: 1, characters: [] } }
}
function saveDb() {
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true })
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2))
}
const db = loadDb()

// ------------------------------------------------------------------ géométrie des cartes (grille Dofus 14 x 40)
const CELL_POS = []
;(() => {
  let sx = 0, sy = 0, cell = 0
  for (let a = 0; a < 20; a++) {
    for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }
    sx++
    for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }
    sy--
  }
})()
const coordToCell = (x, y) => (x - y) * 14 + y + Math.floor((x - y) / 2)
const DIR = [[1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]]
// Chemin compressé du client ((direction << 12) | case, aux changements de direction) -> liste de cases
function expandPath(keys) {
  const path = [keys[0] & 0xFFF]
  for (let i = 0; i < keys.length - 1; i++) {
    const dir = (keys[i] >> 12) & 7, target = keys[i + 1] & 0xFFF
    let { x, y } = CELL_POS[path[path.length - 1]]
    for (let n = 0; n < 60 && path[path.length - 1] !== target; n++) {
      x += DIR[dir][0]; y += DIR[dir][1]
      const c = coordToCell(x, y)
      if (c < 0 || c >= 560) break
      path.push(c)
    }
    if (path[path.length - 1] !== target) path.push(target) // sécurité
  }
  return path
}
exports.expandPath = expandPath

// ------------------------------------------------------------------ cartes (fichiers maps/<id>.json du client)
const mapCache = {}
async function getMap(mapId) {
  if (mapCache[mapId]) return mapCache[mapId]
  try { mapCache[mapId] = await exports.loadMapFile(mapId) } catch (e) { log(`carte ${mapId} illisible : ${e.message}`); return null }
  return mapCache[mapId]
}
// carte affichée : une arène de l'Ascension = la carte de l'étage (décor) avec les cases et les obstacles d'une autre carte,
// comme le jeu (CurrentMapMessage.obstacleMapId : le client prend cells, midgroundLayer et atlasLayout de la seconde).
// c.decor = { mapId (cases, celle du scénario et du combat), decorId (carte affichée) }
function sendMap(s, mapId) {
  const d = s.character && s.character.decor
  s.send('CurrentMapMessage', d && d.mapId === mapId ? { mapId: d.decorId, obstacleMapId: mapId, mapKey: '649ae451ca33ec53bbcbcc33becf15f4' } : { mapId, mapKey: '649ae451ca33ec53bbcbcc33becf15f4' })
}
exports.sendMap = sendMap
const realMap = (s, id) => { const d = s.character && s.character.decor; return d && d.decorId === id ? d.mapId : id }
const decorOf = (mapId, asc) => asc && asc.decor && asc.decor !== mapId ? { mapId, decorId: asc.decor } : null
const walkable = (map, cell) => map && map.cells[cell] && (map.cells[cell].l & 1) === 1
const dist = (a, b) => { const p = CELL_POS[a], q = CELL_POS[b]; return Math.abs(p.x - q.x) + Math.abs(p.y - q.y) }
function nearestCell(map, target, filter = () => true) {
  let best = null, bestD = Infinity
  for (let c = 0; c < 560; c++) {
    if (!walkable(map, c) || !filter(c)) continue
    const d = dist(c, target)
    if (d < bestD) { best = c; bestD = d }
  }
  return best === null ? target : best
}
// Bord d'une carte d'où l'on part vers chaque voisin (pour l'arrivée sur la carte suivante)
const EDGE = {
  left: c => c % 14 === 0,
  right: c => c % 14 === 13,
  top: c => c < 28,
  bottom: c => c >= 532,
}

// ------------------------------------------------------------------ apparences (« {os|skins|couleurs|tailles|sous-entités} »)
function parseLook(str) {
  // {os|peaux|couleurs|tailles} : tout est optionnel après l'os, beaucoup de monstres n'ont que {1562}
  const m = /^\{(\d+)(?:\|([^|}]*))?(?:\|([^|}]*))?(?:\|([^|}]*))?/.exec(str || '')
  if (!m) return { bonesId: 1, skins: [], indexedColors: [], scales: [100], subentities: [] }
  const nums = s => s ? s.split(',').filter(Boolean).map(Number) : []
  const colors = m[3] ? m[3].split(',').filter(Boolean).map(p => {
    const [i, v] = p.split('=')
    const col = v && v.startsWith('#') ? parseInt(v.slice(1), 16) : Number(v)
    return (Number(i) << 24) | (col & 0xFFFFFF)
  }) : []
  return { bonesId: Number(m[1]), skins: nums(m[2]), indexedColors: colors, scales: nums(m[4]).length ? nums(m[4]) : [100], subentities: [] }
}

// ------------------------------------------------------------------ monstres : groupes générés par sous-zone
const world = { groups: {} } // mapId -> [groupes]
let nextGroupId = -1000
const rnd = n => Math.floor(Math.random() * n)

async function monstersForSubArea(subAreaId) {
  const all = await exports.getClass('Monsters')
  // monstres « normaux » : visibles au bestiaire, hors boss/archimonstres (race 78)/quêtes/événements
  return Object.values(all).filter(m => (m.subareas || []).includes(subAreaId) && m.canPlay !== false &&
    m.isVisibleInBestiary !== false && m.race !== 78 && !m.isBoss && !m.isMiniBoss && !m.isQuestMonster &&
    !m.isCompanion && (m.grades || []).length)
}

async function spawnGroups(mapId, subAreaId, map, avoidCell) {
  if (world.groups[mapId]) return world.groups[mapId]
  const pool = await monstersForSubArea(subAreaId)
  const groups = []
  if (pool.length && map) {
    const free = []
    for (let c = 28; c < 532; c++) if (walkable(map, c) && c % 14 > 0 && c % 14 < 13 && dist(c, avoidCell) > 4) free.push(c)
    const nGroups = Math.min(free.length, 1 + rnd(3))
    for (let g = 0; g < nGroups; g++) {
      const cell = free.splice(rnd(free.length), 1)[0]
      const members = Array.from({ length: 1 + rnd(4) }, () => {
        const m = pool[rnd(pool.length)]
        const grade = 1 + rnd(m.grades.length)
        return { id: m.id, grade, look: parseLook(m.look), level: m.grades[grade - 1].level, xp: m.grades[grade - 1].gradeXp }
      })
      groups.push({ id: nextGroupId--, cell, direction: rnd(8), members })
    }
  }
  for (const g of groups) await enrichGroup(g)
  world.groups[mapId] = groups
  return groups
}

// Succès choisis dans le labo : nom et règle, d'après Challenge.json (catégorie 3)
async function labAchievements(ids) {
  if (!Array.isArray(ids) || !ids.length) return []
  const all = await exports.getClass('Challenge').catch(() => ({}))
  return ids.map(Number).map(id => all[id]).filter(c => c && c.categoryId === 3)
    .map(c => ({ id: c.id, name: c.nameId, rule: fight.achievementRule(c) })).filter(a => a.rule)
}

// Le proxy d'Ankama enrichit chaque monstre avec ses données statiques : on fait de même
async function enrichGroup(g) {
  const all = await exports.getClass('Monsters')
  for (const m of g.members) {
    const data = all[m.id] || {}
    m.staticInfos = { ...data, grades: undefined, drops: undefined, level: m.level, xp: m.xp }
  }
}

function groupActor(g) {
  const [lead, ...rest] = g.members
  return T('GameRolePlayGroupMonsterInformations', {
    contextualId: g.id, look: T('EntityLook', lead.look),
    disposition: T('EntityDispositionInformations', { cellId: g.cell, direction: g.direction }),
    staticInfos: T('GroupMonsterStaticInformations', {
      mainCreatureLightInfos: T('MonsterInGroupLightInformations', { creatureGenericId: lead.id, grade: lead.grade, staticInfos: lead.staticInfos }),
      underlings: rest.map(m => T('MonsterInGroupInformations', { creatureGenericId: m.id, grade: m.grade, look: T('EntityLook', m.look), staticInfos: m.staticInfos })),
    }),
    creationTime: Date.now(), ageBonusRate: 0, lootShare: 0, alignmentSide: -1, keyRingBonus: false,
    hasHardcoreDrop: false, hasAVARewardToken: false,
  })
}

// ------------------------------------------------------------------ fabriques de types
const T = (type, o) => ({ _type: type, ...o })
const look = c => T('EntityLook', c.look)
const baseInfos = c => T('CharacterBaseInformations', {
  id: c.id, level: c.level, name: c.name, entityLook: look(c), breed: c.breed, sex: c.sex,
  breedLineage: lineageOf(c), breedLineageMaturity: maturityOf(c), breedLineageUnlocked: lineageOf(c) ? ALL_LINEAGES : []
})
// ------------------------------------------------------------------ Bellaphone (1.75) : lignée et maturité
// Lignée (BreedLineage 1 à 6 : Émeraude, Pourpre, Turquoise, Ocre, Ivoire, Ébène) choisie dans le labo, toutes débloquées.
// Maturité (BreedMaturity) d'après le niveau : Juvénile 2, Mature 3 (niveau 70), Vénérable 4 (niveau 140).
const BELLAPHONE = 21, ALL_LINEAGES = [1, 2, 3, 4, 5, 6]
const lineageOf = c => c && c.breed === BELLAPHONE ? (ALL_LINEAGES.includes(Number(c.lineage)) ? Number(c.lineage) : 1) : 0
const maturityOf = c => !c || c.breed !== BELLAPHONE ? 0 : c.level >= 140 ? 4 : c.level >= 70 ? 3 : 2
exports.lineageOf = lineageOf
// la lignée se voit sur le personnage : une peau (maleSkin / femaleSkin de BreedLineage), que le client lit aussi pour la retrouver
async function lineageLook(lk, c) {
  const lines = await exports.getClass('BreedLineage').catch(() => ({}))
  const all = new Set(Object.values(lines).flatMap(l => [l.maleSkin, l.femaleSkin]).filter(Boolean))
  lk.skins = (lk.skins || []).filter(k => k && !all.has(k))
  const l = lineageOf(c) && lines[lineageOf(c)], skin = l && (c.sex ? l.femaleSkin : l.maleSkin)
  if (skin) lk.skins.splice(1, 0, skin) // lignée 0 (« Aucune ») : peau 0, que le client cherchait (skins/timeline/0.json)
  return lk
}
const lineageMsg = c => ({ breedLineageTypeId: lineageOf(c) ? ALL_LINEAGES : [], maturityId: maturityOf(c) })
const charStat = (base = 0) => T('CharacterBaseCharacteristic', { base, additionnal: 0, objectsAndMountBonus: 0, alignGiftBonus: 0, contextModif: 0 })

// ------------------------------------------------------------------ vie hors combat + régénération (1 PV/s)
const REGEN_MS = 1000
function currentLife(c, max) {
  if (c.life == null) return max
  return Math.max(1, Math.min(max, c.life + Math.floor((Date.now() - (c.lifeAt || 0)) / REGEN_MS)))
}
function setLife(c, v) { c.life = Math.max(1, v); c.lifeAt = Date.now(); saveDb() }
const startRegen = s => s.send('LifePointsRegenBeginMessage', { characterId: s.character.id, regenRate: REGEN_MS })

function spellModsMsg(c) {
  const sum = {}
  for (const m of c.labSpellMods || []) {
    const t = SPELL_MOD[m.e]; if (!t) continue
    const k = m.spell + ':' + t[0]; sum[k] = (sum[k] || 0) + t[1] * (m.value || 1)
  }
  return Object.entries(sum).map(([k, v]) => { const [spellId, type] = k.split(':').map(Number)
    return T('CharacterSpellModification', { modificationType: type, spellId, value: T('CharacterBaseCharacteristic', { base: 0, additionnal: 0, objectsAndMountBonus: v, alignGiftBonus: 0, contextModif: 0 }) }) })
}
async function statsMessage(c) {
  const bonus = (c.inventory && c.inventory.length) || c.labEquip ? await equipmentBonus(c) : {}
  const s = {}
  // Liste exacte attendue par le client (CharacterCharacteristicsInformations, v1.74)
  for (const k of ['agility', 'chance', 'intelligence', 'strength', 'wisdom', 'experienceBoost', 'actionPoints', 'airDamageBonus',
    'airElementReduction', 'airElementResistPercent', 'allDamagesBonus', 'criticalDamageBonus', 'criticalDamageReduction',
    'criticalHit', 'criticalHitWeapon', 'criticalMiss', 'damagesBonusPercent', 'dodgePALostProbability', 'dodgePMLostProbability',
    'earthDamageBonus', 'earthElementReduction', 'earthElementResistPercent', 'fireDamageBonus', 'fireElementReduction',
    'fireElementResistPercent', 'healBonus', 'initiative', 'movementPoints', 'neutralDamageBonus', 'neutralElementReduction',
    'neutralElementResistPercent', 'PAAttack', 'permanentDamagePercent', 'PMAttack', 'probationTime', 'prospecting',
    'pushDamageBonus', 'pushDamageReduction', 'pvpAirElementReduction', 'pvpAirElementResistPercent', 'pvpEarthElementReduction',
    'pvpEarthElementResistPercent', 'pvpFireElementReduction', 'pvpFireElementResistPercent', 'pvpNeutralElementReduction',
    'pvpNeutralElementResistPercent', 'pvpWaterElementReduction', 'pvpWaterElementResistPercent', 'range', 'reflect',
    'summonableCreaturesBoost', 'summonableMaximumBombs', 'tackleBlock', 'tackleEvade', 'trapBonus', 'trapBonusPercent',
    'vitality', 'waterDamageBonus', 'waterElementReduction', 'waterElementResistPercent', 'weaponDamagesBonusPercent',
    'dealtDamageMultiplierMelee', 'receivedDamageMultiplierMelee', 'dealtDamageMultiplierDistance',
    'receivedDamageMultiplierDistance', 'dealtDamageMultiplierWeapon', 'receivedDamageMultiplierWeapon',
    'dealtDamageMultiplierSpells', 'dealtDamageMultiplierIndirect', 'receivedDamageMultiplierIndirect',
    'receivedDamageMultiplierSpells', 'displacementBoostBonus', 'displacementWeaknessBonus']) s[k] = charStat(0)
  // points de caractéristiques (base) et parchemins (additionnal), réglables dans le labo
  for (const k of ['vitality', 'wisdom', 'strength', 'intelligence', 'chance', 'agility'])
    s[k] = { ...s[k], base: (c.base || {})[k] || 0, additionnal: (c.scroll || {})[k] || 0 }
  s.prospecting = charStat(100)
  s.actionPoints = charStat(c.level >= 100 ? 7 : 6)
  s.movementPoints = charStat(3)
  s.summonableCreaturesBoost = charStat(1)
  s.summonableMaximumBombs = charStat(3) // 3 bombes au plus (Roublard) ; à 0, le client grisait toutes les bombes
  for (const [k, v] of Object.entries(bonus)) if (s[k]) s[k] = { ...s[k], objectsAndMountBonus: v }
  const total = k => s[k].base + s[k].additionnal + s[k].objectsAndMountBonus
  const caps = equipCaps(s)
  const life = 50 + 5 * (c.level - 1) + total('vitality')
  const current = currentLife(c, life)
  return {
    stats: T('CharacterCharacteristicsInformations', {
      experience: xpOf(c), experienceLevelFloor: XP[c.level - 1], experienceNextLevelFloor: XP[Math.min(199, c.level)], experienceBonusLimit: 0,
      kamas: c.kamas, statsPoints: 5 * (c.level - 1), additionnalPoints: 0, spellsPoints: c.level - 1,
      alignmentInfos: T('ActorExtendedAlignmentInformations', { alignmentSide: 0, alignmentValue: 0, alignmentGrade: 0,
        characterPower: c.id, honor: 0, honorGradeFloor: 0, honorNextGradeFloor: 0, aggressable: 0 }),
      lifePoints: current, maxLifePoints: life, effectiveMaxLifePoints: life, lifeDebt: 0, accountSpellsPoints: 0,
      energyPoints: 10000, maxEnergyPoints: 10000,
      actionPointsCurrent: total('actionPoints'), movementPointsCurrent: total('movementPoints'), spellModifications: spellModsMsg(c), ...s
    }), caps
  }
}
// Plafonds de l'équipement (message 255 du jeu) : 12 PA, 6 PM, 6 PO, 6 invocations au total, 35 % de résistance par élément
// venant de l'équipement. En combat, les buffs peuvent monter les résistances d'un personnage jusqu'à 50 % (fight.js, resist).
const EQUIP_CAPS = [['actionPoints', 12, 'PA', true], ['movementPoints', 6, 'PM', true], ['range', 6, 'PO', true], ['summonableCreaturesBoost', 6, 'invocations', true],
  ...[['neutral', 'Neutre'], ['earth', 'Terre'], ['fire', 'Feu'], ['water', 'Eau'], ['air', 'Air']].map(([e, n]) => [e + 'ElementResistPercent', 35, '% de résistance ' + n, false])]
function equipCaps(s) {
  const out = []
  for (const [k, max, name, total] of EQUIP_CAPS) {
    const st = s[k]; if (!st) continue
    const room = total ? max - st.base - st.additionnal : max
    if (st.objectsAndMountBonus > room) { out.push({ key: k, max, name, lost: st.objectsAndMountBonus - Math.max(0, room) }); s[k] = { ...st, objectsAndMountBonus: Math.max(0, room) } }
  }
  return out
}

// ------------------------------------------------------------------ session
// Le serveur garde les sessions ; ce module peut être rechargé à chaud (fichier modifié).
exports.newSession = function (spark) {
  return {
    spark, mode: null, character: null,
    send(type, data = {}) {
      spark.write({ _messageType: type, ...data })
      if (type !== 'BasicPongMessage') log(`  -> ${type}`)
    }
  }
}

exports.handle = async function (session, msg) {
  try {
    if (!msg || typeof msg !== 'object') return
    // après rechargement : on retrouve l'objet personnage à jour
    if (session.character) session.character = db.characters.find(c => c.id === session.character.id) || session.character
    const { call, data } = msg
    if (call === 'sendMessage') {
      // le client écrit certains noms avec des lettres cyrilliques (« GameMapMovementConfirmMessagе ») : on les ramène à l'alphabet latin
      const CYR = { 'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'х': 'x', 'у': 'y', 'А': 'A', 'Е': 'E', 'О': 'O', 'Р': 'P', 'С': 'C', 'Х': 'X', 'М': 'M', 'Т': 'T', 'Н': 'H', 'К': 'K', 'В': 'B' }
      const type = data && typeof data.type === 'string' ? data.type.replace(/[Ѐ-ӿ]/g, ch => CYR[ch] || ch) : data && data.type
      if (type !== 'BasicPingMessage') log(`<- ${type}`, data.data && Object.keys(data.data).length ? data.data : '')
      const h = HANDLERS[type]
      if (h) await h(session, data.data || {})
      else log(`!! message non géré : ${type}`)
    } else {
      log(`<- call:${call}`, data || '')
      const h = CALLS[call]
      if (h) await h(session, data || {})
    }
  } catch (e) {
    log(`ERREUR traitement : ${e.stack}`)
  }
}

// ------------------------------------------------------------------ appels Primus (hors messages)
const CALLS = {
  connecting(s, data) {
    s.mode = data.server === 'login' ? 'login' : 'game'
    s.send('ProtocolRequired', { requiredVersion: 1, currentVersion: 1 })
    if (s.mode === 'login') s.send('HelloConnectMessage', { salt: 'local-salt', key: [] })
    else s.send('HelloGameMessage')
  },
  login(s) {
    const a = exports.ACCOUNT
    s.send('CredentialsAcknowledgementMessage')
    s.send('IdentificationSuccessMessage', {
      login: a.login, nickname: a.nickname, uniqueNickname: a.nickname, accountId: a.id, communityId: 0, hasRights: true,
      secretQuestion: 'DELETE?', subscriptionEndDate: 0, wasAlreadyConnected: false, accountCreation: 1577836800000,
      hasConsoleRight: true, _groupFlags: '', _applicationName: ''
    })
    s.send('ServersListMessage', { servers: [serverInfo()], alreadyConnectedToServerId: 0, canCreateNewCharacter: true })
  },
  reconnecting() {},
  disconnecting(s) { s.spark.end() },
}

// Premier lancement sans sauvegarde (release) : un Féca niveau 200, à renommer ou changer de classe dans le labo
async function defaultCharacter() {
  const breeds = await exports.getClass('Breeds'), b = breeds[1]
  const look = parseLook(b.maleLook)
  const heads = await exports.getClass('Heads').catch(() => ({}))
  const head = Object.values(heads).find(h => h.breed === b.id && Number(h.gender) === 0)
  if (head && head.skins) look.skins.push(Number(String(head.skins).split(',')[0]))
  if (!look.indexedColors.length) look.indexedColors = (b.maleColors || []).map((col, k) => ((k + 1) << 24) | (col & 0xFFFFFF))
  const c = { id: db.nextId++, name: 'Aventurier', breed: b.id, sex: false, level: 200, kamas: 0,
    mapId: START.mapId, cellId: START.cellId, direction: 3, look, xp: XP[199], base: {}, scroll: {}, spellGrades: {} }
  db.characters.push(c)
  saveDb()
  log(`personnage créé (premier lancement) : ${c.name}`)
}

function serverInfo() {
  return T('GameServerInformations', {
    id: SERVER.id, status: 3, completion: 0, isSelectable: true, isLocked: false, isNewPlayersAllowed: true,
    isMonoAccount: false, charactersCount: 1, charactersSlots: 5,
    date: 1577836800000, _name: SERVER.name, _gameTypeId: 0, type: 0
  })
}

// ------------------------------------------------------------------ messages
const HANDLERS = {
  BasicPingMessage(s, d) { s.send('BasicPongMessage', { quiet: !!d.quiet }) },
  // bouton de ping (à côté du chat) : le jeu attend PingMessage pour poser le pictogramme et l'écrire dans le chat ;
  // le labo ajoute le numéro de la case (et qui s'y trouve en combat) pour repérer les déplacements
  PingRequestMessage(s, d) {
    const cell = Number(d.cell)
    s.send('PingMessage', { cell, type: d.type, targetType: d.targetType, sender: s.character.id })
    if (!(cell >= 0 && cell < 560)) return
    const f = s.fight
    const who = f && (f.fighters || []).find(x => x.alive && x.cell === cell)
    const name = who ? (who.monster ? who.monster.name : who.character ? who.character.name : '') : ''
    info(s, `Case ${cell}${name ? ' : ' + name : ''}`)
  },
  ClientKeyMessage() {},

  // ---- combat
  GameRolePlayAttackMonsterRequestMessage(s, d) { return fight.start(s, d.monsterGroupId) },
  GameFightPlacementPositionRequestMessage(s, d) { fight.placement(s, d.cellId) },
  GameFightReadyMessage(s, d) { fight.ready(s, !!d.isReady) },
  GameFightTurnFinishMessage(s) { fight.finishTurn(s) },
  // retour au premier plan ou statut « absent » : rien à faire en local (le client les envoie souvent)
  PlayerFightActiveRequestMessage() {},
  // grimoire : niveau des sorts (monter ou baisser), gardé par personnage
  // lignée choisie dans le grimoire du jeu (Bellaphone) : même effet que le menu Lignée du labo
  async ChangeBreedLineageTypeRequestMessage(s, d) {
    const c = s.character
    const ok = !!c && !s.fight && lineageOf(c) > 0 && ALL_LINEAGES.includes(Number(d.breedLineageTypeId))
    if (ok) { c.lineage = Number(d.breedLineageTypeId); c.look = await lineageLook(c.look, c); if (c.lookNaked) c.lookNaked = await lineageLook(c.lookNaked, c); saveDb(); await sendSpells(s) }
    s.send('ChangeBreedLineageTypeResponseMessage', { success: ok, isHero: false, breedLineageTypeId: lineageOf(c) })
  },
  async SpellChangeRequestMessage(s, d) {
    const c = s.character
    if (!c) return
    const known = Object.fromEntries((await breedSpells({ ...c, spellGrades: {} })).map(x => [x.spellId, x.spellLevel]))
    const done = []
    c.spellGrades = c.spellGrades || {}
    for (const x of d.spells || []) {
      const id = Number(x.spellId), lv = Number(x.spellLevel)
      if (!known[id] || !(lv >= 1)) continue
      c.spellGrades[id] = Math.min(lv, known[id])
      done.push({ spellId: id, spellLevel: c.spellGrades[id], isDisabled: false })
    }
    c.spells = Object.fromEntries((await breedSpells(c)).map(x => [x.spellId, x.spellLevel]))
    saveDb()
    if (done.length) s.send('SpellChangeSuccessMessage', { spells: done.map(x => T('SpellItem', x)) })
    else s.send('SpellChangeFailureMessage', {})
  },
  PlayerStatusUpdateRequestMessage() {},
  GameActionFightCastRequestMessage(s, d) { return fight.cast(s, d.spellId, d.cellId) },
  GameActionFightCastOnTargetRequestMessage(s, d) { return fight.castOnTarget(s, d.spellId, d.targetId) },
  GameFightTurnReadyMessage(s) { fight.turnReady(s) },
  GameActionAcknowledgementMessage() {},
  GameContextQuitMessage(s) { fight.abandon(s) },
  SequenceNumberMessage() {},

  LeaveDialogRequestMessage(s) { s.send('LeaveDialogMessage', { dialogType: 1 }) },
  BasicLatencyStatsMessage() {},

  ServerSelectionMessage(s, d) {
    // le pilote automatique (labo-auto.js) peut doubler le choix du client : arrivé sur la connexion de jeu,
    // il faisait repartir le client vers un serveur de jeu (client 1.75), qui restait alors bloqué
    if (s.mode === 'game') return
    s.send('SelectedServerDataMessage', {
      serverId: d.serverId, address: 'localhost', port: 0, canCreateNewCharacter: true,
      // derrière un tunnel (https), le jeu doit se reconnecter en https sur la même adresse que la page
      ticket: 'local-ticket', _access: (h => h.host ? `${String(h['x-forwarded-proto'] || 'http').split(',')[0]}://${h['x-forwarded-host'] || h.host}` : 'http://localhost:8090')((s.spark.request || {}).headers || {})
    })
  },

  AuthenticationTicketMessage(s) {
    const a = exports.ACCOUNT
    s.send('AuthenticationTicketAcceptedMessage')
    s.send('AccountCapabilitiesMessage', { accountId: a.id, tutorialAvailable: false, breedsVisible: 0x3FFFFF,
      breedsAvailable: 0x3FFFFF, status: 0, accountRights: [], _accountRightsMap: {} })
    s.send('TrustStatusMessage', { trusted: true, certified: true })
  },

  async CharactersListRequestMessage(s) { if (!db.characters.length) await defaultCharacter(); sendCharacterList(s) },

  CharacterNameSuggestionRequestMessage(s) {
    const pick = a => a[Math.floor(Math.random() * a.length)]
    const n = pick(['Bouftou', 'Tofu', 'Arakne', 'Piou', 'Larve', 'Moskito', 'Craqueleur', 'Bwork'])
    const m = pick(['Rieur', 'Agile', 'Sombre', 'Vaillant', 'Fou', 'Sage', 'Rapide', 'Joyeux'])
    s.send('CharacterNameSuggestionSuccessMessage', { suggestion: `${n}-${m}` })
  },

  async CharacterCreationRequestMessage(s, d) {
    if (db.characters.some(c => c.name.toLowerCase() === String(d.name).toLowerCase()))
      return s.send('CharacterCreationResultMessage', { result: 2 }) // nom déjà pris
    const heads = await exports.getClass('Heads')
    const head = heads[d.cosmeticId]
    const skins = []
    const breeds = await exports.getClass('Breeds')
    const breed = breeds[d.breed]
    // Look de base : squelette 1, skin de la classe/sexe + skin de tête
    const lookStr = breed && (d.sex ? breed.femaleLook : breed.maleLook)
    const m = lookStr && lookStr.match(/^\{(\d+)\|([\d,]*)\|/)
    if (m && m[2]) skins.push(...m[2].split(',').filter(Boolean).map(Number))
    if (head && head.skins) skins.push(Number(head.skins))
    const scale = lookStr && lookStr.match(/\|(\d+)\}$/)
    const c = {
      id: db.nextId++, name: d.name, breed: d.breed, sex: !!d.sex, level: 1, kamas: 0,
      mapId: START.mapId, cellId: START.cellId, direction: 3,
      look: { bonesId: m ? Number(m[1]) : 1, skins, indexedColors: (d.colors || []).map((col, i) => col === -1 ? -1 : ((i + 1) << 24) | (col & 0xFFFFFF)).filter(x => x !== -1),
        scales: [scale ? Number(scale[1]) : 100], subentities: [] }
    }
    db.characters.push(c)
    saveDb()
    log(`personnage créé : ${c.name} (classe ${c.breed})`)
    s.send('CharacterCreationResultMessage', { result: 0 })
    sendCharacterList(s)
  },

  CharacterDeletionRequestMessage(s, d) {
    db.characters = db.characters.filter(c => c.id !== d.characterId)
    saveDb()
    sendCharacterList(s)
  },

  CharacterSelectionMessage: selectCharacter,
  CharacterFirstSelectionMessage: selectCharacter,

  async GameContextCreateRequestMessage(s) {
    const c = s.character
    // carte introuvable (supprimée du jeu, hors cache…) : retour à Astrub plutôt qu'un écran bloqué
    if (!(await getMap(c.mapId))) { log(`carte ${c.mapId} introuvable : retour à Astrub`); c.mapId = START.mapId; c.cellId = START.cellId; saveDb() }
    s.send('GameContextDestroyMessage')
    s.send('GameContextCreateMessage', { context: 1 })
    s.send('CharacterStatsListMessage', await statsMessage(c))
    sendMap(s, c.mapId)
  },

  async MapInformationsRequestMessage(s, d) {
    const c = s.character, real = realMap(s, d.mapId)
    const pos = (await exports.getClass('MapPositions'))[d.mapId]
    const map = await getMap(real)
    // Jamais sur une case non marchable (ancienne sauvegarde, case par défaut…)
    if (map && !walkable(map, c.cellId)) { c.cellId = nearestCell(map, c.cellId); saveDb() }
    const lab = s.labScenario && s.labScenario.mapId === real ? s.labScenario : null
    const quiet = true // labo : les cartes restent vides (pas de monstres errants ni de PNJ)
    const groups = quiet ? [] : await spawnGroups(d.mapId, pos ? pos.subAreaId : 0, map, c.cellId)
    const inter = { interactiveElements: [], statedElements: [] }
    s.send('MapComplementaryInformationsDataMessage', {
      subAreaId: pos ? pos.subAreaId : 0, mapId: d.mapId, houses: [], obstacles: [], fights: [],
      ...inter, hasAggressiveMonsters: false, coloredCells: [],
      // thème du mode tactique (TacticalThemes, 1.75) : sans lui, le client écrit une erreur IndexedDB à chaque nouvelle carte
      tacticalModeId: 1,
      heroRestrictions: { heroAllowedOnMap: true, heroLootAllowedOnMap: true },
      actors: [T('GameRolePlayCharacterInformations', {
        contextualId: c.id, look: look(c), name: c.name, accountId: exports.ACCOUNT.id,
        disposition: T('EntityDispositionInformations', { cellId: c.cellId, direction: c.direction }),
        humanoidInfo: T('HumanInformations', { restrictions: T('ActorRestrictionsInformations', {}), sex: c.sex, options: [] }),
        alignmentInfos: T('ActorAlignmentInformations', { alignmentSide: 0, alignmentValue: 0, alignmentGrade: 0, characterPower: c.id })
      }), ...groups.map(groupActor), ]
    })
    if (lab) { s.labScenario = null; setTimeout(() => startLabFight(s, lab).catch(e => log(`labo : ${e.stack}`)), 400) }
    const back = s.labRestore
    if (back) { s.labRestore = null; setTimeout(() => fight.restore(s, back).catch(e => log(`labo : ${e.stack}`)), 400) }
  },

  GameMapMovementRequestMessage(s, d) {
    if (s.fight) return fight.move(s, d.keyMovements || [])
    const keys = d.keyMovements || []
    if (keys.length < 2) return s.send('GameMapNoMovementMessage', { cellX: 0, cellY: 0 })
    const path = expandPath(keys)
    s.pendingCell = path[path.length - 1]
    s.pendingDir = (keys[keys.length - 1] >> 12) & 7
    s.send('GameMapMovementMessage', { keyMovements: path, actorId: s.character.id })
    s.send('BasicNoOperationMessage')
  },
  GameMapMovementConfirmMessage(s) {
    if (s.pendingCell === undefined) return
    s.character.cellId = s.pendingCell
    s.character.direction = s.pendingDir
    s.pendingCell = undefined
    saveDb()
  },
  GameMapMovementCancelMessage(s, d) {
    if (d.cellId !== undefined) s.character.cellId = d.cellId
    s.pendingCell = undefined
    s.send('BasicNoOperationMessage')
  },

  async ChangeMapMessage(s, d) {
    const c = s.character
    const from = await getMap(c.mapId)
    const to = await getMap(d.mapId)
    // Sens du déplacement d'après les voisins déclarés de la carte de départ
    let side = null
    if (from) side = { [from.leftNeighbourId]: 'left', [from.rightNeighbourId]: 'right',
      [from.topNeighbourId]: 'top', [from.bottomNeighbourId]: 'bottom' }[d.mapId] || null
    const cell = c.cellId
    // Case miroir sur la carte d'arrivée, puis la case marchable la plus proche sur le bord opposé
    const mirror = { left: cell + 13, right: cell - 13, top: cell + 532, bottom: cell - 532 }[side]
    const arrivalEdge = { left: EDGE.right, right: EDGE.left, top: EDGE.bottom, bottom: EDGE.top }[side]
    let next = mirror !== undefined && mirror >= 0 && mirror < 560 ? mirror : cell
    if (to) {
      const edgeCell = arrivalEdge ? nearestCell(to, next, x => arrivalEdge(x) || dist(x, next) <= 2) : null
      next = edgeCell !== null && walkable(to, edgeCell) ? edgeCell : nearestCell(to, next)
    }
    log(`changement de carte ${c.mapId} -> ${d.mapId} (${side || 'direction inconnue'}), case ${cell} -> ${next}`)
    c.mapId = d.mapId
    c.cellId = next
    saveDb()
    sendMap(s, c.mapId)
  },

  // ---- inventaire
  async ObjectSetPositionMessage(s, d) {
    const c = s.character
    const o = inv(c).find(x => x.uid === d.objectUID)
    if (!o) return
    if (d.position !== NOT_EQUIPPED) {
      // libère l'emplacement visé
      const occupant = inv(c).find(x => x.pos === d.position && x.uid !== o.uid)
      if (occupant) { occupant.pos = NOT_EQUIPPED; s.send('ObjectMovementMessage', { objectUID: occupant.uid, position: NOT_EQUIPPED }) }
    }
    o.pos = d.position
    saveDb()
    s.send('ObjectMovementMessage', { objectUID: o.uid, position: o.pos })
    s.send('CharacterStatsListMessage', await statsMessage(c))
  },
  async ObjectDeleteMessage(s, d) {
    const c = s.character
    const o = inv(c).find(x => x.uid === d.objectUID)
    if (!o) return
    const qty = Math.min(o.qty, d.quantity || o.qty)
    o.qty -= qty
    if (o.qty <= 0) {
      c.inventory = inv(c).filter(x => x !== o)
      s.send('ObjectDeletedMessage', { objectUID: o.uid })
      if (o.pos !== NOT_EQUIPPED) s.send('CharacterStatsListMessage', await statsMessage(c))
    } else s.send('ObjectQuantityMessage', { objectUID: o.uid, quantity: o.qty, origin: 0 })
    saveDb()
    await sendWeight(s)
  },

  // Requêtes annexes : réponses neutres
  InviteCodeRequestMessage() {},
  OfflineOptionsUpdateRequestMessage() {},
  ObjectAveragePricesGetMessage(s) { s.send('ObjectAveragePricesMessage', { ids: [], avgPrices: [] }) },

  // Listes vides attendues par l'interface
  FriendsGetListMessage(s) { s.send('FriendsListMessage', { friendsList: [] }) },
  IgnoredGetListMessage(s) { s.send('IgnoredListMessage', { ignoredList: [] }) },
  SpouseGetInformationsMessage() {},
  QuestListRequestMessage(s) { s.send('QuestListMessage', { finishedQuestsIds: [], finishedQuestsCounts: [], activeQuests: [], reinitDoneQuestsIds: [] }) },
  async ChatClientMultiMessage(s, d) {
    if (String(d.content).startsWith('.')) return command(s, String(d.content).slice(1).trim())
    s.send('ChatServerMessage', { channel: d.channel, content: d.content, timestamp: Math.floor(Date.now() / 1000), fingerprint: '',
      senderId: s.character.id, senderName: s.character.name, senderAccountId: exports.ACCOUNT.id })
  },
}

// ------------------------------------------------------------------ inventaire
const NOT_EQUIPPED = 63
// positions du client 1.75 (itemTypePositions) : cosmeticWeapon 32, emblem1/2 61/62, cosmeticHat 28, cosmeticCape 29, cosmeticShield 31
const CLIENT_POS = { 30: 32, 31: 61, 32: 62, 33: 28, 34: 29, 35: 31 }
const WEAPON_DICE = new Set([91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101])
// identifiant de caractéristique (Effects.characteristic) -> champ de CharacterCharacteristicsInformations
const CHARAC = { 1: 'actionPoints', 10: 'strength', 11: 'vitality', 12: 'wisdom', 13: 'chance', 14: 'agility', 15: 'intelligence',
  16: 'allDamagesBonus', 17: 'damagesBonusPercent', 18: 'criticalHit', 19: 'range', 23: 'movementPoints', 26: 'summonableCreaturesBoost',
  33: 'earthElementResistPercent', 34: 'fireElementResistPercent', 35: 'waterElementResistPercent', 36: 'airElementResistPercent',
  37: 'neutralElementResistPercent', 44: 'initiative', 48: 'prospecting', 49: 'healBonus', 54: 'earthElementReduction',
  55: 'fireElementReduction', 56: 'waterElementReduction', 57: 'airElementReduction', 58: 'neutralElementReduction',
  78: 'tackleEvade', 79: 'tackleBlock', 86: 'criticalDamageBonus', 88: 'earthDamageBonus', 89: 'fireDamageBonus', 90: 'waterDamageBonus',
  91: 'airDamageBonus', 92: 'neutralDamageBonus',
  // oubliés jusqu'au 27 novembre 2026 : trophées Fugitif, Engourdisseur, Rempart…, lignes d'esquive et de retrait des objets
  27: 'dodgePALostProbability', 28: 'dodgePMLostProbability', 50: 'reflect', 69: 'trapBonusPercent', 70: 'trapBonus',
  82: 'PAAttack', 83: 'PMAttack', 84: 'pushDamageBonus', 85: 'pushDamageReduction', 87: 'criticalDamageReduction' }

const inv = c => (c.inventory = c.inventory || [])
const objectItem = o => T('ObjectItem', { position: o.pos, objectGID: o.gid, effects: o.effects, objectUID: o.uid, quantity: o.qty })

async function rollEffects(item) {
  const out = []
  for (const e of item.possibleEffects || []) {
    if (!e || e.effectId === undefined) continue
    const min = e.diceNum || 0, max = e.diceSide || 0
    if (item._type === 'Weapon' && WEAPON_DICE.has(e.effectId))
      out.push({ _type: 'ObjectEffectDice', actionId: e.effectId, diceNum: min, diceSide: max, diceConst: 0 })
    else
      out.push({ _type: 'ObjectEffectInteger', actionId: e.effectId, value: max > min ? min + rnd(max - min + 1) : min })
  }
  return out
}

async function weightOf(c) {
  const items = await exports.getClass('Items')
  return inv(c).reduce((w, o) => w + ((items[o.gid] || {}).realWeight || 0) * o.qty, 0)
}
async function sendWeight(s) { s.send('InventoryWeightMessage', { weight: await weightOf(s.character), weightMax: 1000 + 5 * (s.character.level - 1) }) }

// Bonus des objets équipés -> caractéristiques
async function equipmentBonus(c) {
  const effects = await exports.getClass('Effects')
  const bonus = {}
  // labo : équipement choisi dans la page (jets max, panoplies comprises) à la place de l'inventaire
  if (c.labEquip) {
    for (const { key, value } of await labEquipBonus(c.labEquip)) bonus[key] = (bonus[key] || 0) + value
    return bonus
  }
  for (const o of inv(c)) {
    if (o.pos === NOT_EQUIPPED) continue
    for (const e of o.effects) {
      const def = effects[e.actionId]
      const key = def && CHARAC[def.characteristic]
      if (!key || e._type !== 'ObjectEffectInteger') continue
      const neg = String(def.descriptionId || '').startsWith('-')
      bonus[key] = (bonus[key] || 0) + (neg ? -e.value : e.value)
    }
  }
  return bonus
}

// Lignes d'un objet : { key, value, min, max } (jet max par défaut, malus au plus faible)
// effets d'objet sans numéro de caractéristique dans les données (characteristic 0) : Dofus Ébène (+10 % dommages indirects)
const EXTRA_STATS = { 3031: ['dealtDamageMultiplierIndirect', 1], 3033: ['dealtDamageMultiplierIndirect', -1],
  3035: ['receivedDamageMultiplierIndirect', 1], 3037: ['receivedDamageMultiplierIndirect', -1] }
async function itemLines(gid) {
  const [items, effects] = await Promise.all([exports.getClass('Items'), exports.getClass('Effects')])
  const it = items[gid]
  const out = []
  for (const e of (it && it.possibleEffects) || []) {
    if (!e || (it._type === 'Weapon' && WEAPON_DICE.has(e.effectId))) continue
    if (EXTRA_STATS[e.effectId]) {
      const [key, sign] = EXTRA_STATS[e.effectId], v = sign * Math.max(e.diceNum || 0, e.diceSide || 0, e.value || 0)
      if (v) out.push({ key, value: v, min: v, max: v })
      continue
    }
    const def = effects[e.effectId]
    const key = def && CHARAC[def.characteristic]
    if (!key) continue
    const sign = String(def.descriptionId || '').startsWith('-') ? -1 : 1
    const a = sign * (e.diceNum || 0), b = sign * Math.max(e.diceNum || 0, e.diceSide || 0)
    const min = Math.min(a, b), max = Math.max(a, b)
    if (!min && !max) continue
    out.push({ key, value: sign > 0 ? max : max, min, max })
  }
  // boucliers : caractéristiques qui montent avec le niveau du bouclier (bonusRatio × niveau, comme la fenêtre du client),
  // au niveau maximal de leur modèle (ShieldModelsLevels : 100 niveaux en général)
  if (it && it.shieldModelId > 0 && (it.shieldBonuses || []).length) {
    const models = await exports.getClass('ShieldModelsLevels').catch(() => ({}))
    const lvl = ((models[it.shieldModelId] || {}).requiredXpLevels || []).length || 100
    for (const b of it.shieldBonuses) {
      const def = effects[b.effectId], key = def && CHARAC[def.characteristic]
      const v = Math.floor(Math.round(b.bonusRatio * lvl * 1000) / 1000) * (String(def && def.descriptionId || '').startsWith('-') ? -1 : 1)
      if (key && v) out.push({ key, value: v, min: v, max: v })
    }
  }
  // familiers : leurs caractéristiques viennent de la nourriture, absentes des données ; maximum d'après Papycha
  const pet = it && (await petMax())[it.id]
  // (montiliers : leurs lignes sont déjà dans les données, ne pas les compter deux fois)
  if (pet) for (const l of pet) if (!out.some(o => o.key === l.key && o.value === l.value)) out.push({ key: l.key, value: l.value, min: l.value, max: l.value })
  return out
}
exports.itemLines = itemLines
// variantes d'un familier (bonus « A / B » chez Papycha : selon la nourriture), pour l'éditeur d'objet
exports.petVariants = async gid => { await petMax(); return (PETS_VAR || {})[gid] || null }
let PETS_VAR = null
// donnees/familiers.json (outils/papycha/5_familiers.js) : { gid: [{ key, value }] }, première variante de chaque familier
let PETS = null
async function petMax() {
  if (!PETS) {
    try { const j = JSON.parse(fs.readFileSync(path.join(__dirname, 'donnees', 'familiers.json'), 'utf8')); PETS = j.items || {}; PETS_VAR = j.variantes || {} }
    catch { PETS = {}; PETS_VAR = {} }
  }
  return PETS
}

// Dégâts d'une arme : lignes { e (effet), min, max } (vol de vie 91-95, dommages 96-100, retrait PA 101)
async function weaponLines(gid) {
  const it = (await exports.getClass('Items'))[gid]
  if (!it || it._type !== 'Weapon') return null
  return (it.possibleEffects || []).filter(e => e && WEAPON_DICE.has(e.effectId))
    .map(e => ({ e: e.effectId, min: e.diceNum || 0, max: Math.max(e.diceNum || 0, e.diceSide || 0) }))
}
exports.weaponLines = weaponLines

// Arme du labo prête pour le combat : caractéristiques de l'objet + lignes de dégâts (éventuellement retouchées)
async function labWeapon(entries) {
  const w = (entries || []).find(x => x.pos === 1)
  if (!w) return null
  const it = (await exports.getClass('Items'))[w.gid]
  if (!it || it._type !== 'Weapon') return null
  const dmg = Array.isArray(w.dmg) ? w.dmg : await weaponLines(w.gid)
  // zone : choisie dans l'éditeur, sinon par type (pelle : ligne de 2, bâton : T, marteau : croix), sinon une case
  const byType = { 8: 'L1', 4: 'T1', 7: 'X1' }
  const zone = w.zone || byType[it.typeId] || 'P'
  return { gid: it.id, name: it.nameId, apCost: it.apCost || 4, minRange: it.minRange || 1, range: it.range || 1,
    castInLine: !!it.castInLine, castInDiagonal: !!it.castInDiagonal, castTestLos: it.castTestLos !== false,
    criticalHitProbability: it.criticalHitProbability || 0, criticalHitBonus: it.criticalHitBonus || 0, maxCastPerTurn: it.maxCastPerTurn || 0,
    zone, dmg }
}
exports.labWeapon = labWeapon

// Apparence : chapeau, cape et bouclier ajoutent leur skin au look de base. Les données de Touch n'ont pas ce numéro
// (appearanceId à 0) : donnees/apparences.json ({ items: { gid: skin } }) le donne, d'après DofusBook (champ skin.swf)
let SKINS = null, SKINS_AT = 0
function itemSkins() {
  const f = path.join(__dirname, 'donnees', 'apparences.json')
  try { const t = fs.statSync(f).mtimeMs; if (!SKINS || t !== SKINS_AT) { SKINS = JSON.parse(fs.readFileSync(f, 'utf8')).items || {}; SKINS_AT = t } }
  catch { SKINS = SKINS || {} }
  return SKINS
}
async function labLook(base, entries) {
  const [items, types] = await Promise.all([exports.getClass('Items'), exports.getClass('ItemTypes')])
  const look = JSON.parse(JSON.stringify(base)), skins = itemSkins()
  // un apparat (chapeau 26, cape 27, bouclier 24) remplace l'apparence de l'objet de la même catégorie
  const APPARAT = { 26: 10, 27: 11, 24: 7 }, worn = {}
  for (const x of [...(entries || [])].sort((a, b) => a.pos - b.pos)) {
    const it = items[x.gid], t = it && types[it.typeId]
    const skin = Number(skins[x.gid]) || (it && it.appearanceId) || 0
    if (!t || skin <= 0) continue
    const cat = APPARAT[t.superTypeId] || t.superTypeId
    if (![7, 10, 11].includes(cat)) continue
    if (x.pos >= 33 || !worn[cat]) worn[cat] = skin // emplacement d'apparat (objet d'apparat ou objet ordinaire) : prioritaire
  }
  for (const cat of [10, 11, 7]) if (worn[cat]) look.skins.push(worn[cat])
  return look
}

// entrées d'équipement du labo : { pos, gid, fx? (lignes retouchées [{k, v}]), dmg? (dégâts d'arme retouchés) }
const labEntries = items => Object.entries(items || {}).map(([pos, x]) => typeof x === 'object' && x
  ? { pos: Number(pos), gid: Number(x.gid), fx: x.fx, dmg: x.dmg, zone: x.zone } : { pos: Number(pos), gid: Number(x) })
exports.labEntries = labEntries

// panoplie d'un objet : les données de Touch donnent itemSetIds (tableau), pas itemSetId
const setOf = it => (it && (it.itemSetId > 0 ? it.itemSetId : Array.isArray(it.itemSetIds) && it.itemSetIds[0])) || 0
exports.setOf = setOf

// Bonus d'une liste d'objets (lignes retouchées ou jets max) + bonus de panoplie selon le nombre d'objets portés
async function labEquipBonus(entries) {
  const [items, effects] = await Promise.all([exports.getClass('Items'), exports.getClass('Effects')])
  const sets = await exports.getClass('ItemSets').catch(() => ({}))
  const out = []
  const add = (effectId, v) => {
    const def = effects[effectId]
    const key = def && CHARAC[def.characteristic]
    if (!key || !v) return
    out.push({ key, value: String(def.descriptionId || '').startsWith('-') ? -v : v })
  }
  const count = {}
  for (const x of entries) {
    const gid = typeof x === 'object' ? x.gid : x
    const it = items[gid]
    if (!it || x.pos >= 33) continue // apparats : aucune caractéristique
    if (x.fx) for (const l of x.fx) { if (l && l.k && l.v) out.push({ key: l.k, value: Number(l.v) }) }
    else for (const l of await itemLines(gid)) out.push({ key: l.key, value: l.value })
    if (setOf(it)) count[setOf(it)] = (count[setOf(it)] || 0) + 1
  }
  for (const [id, n] of Object.entries(count)) {
    const st = sets[id]
    for (const e of (st && st.effects && st.effects[n - 1]) || []) if (e) add(e.effectId, e.diceNum || e.value || 0)
  }
  return out
}
exports.labEquipBonus = labEquipBonus

// ------------------------------------------------------------------ contraintes d'équipement (labo)
// Un objet n'est porté que si : son niveau ≤ celui du personnage ; il n'est pas en double (anneau de panoplie, Dofus, trophée) ;
// ses conditions sont remplies (critères des données : CS>20 = Force > 20…). Retirer un objet peut en invalider un autre :
// on recommence jusqu'à ce que plus rien ne change. Les objets refusés ne comptent pas, avec la raison pour l'aperçu.
const CRIT_STAT = { CS: ['strength', 'Force'], CA: ['agility', 'Agilité'], CI: ['intelligence', 'Intelligence'], CC: ['chance', 'Chance'],
  CV: ['vitality', 'Vitalité'], CW: ['wisdom', 'Sagesse'], CP: ['actionPoints', 'PA'], CM: ['movementPoints', 'PM'] }
function critCheck(expr, ctx) {
  // « A&B|C » avec parenthèses ; chaque terme : code (2 lettres), opérateur (< > = !), valeur. Termes inconnus : vrais.
  const fails = []
  const term = t => {
    const m = /^([A-Za-z]{2})([<>=!~])(.+)$/.exec(t.trim())
    if (!m) return true
    const [, code, op, raw] = m, v = Number(String(raw).split(',')[0])
    let cur, label
    if (CRIT_STAT[code.toUpperCase()]) {
      const [key, name] = CRIT_STAT[code.toUpperCase()]
      cur = code === code.toUpperCase() ? ctx.total(key) : ctx.base(key); label = name + (code === code.toUpperCase() ? '' : ' (base)')
    } else if (code === 'PL') { cur = ctx.level; label = 'Niveau' }
    else if (code === 'PG') { cur = ctx.breed; label = 'Classe' }
    else if (code === 'Oo') { cur = ctx.weaponType; label = 'Arme' } // arme légendaire : une arme du même type équipée
    else return true
    const ok = op === '>' ? cur > v : op === '<' ? cur < v : op === '=' ? cur === v : op === '!' ? cur !== v : true
    if (!ok) fails.push(op === '>' ? `${label} ≥ ${v + 1} (${cur})` : op === '<' ? `${label} ≤ ${v - 1} (${cur})` : code === 'PG' ? 'réservé à une autre classe' : code === 'Oo' ? `il faut une arme de type « ${(ctx.typeName && ctx.typeName(v)) || v} » équipée` : `${label} ${op} ${v}`)
    return ok
  }
  const evalExpr = s => {
    // parenthèses d'abord
    let e = s
    while (/\(([^()]*)\)/.test(e)) e = e.replace(/\(([^()]*)\)/, (_, inner) => evalExpr(inner) ? 'ZZ=1' : 'ZZ=0')
    return e.split('|').some(or => or.split('&').every(t => t.trim() === 'ZZ=1' || (t.trim() !== 'ZZ=0' && term(t))))
  }
  const ok = !expr || expr === 'null' ? true : evalExpr(String(expr))
  return { ok, why: fails.join(', ') }
}
// sur-types acceptés par emplacement (comme SLOTS de labo.js) : un import ou un fichier partagé ne peut pas mettre un objet ailleurs
const SLOT_ST = { 0: [1], 1: [2], 2: [3], 3: [4], 4: [3], 5: [5], 6: [10], 7: [11], 8: [12], 9: [13], 10: [13], 11: [13], 12: [13], 13: [13], 14: [13],
  15: [7], 30: [23], 31: [51], 32: [51], 33: [26, 10], 34: [27, 11], 35: [24, 7] } // apparats : un objet d'apparat ou n'importe quelle coiffe, cape, bouclier
async function labValidate(c, entries) {
  const items = await exports.getClass('Items'), types = await exports.getClass('ItemTypes')
  let keep = (entries || []).filter(x => items[x.gid])
  const problems = []
  const drop = (x, why) => { problems.push({ pos: x.pos, gid: x.gid, name: items[x.gid].nameId, why }); keep = keep.filter(y => y !== x) }
  // niveau, emplacement et doublons
  const seen = new Set()
  for (const x of [...keep].sort((a, b) => a.pos - b.pos)) {
    const it = items[x.gid], st = (types[it.typeId] || {}).superTypeId
    if (SLOT_ST[x.pos] && !SLOT_ST[x.pos].includes(st)) { drop(x, "pas à sa place (mauvais type d'objet pour cet emplacement)"); continue }
    if (it.level > c.level && x.pos < 33) { drop(x, `niveau ${it.level} requis`); continue } // apparence seule : ni niveau ni condition
    const ring = x.pos === 2 || x.pos === 4, dofus = (x.pos >= 9 && x.pos <= 14) || x.pos === 31 || x.pos === 32 // Dofus, trophées, emblèmes : uniques
    if ((ring && setOf(it)) || dofus) {
      if (seen.has(x.gid)) { drop(x, ring ? 'anneau de panoplie déjà porté' : 'déjà porté'); continue }
      seen.add(x.gid)
    }
  }
  // conditions, jusqu'à stabilité
  for (let turn = 0; turn < 6; turn++) {
    const probe = { ...c, labEquip: keep, labProblems: undefined }
    const stats = (await statsMessage(probe)).stats
    const val = (k, base) => { const s = stats[k]; if (!s) return 0; return base ? (s.base || 0) + (s.additionnal || 0) : (s.base || 0) + (s.additionnal || 0) + (s.objectsAndMountBonus || 0) + (s.alignGiftBonus || 0) + (s.contextModif || 0) }
    const weapon = keep.find(x => x.pos === 1)
    const ctx = { total: k => val(k, false), base: k => val(k, true), level: c.level, breed: c.breed,
      weaponType: weapon ? items[weapon.gid].typeId : 0, typeName: id => (types[id] || {}).nameId }
    const bad = keep.filter(x => x.pos < 33).map(x => [x, critCheck(items[x.gid].criteria, ctx)]).filter(([, r]) => !r.ok)
    if (!bad.length) break
    for (const [x, r] of bad) drop(x, 'condition : ' + (r.why || items[x.gid].criteria))
  }
  return { entries: keep, problems }
}
exports.labValidate = labValidate

// Effets d'objet qui modifient un sort (emblèmes de maîtrise, panoplies de classe, armes légendaires) : effet → type de
// modification du client (CharacterSpellModification), signe. 2822 : sort lancé au début du combat.
const SPELL_MOD = { 281: [13, 1], 294: [13, -1], 282: [1, 1], 283: [2, 1], 293: [3, 1], 284: [4, 1], 285: [5, 1], 286: [6, 1], 292: [7, 1],
  287: [8, 1], 288: [9, 1], 289: [10, 1], 290: [11, 1], 291: [12, 1] }
exports.SPELL_MOD = SPELL_MOD
async function labSpellMods(entries) {
  const items = await exports.getClass('Items'), sets = await exports.getClass('ItemSets').catch(() => ({}))
  const out = [], count = {}
  const take = e => { if (e && (SPELL_MOD[e.effectId] || e.effectId === 2822) && e.diceNum) out.push({ e: e.effectId, spell: e.diceNum, value: e.value || 0, grade: e.diceSide || 1 }) }
  for (const x of entries || []) {
    const it = items[x.gid]
    if (!it || x.pos >= 33) continue
    for (const e of it.possibleEffects || []) take(e)
    if (setOf(it)) count[setOf(it)] = (count[setOf(it)] || 0) + 1
  }
  for (const [id, n] of Object.entries(count)) for (const e of ((sets[id] && sets[id].effects) || [])[n - 1] || []) take(e)
  return out
}
exports.labSpellMods = labSpellMods
exports.statsMessage = (...a) => statsMessage(...a)

async function addItem(s, gid, qty, silent = false) {
  const items = await exports.getClass('Items')
  const item = items[gid]
  if (!item) return info(s, `Objet ${gid} inconnu.`)
  const c = s.character
  const isEquipment = (item.possibleEffects || []).length > 0 && item.typeId !== 15 // ressources : empilables
  const stack = !isEquipment && inv(c).find(o => o.gid === gid && o.pos === NOT_EQUIPPED)
  let last = stack
  if (stack) {
    stack.qty += qty
    s.send('ObjectQuantityMessage', { objectUID: stack.uid, quantity: stack.qty, origin: 0 })
  } else {
    const count = isEquipment ? qty : 1
    for (let i = 0; i < count; i++) {
      c.nextUid = (c.nextUid || 1)
      const o = { uid: c.nextUid++, gid, qty: isEquipment ? 1 : qty, pos: NOT_EQUIPPED, effects: await rollEffects(item) }
      inv(c).push(o)
      s.send('ObjectAddedMessage', { object: objectItem(o), origin: 0 })
      last = o
    }
  }
  saveDb()
  await sendWeight(s)
  if (!silent) info(s, `+${qty} ${item.nameId}`)
  return last
}

// Retire `qty` exemplaires d'un objet de l'inventaire (renvoie la quantité réellement retirée)
async function takeItem(s, uid, qty) {
  const c = s.character
  const o = inv(c).find(x => x.uid === uid && x.pos === NOT_EQUIPPED)
  if (!o) return 0
  const n = Math.min(o.qty, qty)
  o.qty -= n
  if (o.qty <= 0) { c.inventory = inv(c).filter(x => x !== o); s.send('ObjectDeletedMessage', { objectUID: o.uid }) }
  else s.send('ObjectQuantityMessage', { objectUID: o.uid, quantity: o.qty, origin: 0 })
  saveDb()
  return n
}
// Remet des exemplaires sous le même identifiant (retour d'atelier)
function giveBack(s, obj) {
  const c = s.character
  const o = inv(c).find(x => x.uid === obj.uid)
  if (o) { o.qty += obj.qty; s.send('ObjectQuantityMessage', { objectUID: o.uid, quantity: o.qty, origin: 0 }) }
  else { const n = { uid: obj.uid, gid: obj.gid, qty: obj.qty, pos: NOT_EQUIPPED, effects: obj.effects || [] }; inv(c).push(n); s.send('ObjectAddedMessage', { object: objectItem(n), origin: 0 }) }
  saveDb()
}

// ------------------------------------------------------------------ gains de combat
function xpPreview(c, gain) {
  const xp = xpOf(c) + gain, level = Math.max(c.level, levelFor(xp))
  return { xp, level, floor: XP[level - 1], next: XP[Math.min(199, level)] }
}
async function reward(s, xp, loot) {
  const c = s.character
  const before = c.level
  const after = xpPreview(c, xp)
  c.xp = after.xp
  c.level = after.level
  c.kamas = (c.kamas || 0) + loot.kamas
  saveDb()
  for (const [gid, q] of Object.entries(loot.items)) await addItem(s, Number(gid), q)
  if (loot.kamas) s.send('KamasUpdateMessage', { kamasTotal: c.kamas })
  if (c.level > before) {
    s.send('CharacterLevelUpMessage', { newLevel: c.level })
    await sendSpells(s)
    info(s, `Niveau ${c.level} !`)
  }
  s.send('CharacterStatsListMessage', await statsMessage(c))
  startRegen(s)
}
// barre de sorts : les sorts puis l'arme ou le coup de poing (sort 0, que le client crée tout seul)
function spellBar(ids, weapon = true) {
  // 33 emplacements par page (correctif du client dans server.js), 3 pages : la suite passe sur la page 2
  const list = ids.slice(0, 98).map((id, i) => T('ShortcutSpell', { slot: i, spellId: id }))
  if (weapon) list.push(T('ShortcutSpell', { slot: Math.min(ids.length, 98), spellId: 0 })) // pas d'arme pour une invocation (Roublabot)
  return list
}
// Le client remet tous les sorts à « indisponible » à chaque SpellListMessage et ne rend utilisables que ceux de la liste :
// sans le sort 0 (arme ou coup de poing, que le client crée lui-même), son bouton d'arme restait grisé.
const withWeapon = spells => spells.some(x => x.spellId === 0) ? spells : [...spells, { spellId: 0, spellLevel: 1, position: 63, isDisabled: false }]
exports.withWeapon = withWeapon
async function sendSpells(s) {
  const c = s.character
  const spells = await breedSpells(c)
  c.spells = Object.fromEntries(spells.map(x => [x.spellId, x.spellLevel]))
  s.send('SpellListMessage', { spellPrevisualization: true, spells: withWeapon(spells).map(x => T('SpellItem', x)) })
  // entityType 0 + entityId : barre de TON personnage, même si le client contrôle un allié à ce moment-là
  s.send('ShortcutBarContentMessage', { barType: 1, entityType: 0, entityId: c.id,
    shortcuts: spellBar(barIds(spells)) })
}

// ------------------------------------------------------------------ commandes de chat (« .aide »)
const info = (s, text) => s.send('TextInformationMessage', { msgType: 0, msgId: 0, parameters: [], text })
async function teleport(s, mapId, cell = 300) {
  const map = await getMap(mapId)
  if (!map) return info(s, `Carte ${mapId} introuvable.`)
  s.character.mapId = mapId
  s.character.cellId = nearestCell(map, cell)
  saveDb()
  sendMap(s, mapId)
}
const COMMANDS = {
  aide: s => info(s, 'Commandes : .tp X,Y | .tp idCarte | .pos | .respawn | .item nom|id [qté] | .kamas N | .niveau N | .gagner (en combat)'),
  async item(s, arg) {
    const m = /^(.*?)(?:\s+(\d+))?$/.exec((arg || '').trim())
    if (!m || !m[1]) return info(s, 'Usage : .item nom ou id [quantité]')
    const qty = Math.max(1, Math.min(10000, Number(m[2] || 1)))
    let gid = /^\d+$/.test(m[1]) ? Number(m[1]) : null
    if (gid === null) {
      const q = m[1].toLowerCase()
      const all = Object.values(await exports.getClass('Items'))
      const hit = all.find(i => String(i.nameId).toLowerCase() === q) || all.find(i => String(i.nameId).toLowerCase().includes(q))
      if (!hit) return info(s, `Aucun objet ne correspond à « ${m[1]} ».`)
      gid = hit.id
    }
    await addItem(s, gid, qty)
  },
  kamas(s, arg) {
    const n = Number(arg)
    if (!Number.isFinite(n)) return info(s, 'Usage : .kamas N')
    s.character.kamas = Math.max(0, Math.floor(n))
    saveDb()
    s.send('KamasUpdateMessage', { kamasTotal: s.character.kamas })
  },
  async niveau(s, arg) {
    const n = Math.max(1, Math.min(200, Number(arg) || 1))
    s.character.level = n
    s.character.xp = XP[n - 1]
    saveDb()
    s.character.life = null // vie pleine
    saveDb()
    s.send('CharacterLevelUpMessage', { newLevel: n })
    await sendSpells(s)
    s.send('CharacterStatsListMessage', await statsMessage(s.character))
    info(s, `Niveau ${n}.`)
  },
  pos: async s => {
    const p = (await exports.getClass('MapPositions'))[s.character.mapId]
    info(s, `Carte ${s.character.mapId} (${p ? p.posX + ',' + p.posY : '?'}) case ${s.character.cellId}`)
  },
  async tp(s, arg) {
    const m = /^(-?\d+)\s*[,; ]\s*(-?\d+)$/.exec(arg || '')
    if (!m) return /^\d+$/.test(arg || '') ? teleport(s, Number(arg)) : info(s, 'Usage : .tp X,Y ou .tp idCarte')
    const [x, y] = [Number(m[1]), Number(m[2])]
    const all = Object.values(await exports.getClass('MapPositions')).filter(p => p.posX === x && p.posY === y && p.worldMap === 1)
    const target = all.find(p => p.outdoor && p.hasPriorityOnWorldmap) || all.find(p => p.outdoor) || all[0]
    if (!target) return info(s, `Aucune carte en ${x},${y}.`)
    teleport(s, target.id)
  },
  respawn(s) { delete world.groups[s.character.mapId]; teleport(s, s.character.mapId, s.character.cellId) },
  gagner(s) { s.fight ? fight.win(s) : info(s, 'Pas de combat en cours.') },
  invoquer(s, arg) { s.fight ? fight.debugSummon(s, Number(arg) || 115) : info(s, 'Pas de combat en cours.') },
}
async function command(s, text) {
  const [name, ...rest] = text.split(/\s+/)
  const f = Object.prototype.hasOwnProperty.call(COMMANDS, name.toLowerCase()) ? COMMANDS[name.toLowerCase()] : null
  log(`commande .${text}`)
  if (!f) return info(s, `Commande inconnue : .${name} (tape .aide)`)
  await f(s, rest.join(' '))
}

// Sorts de la classe, au rang le plus haut permis par le niveau
// Sorts communs à toutes les classes (type 21 « Communs ») : Flamiche, Boomerang perfide, Marteau de Moon, Cawotte,
// Libération, Foudroiement, Maîtrise d'Arme. Capture d'âmes et Apprivoisement de monture ne servent pas en combat.
// Plus Invocation de Chaferfu (373, sort spécial) : le défi Fossoyeur de l'Ascension demande de l'invoquer.
const COMMON_SPELLS = [350, 364, 366, 367, 368, 369, 4678, 373, 370]
exports.COMMON_SPELLS = COMMON_SPELLS
async function breedSpells(c) {
  const breed = (await exports.getClass('Breeds'))[c.breed]
  const spells = await exports.getClass('Spells'), levels = await exports.getClass('SpellLevels')
  const out = []
  for (const [i, id] of [...(breed ? breed.breedSpellsId : []), ...COMMON_SPELLS].entries()) {
    const sp = spells[id]
    if (!sp) continue
    let grade = 0
    sp.spellLevels.forEach((lv, k) => { const l = levels[lv]; if (l && l.minPlayerLevel <= c.level) grade = k + 1 })
    // niveau choisi dans le grimoire (« − » pour baisser un sort), jamais au-dessus de ce que le niveau permet
    const want = c.spellGrades && c.spellGrades[id]
    if (want) grade = Math.max(1, Math.min(grade, want))
    if (grade) out.push({ spellId: id, spellLevel: grade, position: i, isDisabled: false })
  }
  const initial = fight.initialSpellOf(c)
  if (initial) out.push({ spellId: initial, spellLevel: 1, position: out.length, isDisabled: false, isInitialSpell: true })
  return out
}
const barIds = spells => spells.filter(x => !x.isInitialSpell).map(x => x.spellId)
exports.breedSpells = breedSpells

function sendCharacterList(s) {
  s.send('CharactersListMessage', { hasStartupActions: false, characters: db.characters.map(baseInfos) })
}

// Sauvegardes d'état du labo : gardées par personnage dans save/labo/_etats.json (survivent au redémarrage)
const STATES_FILE = path.join(DATA, 'save', 'labo', '_etats.json')
const LAB = global.__laboStates || (global.__laboStates = {
  byChar: (() => { try { return JSON.parse(fs.readFileSync(STATES_FILE, 'utf8')) } catch { return {} } })(), sig: '' })
exports.labStatesFor = id => (LAB.byChar[id] = LAB.byChar[id] || [])
// écriture des états (toutes les 5 s, et à la fermeture de l'application : global.__laboStatesFlush)
global.__laboStatesFlush = () => {
  const sig = Object.entries(LAB.byChar).map(([k, l]) => `${k}:${l.length}:${(l[l.length - 1] || {}).id}:${l.filter(x => x.pinned).length}:${l.reduce((n, x) => n + (x.replays || []).length, 0)}`).join(',')
  if (sig === LAB.sig) return
  LAB.sig = sig
  try {
    for (const l of Object.values(LAB.byChar)) if (l.length > 200) fight.trimStates(l, 200) // les épinglés restent
    fs.mkdirSync(path.dirname(STATES_FILE), { recursive: true })
    fs.writeFileSync(STATES_FILE + '.tmp', JSON.stringify(LAB.byChar))
    fs.renameSync(STATES_FILE + '.tmp', STATES_FILE)
  } catch (e) { log(`états : écriture impossible (${e.message})`) }
}
if (!global.__laboStatesTimer) global.__laboStatesTimer = setInterval(() => global.__laboStatesFlush(), 5000)

async function selectCharacter(s, d) {
  const c = db.characters.find(x => x.id === d.id)
  if (!c) return s.send('CharacterSelectedErrorMessage')
  s.character = c
  s.labStates = exports.labStatesFor(c.id)
  s.send('NotificationListMessage', { flags: [] })
  s.send('CharacterSelectedSuccessMessage', { infos: baseInfos(c), isCollectingStats: false })
  if (lineageOf(c)) s.send('BreedLineageUnlockedMessage', lineageMsg(c))
  // chat : seul le canal Général (il sert aussi aux commandes .tp, .niveau…) ; les autres disparaissent des destinataires
  s.send('EnabledChannelsMessage', { channels: [0], disallowed: [] })
  s.send('InventoryContentMessage', { objects: inv(c).map(objectItem), kamas: c.kamas })
  await sendWeight(s)
  s.send('ShortcutBarContentMessage', { barType: 0, shortcuts: [] })
  s.send('ShortcutBarContentMessage', { barType: 1, shortcuts: spellBar(barIds(await breedSpells(c))) })
  const spells = await breedSpells(c)
  c.spells = Object.fromEntries(spells.map(x => [x.spellId, x.spellLevel]))
  s.send('SpellListMessage', { spellPrevisualization: true, spells: withWeapon(spells).map(x => T('SpellItem', x)) })
  s.send('EmoteListMessage', { emoteIds: [1] })
  s.send('AlignmentRankUpdateMessage', { alignmentRank: 0, verbose: false })
  s.send('TitlesAndOrnamentsListMessage', { titles: [], ornaments: [], activeTitle: 0, activeOrnament: 0 })
  s.send('CharacterCapabilitiesMessage', { guildEmblemSymbolCategories: 4095 })
  s.send('CharacterStatsListMessage', await statsMessage(c))
  startRegen(s)
  s.send('TextInformationMessage', { msgType: 1, msgId: 89, parameters: [], text: 'Serveur local — hors ligne.' })
  s.send('StartupActionsListMessage', { actions: [] })
}

// ------------------------------------------------------------------ module de combat
delete require.cache[require.resolve('./fight')] // rechargé avec game.js
const fight = require('./fight')
fight.init({
  T, world, getMap, walkable, dist, expandPath, statsMessage, coordToCell,
  parseLook, cellPos: c => CELL_POS[c], info: (s, t) => info(s, t), xpPreview, reward: (...a) => reward(...a),
  refreshStats: async s => { s.send('CharacterStatsListMessage', await statsMessage(s.character)); startRegen(s) },
  setLife: (c, v) => setLife(c, v),
  applyTerrain: (...a) => exports.applyTerrain(...a),
  makeAlly: (...a) => exports.makeAlly(...a),
  labWeapon: (...a) => labWeapon(...a),
  labEnded: (s, won) => { s.labLast = { ...(s.labLast || {}), state: won ? 'victoire' : 'défaite', at: Date.now() } },
  getClass: (...a) => exports.getClass(...a),
  breedSpells: (...a) => breedSpells(...a),
  spellBar: (ids, weapon) => spellBar(ids, weapon),
  log: (...a) => log(...a),
  sendMap: (s, id) => sendMap(s, id),
})

// ------------------------------------------------------------------ labo de combat
// Terrain du labo : { case: 'wall' | 'hole' | 'free' } appliqué aux drapeaux des cases (bit 1 marchable, 2 ligne de vue, 4 interdit en combat)
exports.applyTerrain = function (map, terrain) {
  const out = { ...map, cells: map.cells.map(c => ({ ...c })) }
  for (const [k, t] of Object.entries(terrain || {})) {
    const cell = out.cells[k]
    if (!cell) continue
    if (t === 'wall') cell.l = cell.l & ~3
    else if (t === 'hole') cell.l = (cell.l & ~1) | 2
    else if (t === 'free') cell.l = (cell.l | 3) & ~4
  }
  return out
}

// Envoie le personnage sur la carte du scénario ; le combat démarre quand le client a chargé la carte
// Allié du labo : un personnage fabriqué à la volée (classe, sexe, niveau), sorts au rang permis par son niveau
exports.makeAlly = async function (def, i) {
  const breeds = await exports.getClass('Breeds')
  const b = breeds[def.breed] || Object.values(breeds)[0]
  const sex = !!def.sex
  const look = parseLook(sex ? b.femaleLook : b.maleLook)
  const heads = await exports.getClass('Heads').catch(() => ({}))
  const head = Object.values(heads).find(h => h.breed === b.id && Number(h.gender) === (sex ? 1 : 0))
  if (head && head.skins) look.skins.push(Number(String(head.skins).split(',')[0]))
  const colors = (sex ? b.femaleColors : b.maleColors) || []
  if (!look.indexedColors.length) look.indexedColors = colors.map((col, k) => ((k + 1) << 24) | (col & 0xFFFFFF))
  const c = { id: 900000000 + i, name: String(def.name || `${b.shortNameId || 'Allié'} ${i + 1}`).slice(0, 30), breed: b.id, sex, lineage: Number(def.lineage) || 1,
    level: Math.max(1, Math.min(200, Number(def.level) || 1)), kamas: 0, look, base: def.base || {}, scroll: def.scroll || {}, inventory: [], life: null,
    labEquip: labEntries(def.items) }
  const v = await labValidate(c, c.labEquip); c.labEquip = v.entries; c.labProblems = v.problems
  c.labSpellMods = await labSpellMods(c.labEquip)
  c.look = await lineageLook(await labLook(c.look, c.labEquip), c)
  c.labWeapon = await labWeapon(c.labEquip)
  c.spells = Object.fromEntries((await breedSpells(c)).map(x => [x.spellId, x.spellLevel]))
  return c
}

// Le labo change la classe ou le sexe de ton personnage (comme pour un allié) : apparence de base de la classe, niveaux de
// sorts choisis remis à zéro. Le client garde la classe reçue à la connexion : la page recharge le jeu juste après.
exports.labSetBreed = async function (s, breedId, sex, lineage) {
  const c = s && s.character
  if (!c) return 'Le jeu n\'est pas ouvert.'
  if (s.fight) return 'Termine d\'abord le combat en cours.'
  const breeds = await exports.getClass('Breeds')
  const b = breeds[breedId]
  if (!b) return 'Classe inconnue.'
  sex = !!sex
  lineage = ALL_LINEAGES.includes(Number(lineage)) ? Number(lineage) : c.lineage
  if (b.id === c.breed && sex === !!c.sex) {
    if (lineage === c.lineage || b.id !== BELLAPHONE) return null
    c.lineage = lineage; c.look = await lineageLook(c.look, c); if (c.lookNaked) c.lookNaked = await lineageLook(c.lookNaked, c)
    c.spells = Object.fromEntries((await breedSpells(c)).map(x => [x.spellId, x.spellLevel]))
    saveDb(); log(`labo : ${c.name} passe en lignée ${lineage}`)
    return null
  }
  const look = parseLook(sex ? b.femaleLook : b.maleLook)
  const heads = await exports.getClass('Heads').catch(() => ({}))
  const head = Object.values(heads).find(h => h.breed === b.id && Number(h.gender) === (sex ? 1 : 0))
  if (head && head.skins) look.skins.push(Number(String(head.skins).split(',')[0]))
  const colors = (sex ? b.femaleColors : b.maleColors) || []
  if (!look.indexedColors.length) look.indexedColors = colors.map((col, k) => ((k + 1) << 24) | (col & 0xFFFFFF))
  c.breed = b.id; c.sex = sex; c.lineage = lineage; c.look = await lineageLook(look, c); delete c.lookNaked; c.spellGrades = {}
  c.spells = Object.fromEntries((await breedSpells(c)).map(x => [x.spellId, x.spellLevel]))
  saveDb()
  log(`labo : ${c.name} passe ${b.shortNameId || 'classe ' + b.id} ${sex ? '♀' : '♂'}`)
  return null
}

// Le labo règle ton personnage : niveau, points de caractéristiques, parchemins, équipement (jets max)
async function applySelf(s, self) {
  const c = s.character
  if (!self) return
  const level = Math.max(1, Math.min(200, Number(self.level) || c.level))
  if (level !== c.level) {
    c.level = level
    c.xp = XP[level - 1] || 0
    s.send('CharacterLevelUpMessage', { newLevel: level })
    await sendSpells(s)
  } else if ((await breedSpells(c)).some(x => !(c.spells || {})[x.spellId])) await sendSpells(s) // sorts ajoutés depuis la connexion (ex. sorts communs)
  // barre de sorts renvoyée à chaque lancement : le client garde sinon celle de la connexion (sorts ajoutés ou barre étendue depuis)
  else s.send('ShortcutBarContentMessage', { barType: 1, shortcuts: spellBar(barIds(await breedSpells(c))) })
  c.base = self.base || {}
  c.scroll = self.scroll || {}
  const v = await labValidate(c, labEntries(self.items)); c.labEquip = v.entries; c.labProblems = v.problems
  c.labSpellMods = await labSpellMods(c.labEquip)
  c.labWeapon = await labWeapon(c.labEquip)
  c.lookNaked = c.lookNaked || JSON.parse(JSON.stringify(c.look))
  c.lookNaked.skins = (c.lookNaked.skins || []).filter(Boolean) // peau 0 laissée par une version précédente
  c.look = await lineageLook(await labLook(c.lookNaked, c.labEquip), c)
  await sendLabItems(s)
  saveDb()
}

// Le client reçoit l'équipement du labo comme des objets portés (sans toucher au vrai inventaire) :
// il affiche ainsi l'arme dans la barre (portée, coût) et l'équipement dans la fiche du personnage
async function sendLabItems(s) {
  const c = s.character
  const items = await exports.getClass('Items')
  // objets envoyés à ce client-ci seulement (après une reconnexion, le client ne les connaît plus : erreur « unknown object UID »)
  for (const uid of s.labUids || []) s.send('ObjectDeletedMessage', { objectUID: uid })
  s.labUids = []
  for (const x of c.labEquip || []) {
    const it = items[x.gid]
    if (!it) continue
    // emplacements propres au labo -> emplacements du client (arme légendaire = apparat d'arme, emblèmes, apparats)
    const position = x.pos >= 30 ? (CLIENT_POS[x.pos] ?? NOT_EQUIPPED) : x.pos
    const uid = 800000 + x.pos
    const effects = []
    for (const d of (x.dmg || await weaponLines(x.gid) || [])) effects.push(T('ObjectEffectDice', { actionId: d.e, diceNum: d.min, diceSide: d.max, diceConst: 0 }))
    s.send('ObjectAddedMessage', { object: T('ObjectItem', { position, objectGID: x.gid, effects, objectUID: uid, quantity: 1 }), origin: 0 })
    s.labUids.push(uid)
  }
}
exports.applySelf = applySelf

// Aperçu des caractéristiques d'un membre de l'équipe (sans lancer de combat)
exports.labPreview = async function (s, def, isSelf) {
  let c
  if (isSelf && s && s.character) c = { ...s.character, level: Number(def.level) || s.character.level, life: null }
  else c = await exports.makeAlly(def, 0)
  c.base = def.base || {}; c.scroll = def.scroll || {}
  const v = await labValidate(c, labEntries(def.items)); c.labEquip = v.entries
  const m = await statsMessage(c)
  return { stats: m.stats, caps: m.caps, breed: c.breed, level: c.level, problems: v.problems }
}

// Recharge un état sauvegardé : on recharge proprement la carte, puis le combat reprend à l'instant choisi
exports.labRestore = async function (s, snap) {
  const c = s.character
  if (s.fight) { s.fight.phase = 'ended'; clearTimeout(s.fight.timer); clearTimeout(s.fight.readyTimer); s.fight = null }
  s.labScenario = null
  s.labRestore = snap
  s.labMode = true
  s.labLast = { scenario: snap.scenario || 'Sans nom', state: 'en cours', at: Date.now() }
  const me = snap.state.fighters.find(f => f.charId !== undefined)
  c.mapId = snap.state.mapId
  if (me) c.cellId = me.cell
  c.decor = decorOf(c.mapId, snap.state.ascension)
  s.send('GameContextDestroyMessage')
  s.send('GameContextCreateMessage', { context: 1 })
  sendMap(s, c.mapId)
}

exports.labStart = async function (s, scen) {
  const c = s.character
  if (s.fight) { await fight.abandon(s); await new Promise(r => setTimeout(r, 800)) }
  s.labScenario = scen
  s.labMode = true
  s.labLast = { scenario: scen.name || 'Sans nom', state: 'chargement', at: Date.now() }
  await applySelf(s, scen.self)
  c.mapId = scen.mapId
  c.decor = decorOf(scen.mapId, scen.ascension)
  c.cellId = scen.playerCells[0]
  c.life = null
  saveDb()
  s.send('GameContextDestroyMessage')
  s.send('GameContextCreateMessage', { context: 1 })
  s.send('CharacterStatsListMessage', await statsMessage(c))
  sendMap(s, scen.mapId)
}

async function startLabFight(s, scen) {
  const monsters = await exports.getClass('Monsters')
  const base = await getMap(scen.mapId)
  if (!base) return info(s, 'Carte introuvable.')
  const map = exports.applyTerrain(base, scen.terrain)
  const members = scen.monsters.map(x => {
    const m = monsters[x.id]
    const grade = Math.max(1, Math.min(m.grades.length, x.grade || 1))
    return { id: m.id, grade, look: parseLook(m.look), level: Number(x.level) > 0 ? Math.min(325, Math.round(Number(x.level))) : m.grades[grade - 1].level, xp: 0, cell: x.cell, ai: x.ai || null, edit: x.edit || null }
  })
  const group = { id: nextGroupId--, cell: members[0].cell, direction: 1, members }
  await enrichGroup(group)
  s.labLast = { ...s.labLast, state: 'en cours' }
  await fight.start(s, group.id, { group, map, playerCells: scen.playerCells, allies: scen.allies || [], selfEdit: scen.self && scen.self.edit || null, terrain: scen.terrain || {}, name: scen.name || '',
    challenges: scen.challenges || [], order: scen.order || null, achievements: await labAchievements(scen.achievements), ascension: scen.ascension || null,
    turnTime: scen.turnTime === undefined ? undefined : scen.turnTime * 1000 })
}
