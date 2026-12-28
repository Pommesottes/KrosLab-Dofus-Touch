// Moteur de combat — étape 1 : placement, tours, déplacements, fin de combat.
// Inspiré de la séquence de Symbioz (émulateur Dofus 2.30), adaptée au client Touch (JSON).
'use strict'

let G = null // utilitaires fournis par game.js (géométrie, cartes, données…)
exports.init = g => { G = g }

const FIGHT_TYPE_PVM = 4
const TEAM_CHALLENGER = 0, TEAM_DEFENDER = 1
const TURN_TIME = 30000
const PLACEMENT_TIME = 45000
const ACTION_MP_USE = 129, ACTION_AP_USE = 102
const SEQ_MOVE = 5
const fightWalkable = (map, c) => !!(map && map.cells[c] && (map.cells[c].l & 5) === 1)
let nextFightId = 1

// Les données Touch ne donnent pas les caractéristiques des monstres : sans elles, leurs sorts tapent à leur valeur de base.
// donnees/stats_monstres.json vient de DofusDB (voir CLAUDE.md). Sinon, estimation : médianes des monstres qui correspondent
// exactement à Touch, 3,3 × le niveau au-delà du niveau 50 (boss compris), 5,8 × en dessous.
let STAT_TABLE = null
function statTable() {
  if (STAT_TABLE) return STAT_TABLE
  try { STAT_TABLE = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'donnees', 'stats_monstres.json'), 'utf8')).monstres }
  catch (e) { STAT_TABLE = {} }
  // donnees/stats_papycha.json (outils/papycha/6_degats.js) : recalage sur les dégâts « environ N » de Papycha,
  // seulement là où DofusDB n'est pas exact (les valeurs exactes ont été confirmées en jeu, Papycha est approximatif)
  try {
    const pap = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'donnees', 'stats_papycha.json'), 'utf8')).monstres
    for (const [id, r] of Object.entries(pap)) if ((STAT_TABLE[id] || {}).s !== 'exact') STAT_TABLE[id] = { s: 'papycha', g: r.g }
  } catch (e) {}
  return STAT_TABLE
}
// retouches d'un combattant faites dans Préparer, avant le combat (champs absents = valeurs normales)
function prepEdit(f, e) {
  if (!f || !e || typeof e !== 'object') return
  if (e.maxLife > 0) { f.maxLife = e.maxLife; f.life = e.maxLife }
  if (e.life > 0) f.life = Math.min(f.maxLife, e.life)
  if (e.ap != null) f.ap = f.maxAp = e.ap
  if (e.mp != null) f.mp = f.maxMp = e.mp
  for (const k of ['neutral', 'earth', 'water', 'air', 'fire']) if (e.res && e.res[k] != null) f.res[k] = e.res[k]
  for (const k of ['strength', 'intelligence', 'chance', 'agility', 'power', 'damages']) if (e.carac && e.carac[k] != null) f.carac[k] = e.carac[k]
  f.prepEdited = true
}
// PV max de début de combat (PV des bombes) : ni l'érosion ni un bonus ou malus de Vitalité du combat ne comptent.
// État enregistré avant ce champ : retrouvés à partir des PV max actuels
const startLifeOf = f => f.startMaxLife || Math.max(1, (f._godSave ? f._godSave.maxLife : f.maxLife || 0) + (f.eroded || 0) -
  (f.buffs || []).reduce((t, b) => t + (b.kind === 'stat' && b.stat === 'vitality' ? b.delta || 0 : 0), 0))
const vitalityOf = f => f.character ? Math.max(0, f.maxLife - (50 + 5 * ((f.character.level || 1) - 1))) : f.maxLife
function monsterStats(g, data, boost = 1) {
  const row = statTable()[data.id]
  const known = row && row.g[Math.max(0, Math.min(row.g.length, g.grade || 1) - 1)]
  if (known) {
    const [strength, intelligence, chance, agility, damages, power] = known
    const k = v => Math.floor(v * boost)
    return { strength: k(strength), intelligence: k(intelligence), chance: k(chance), agility: k(agility), damages, power }
  }
  const lvl = g.level || 1, v = Math.floor(lvl * (lvl > 50 ? 3.3 : 5.8) * boost)
  return { strength: v, intelligence: v, chance: v, agility: v, damages: 0, power: 0 }
}

// ------------------------------------------------------------------ informations envoyées au client
// Tacle / fuite : agilité / 10 + bonus ; esquive et retrait PA/PM : sagesse / 10 + bonus
const tackleOf = f => Math.floor((f.carac.agility || 0) / 10) + (f.carac.tackleBlock || 0)
const evadeOf = f => Math.floor((f.carac.agility || 0) / 10) + (f.carac.tackleEvade || 0)
const dodgeOf = (f, k) => Math.floor((f.carac.wisdom || 0) / 10) + ((k === 'ap' ? f.dodgeAp : f.dodgeMp) || 0)
const removalOf = (f, k) => Math.floor((f.carac.wisdom || 0) / 10) + ((k === 'ap' ? f.carac.apAttack : f.carac.mpAttack) || 0)

function minimalStats(f) {
  return G.T('GameFightMinimalStats', {
    lifePoints: f.life, maxLifePoints: f.maxLife, baseMaxLifePoints: f.maxLife, effectiveMaxLifePoints: f.maxLife,
    permanentDamagePercent: 0, shieldPoints: 0,
    actionPoints: f.ap, maxActionPoints: f.maxAp, movementPoints: f.mp, maxMovementPoints: f.maxMp,
    summoner: f.summoner || 0, summoned: !!f.summoner,
    neutralElementResistPercent: f.res.neutral, earthElementResistPercent: f.res.earth, waterElementResistPercent: f.res.water,
    airElementResistPercent: f.res.air, fireElementResistPercent: f.res.fire,
    neutralElementReduction: 0, earthElementReduction: 0, waterElementReduction: 0, airElementReduction: 0, fireElementReduction: 0,
    criticalDamageFixedResist: 0, pushDamageFixedResist: 0, dodgePALostProbability: dodgeOf(f, 'ap'), dodgePMLostProbability: dodgeOf(f, 'mp'),
    tackleBlock: tackleOf(f), tackleEvade: evadeOf(f), invisibilityState: 3,
  })
}

// Ce que les données permettent à un monstre (Monsters.json, lu aussi par le client) : tacler (canTackle), être poussé ou attiré
// (canBePushed), porté (canBeCarried), téléporté ou échangé (canSwitchPos). Roublabot : rien de tout ça ; bombes : ne taclent pas.
function can(f, what) {
  const d = f.monster && DATA && DATA.monsters && DATA.monsters[f.monster.id]
  return !d || d[what] !== false
}
// Cases quittées, comme le client (cellHistory) : la « position précédente » (effet 1100, Stratagème) est la dernière de la liste.
// Marche : chaque case du chemin ; poussée, attirance, bond, téléportation, échange : la case de départ ; un retour enlève la dernière.
const historyOf = f => f.hist || (f.prevCell != null ? [f.prevCell] : []) // prevCell : états enregistrés avant le 26 décembre 2026
function leaveCells(f, ...cells) { f.hist = [...historyOf(f), ...cells].slice(-60) }

function fighterInfos(f) {
  const base = {
    contextualId: f.id, look: G.T('EntityLook', f.look),
    disposition: G.T('FightEntityDispositionInformations', { cellId: f.alive ? f.cell : -1, direction: f.dir, carryingCharacterId: 0 }),
    teamId: f.team, wave: 0, alive: f.alive, stats: minimalStats(f), previousPositions: [],
  }
  if (f.isPlayer || (f.illusion && f.character)) {
    const c = f.character
    return G.T('GameFightCharacterInformations', { ...base, name: c.name, status: G.T('PlayerStatus', { statusId: 1 }),
      level: c.level, breed: c.breed, sex: c.sex, breedLineage: lineageOfChar(c), breedLineageMaturity: maturityOfChar(c),
      alignmentInfos: G.T('ActorAlignmentInformations', { alignmentSide: 0, alignmentValue: 0, alignmentGrade: 0, characterPower: c.id }) })
  }
  const m = f.monster
  return G.T('GameFightMonsterInformations', { ...base, creatureGenericId: m.id, creatureGrade: m.grade, creatureLevel: m.level,
    monsterLevel: m.level, _name: m.name, _isBoss: false, _isBomb: !!(DATA && DATA.bombs && DATA.bombs[m.id]), _isCreature: usesSlot(f),
    _canTackle: can(f, 'canTackle'), _canBePushed: can(f, 'canBePushed'), _canBeCarried: can(f, 'canBeCarried'), _canSwitchPos: can(f, 'canSwitchPos'), staticInfos: m.staticInfos,
    _noTackle: m.id === 3120 })  // Roublabot jamais taclé, lu par le client (correctif de server.js)
}

const disposition = f => G.T('IdentifiedEntityDispositionInformations', { cellId: f.cell, direction: f.dir, id: f.id })

// ------------------------------------------------------------------ cases de placement
function placementCells(map, around, count, exclude) {
  const out = []
  const cells = []
  for (let c = 0; c < 560; c++) if (fightWalkable(map, c) && !exclude.has(c)) cells.push(c)
  cells.sort((a, b) => G.dist(a, around) - G.dist(b, around))
  for (const c of cells) { if (out.length >= count) break; out.push(c); exclude.add(c) }
  return out
}

// ------------------------------------------------------------------ démarrage
// lab (facultatif) : scénario du labo de combat { group, map, playerCells } — carte retouchée, cases imposées, sans gains
exports.start = async function (s, groupId, lab) {
  const c = s.character
  const groups = G.world.groups[c.mapId] || []
  const group = lab ? lab.group : groups.find(g => g.id === groupId)
  if (!group || s.fight) return
  const map = lab ? lab.map : await G.getMap(c.mapId)
  const allMonsters = await G.getClass('Monsters')
  await loadData()

  // le groupe quitte la carte
  if (!lab) G.world.groups[c.mapId] = groups.filter(g => g !== group)

  if (lab) s.labHead = null // nouveau combat : nouveau déroulé
  const fight = { id: nextFightId++, mapId: c.mapId, map, group, session: s, phase: 'placement', lab: !!lab,
    turnTime: lab && lab.turnTime !== undefined ? lab.turnTime : TURN_TIME, labTerrain: lab ? lab.terrain || {} : {}, labName: lab ? lab.name : '',
    labChallenges: lab ? lab.challenges || [] : [], labAchievements: lab ? lab.achievements || [] : [], ascension: lab && lab.ascension || null,
    started: Date.now(), round: 0, timeline: [], turn: -1, timer: null, waitingReady: false }

  const used = new Set()
  // cases rouges / bleues de la carte (bits 8 et 16 de chaque case) : placement du jeu
  const side = bit => (map.cells || []).map((x, i) => x && x.l & bit ? i : -1).filter(i => i >= 0 && fightWalkable(map, i))
  if (lab) {
    const mine = [lab.playerCells[0], ...(lab.allies || []).map(a => a.cell)], theirs = group.members.map(m => m.cell)
    // les cases du scénario d'abord (l'ordre sert aux alliés), puis les cases rouges libres où se replacer
    fight.cells = [[...mine, ...side(8).filter(x => !mine.includes(x) && !theirs.includes(x))], theirs]
  } else {
    const red = side(8), blue = side(16)
    fight.cells = [red.length ? red : placementCells(map, c.cellId, 8, used), blue.length ? blue : placementCells(map, group.cell, 8, used)]
  }

  const player = await characterFighter(c, fight.cells[0][0])
  // alliés du labo : des personnages joués par l'utilisateur, chacun à son tour
  const allies = []
  for (const [i, def] of (lab && lab.allies || []).entries()) {
    const ac = await G.makeAlly(def, i)
    allies.push({ ...(await characterFighter(ac, fight.cells[0][i + 1])), ally: true })
  }

  const monsters = group.members.map((m, i) => {
    const data = allMonsters[m.id] || { grades: [] }
    const g = data.grades[m.grade - 1] || {}
    // niveau imposé (Ascension) : PV et caractéristiques ramenés au niveau, au prorata (estimation)
    // (Ascension : le jeu met tous les monstres de l'étage à son niveau, plus haut ou plus bas que leur grade)
    const k = m.level && g.level && m.level !== g.level ? m.level / g.level : 1, hp = Math.round((g.lifePoints || 10) * k)
    return { id: -(fight.id * 100 + i + 1), team: TEAM_DEFENDER, isPlayer: false, look: m.look, ai: m.ai || null,
      cell: fight.cells[1][i] ?? fight.cells[1][0], dir: 5, alive: true,
      life: hp, maxLife: hp, ap: g.actionPoints || 6, maxAp: g.actionPoints || 6,
      mp: g.movementPoints || 3, maxMp: g.movementPoints || 3, initiative: 0, dodgeAp: g.paDodge, dodgeMp: g.pmDodge,
      res: { neutral: g.neutralResistance || 0, earth: g.earthResistance || 0, water: g.waterResistance || 0,
        air: g.airResistance || 0, fire: g.fireResistance || 0 },
      fixedRes: { neutral: 0, earth: 0, water: 0, air: 0, fire: 0 },
      carac: { ...monsterStats(g, data, k), wisdom: Math.floor((g.wisdom || 0) * k), heal: 0, crit: 0, range: 0 },
      monster: { id: m.id, grade: m.grade, level: m.level, scaled: k !== 1, xp: g.gradeXp || 0, name: data.nameId, staticInfos: m.staticInfos, spells: data.spells || [] } }
  })
  // retouches de Préparer (PV, PA, PM, résistances, caractéristiques) : remplacent les valeurs calculées
  prepEdit(player, lab && lab.selfEdit)
  for (const [i, a] of allies.entries()) prepEdit(a, (lab.allies[i] || {}).edit)
  for (const x of [player, ...allies]) x.startMaxLife = x.maxLife
  for (const [i, m] of monsters.entries()) prepEdit(m, group.members[i].edit)
  // initiative d'un monstre : somme de ses caractéristiques, comme un personnage (Touch n'en donne pas)
  for (const m of monsters) m.initiative = ['strength', 'intelligence', 'chance', 'agility'].reduce((a, k) => a + Math.max(0, m.carac[k] || 0), 0)

  fight.fighters = [player, ...allies, ...monsters]
  // ordre de jeu choisi dans Préparer (p = ton personnage, a<i> = allié, m<i> = monstre) : remplace l'initiative
  if (lab && Array.isArray(lab.order) && lab.order.length) {
    const byKey = k => k === 'p' ? player : k[0] === 'a' ? allies[+k.slice(1)] : k[0] === 'm' ? monsters[+k.slice(1)] : null
    fight.labOrder = lab.order.map(byKey).filter(Boolean).map(x => x.id)
  }
  fight.log = []
  s.labLog = fight.log
  s.fight = fight
  G.log(`combat #${fight.id} : ${c.name} contre ${monsters.map(m => m.monster.name).join(', ')}`)

  s.send('GameContextDestroyMessage')
  s.send('GameContextCreateMessage', { context: 2 })
  s.send('GameFightStartingMessage', { fightType: FIGHT_TYPE_PVM, attackerId: c.id, defenderId: groupId, containsBoss: false })
  // fightStartTime (horodatage) est ajouté par le proxy d'Ankama : le client s'en sert pour les minuteurs
  fight.startAt = Date.now() + PLACEMENT_TIME
  s.send('GameFightJoinMessage', { isTeamPhase: false, canBeCancelled: true, canSayReady: true, isFightStarted: false,
    timeMaxBeforeFightStart: PLACEMENT_TIME / 100, timeLeftBeforeFight: PLACEMENT_TIME / 100, waitTimeForPlacement: PLACEMENT_TIME / 100,
    fightStartTime: fight.startAt, fightType: FIGHT_TYPE_PVM, isSpectator: false })
  fight.timer = setTimeout(() => fight.phase === 'placement' && startFighting(fight), PLACEMENT_TIME)
  s.send('GameFightPlacementPossiblePositionsMessage', { positionsForChallengers: fight.cells[0], positionsForDefenders: fight.cells[1], teamNumber: TEAM_CHALLENGER })
  if (player.prepEdited) { // retouches de Préparer : la fiche du client suit (PV max, PA, PM)
    const stats = (await G.statsMessage(c)).stats
    s.send('CharacterStatsListMessage', { stats: { ...stats, lifePoints: player.life, maxLifePoints: player.maxLife, effectiveMaxLifePoints: player.maxLife,
      actionPointsCurrent: player.ap, movementPointsCurrent: player.mp } })
  }
  for (const f of fight.fighters) s.send('GameFightShowFighterMessage', { informations: fighterInfos(f) })
}

// Combattant joué par l'utilisateur, à partir d'un personnage (le sien ou un allié du labo)
async function characterFighter(c, cell) {
  const stats = (await G.statsMessage(c)).stats
  const total = k => stats[k] ? stats[k].base + stats[k].additionnal + stats[k].objectsAndMountBonus : 0
  return { id: c.id, team: TEAM_CHALLENGER, isPlayer: true, character: c, look: c.look,
    cell, dir: 1, alive: true,
    life: stats.lifePoints, maxLife: stats.maxLifePoints, ap: total('actionPoints'), maxAp: total('actionPoints'),
    mp: total('movementPoints'), maxMp: total('movementPoints'), initiative: total('initiative') + total('strength') + total('intelligence') + total('chance') + total('agility'),
    res: { neutral: total('neutralElementResistPercent'), earth: total('earthElementResistPercent'), water: total('waterElementResistPercent'),
      air: total('airElementResistPercent'), fire: total('fireElementResistPercent') },
    fixedRes: { neutral: total('neutralElementReduction'), earth: total('earthElementReduction'), water: total('waterElementReduction'),
      air: total('airElementReduction'), fire: total('fireElementReduction') },
    carac: { strength: total('strength'), intelligence: total('intelligence'), chance: total('chance'), agility: total('agility'),
      power: total('damagesBonusPercent'), damages: total('allDamagesBonus'), heal: total('healBonus'), crit: total('criticalHit'),
      critDamage: total('criticalDamageBonus'), elemDamages: { neutral: total('neutralDamageBonus'), earth: total('earthDamageBonus'),
        fire: total('fireDamageBonus'), water: total('waterDamageBonus'), air: total('airDamageBonus') },
      range: total('range'), wisdom: total('wisdom'), prospecting: total('prospecting'),
      tackleBlock: total('tackleBlock'), tackleEvade: total('tackleEvade'), apAttack: total('PAAttack'), mpAttack: total('PMAttack'),
      pushDamage: total('pushDamageBonus'), pushResist: total('pushDamageReduction'),
      critResist: total('criticalDamageReduction'), reflect: total('reflect'),
      summons: total('summonableCreaturesBoost') - 1, // bonus de l'équipement, en plus de la créature de base
      indirectPct: total('dealtDamageMultiplierIndirect'), indirectResist: total('receivedDamageMultiplierIndirect') },
    dodgeAp: total('dodgePALostProbability'), dodgeMp: total('dodgePMLostProbability'),
    spells: c.spells || {}, weapon: c.labWeapon || null, itemMods: c.labSpellMods || [] }
}

// ------------------------------------------------------------------ helpers
const byId = (fight, id) => fight.fighters.find(f => f.id === id)
// le client remplit sa frise des combattants avec le champ fighters (ajouté par le proxy d'Ankama), pas avec ids
const turnList = fight => ({ ids: fight.timeline.map(f => f.id), deadsIds: fight.timeline.filter(f => !f.alive).map(f => f.id),
  fighters: fight.timeline.map(f => ({ id: f.id, alive: f.alive, staticCharacter: isStatic(f) })) })
// animation d'un sort : « animId:7,missileGfxId:20102,… » dans les données, _scriptParams pour le client (ajouté par le proxy d'Ankama)
function scriptParams(spell, crit) {
  const raw = (crit && spell.scriptParamsCritical) || spell.scriptParams
  const out = {}
  for (const kv of String(raw || '').split(',')) { const [k, v] = kv.split(':'); if (k && v !== undefined) out[k.trim()] = Number(v) }
  return out
}
const playerOf = fight => fight.fighters.find(f => f.isPlayer && !f.ally)
// celui que l'utilisateur joue en ce moment : le combattant dont c'est le tour s'il lui appartient, sinon son personnage
const controlled = fight => { const cur = fight.timeline[fight.turn]; return cur && (cur.isPlayer || cur.controllable) ? cur : playerOf(fight) }

// Le client prend la main sur un allié (sorts et caractéristiques de cet allié) : il bascule dessus à son tour
async function allyStats(f, fight) {
  // invocation contrôlable : pas de fiche de personnage, on part de celle du joueur et on remplace PV/PA/PM
  const stats = (await G.statsMessage(f.character || playerOf(fight).character)).stats
  return { ...stats, lifePoints: f.life, maxLifePoints: f.maxLife, effectiveMaxLifePoints: f.maxLife, actionPointsCurrent: f.ap, movementPointsCurrent: f.mp }
}
// après une action d'un allié : le client remet à jour les PA/PM/PV affichés du personnage contrôlé
async function refreshAlly(fight, f) { if (f && (f.ally || f.controllable)) fight.session.send('FighterStatsListMessage', { stats: await allyStats(f, fight) }) }
// ordre de la barre : celui de la classe puis les sorts communs (un objet aux clés numériques se trie tout seul par numéro)
async function spellOrder(f) {
  const ids = Object.keys(f.spells || {}).map(Number)
  let order = []
  if (f.character && G.breedSpells) order = (await G.breedSpells(f.character).catch(() => [])).map(x => x.spellId)
  else if (f.monster) order = f.monster.spells || []
  return [...order.filter(id => ids.includes(id)), ...ids.filter(id => !order.includes(id))]
}
async function slaveSwitch(fight, f) {
  const s = fight.session
  const ids = await spellOrder(f)
  // Souffle d'un Bellaphone : « sort initial » (lancé au début du combat), hors de la barre
  const initial = f.character ? initialSpellOf(f.character) : 0
  const spells = ids.map((id, i) => G.T('SpellItem', { spellId: id, spellLevel: f.spells[id], position: i, ...(id === initial ? { isInitialSpell: true } : {}) }))
  // arme ou coup de poing d'un allié (sort 0) : sans lui dans la liste, le client grise son bouton d'arme
  if (f.character && !ids.includes(0)) spells.push(G.T('SpellItem', { spellId: 0, spellLevel: 1, position: 63 }))
  s.send('SlaveSwitchContextMessage', { summonerId: playerOf(fight).id, slaveId: f.id, slaveSpells: spells, slaveStats: await allyStats(f, fight) })
  // barre de sorts de l'allié (le client la range sur le personnage contrôlé)
  s.send('ShortcutBarContentMessage', { barType: 1, shortcuts: G.spellBar(ids.filter(id => id !== initial), !!f.character) })
}
// barre de sorts du personnage principal (entityType 0 : même si le client contrôlait un allié juste avant)
async function mainBar(fight) {
  const p = playerOf(fight)
  if (!p) return
  const ids = (await spellOrder(p)).filter(id => id !== initialSpellOf(p.character))
  fight.session.send('ShortcutBarContentMessage', { barType: 1, entityType: 0, entityId: p.id,
    shortcuts: G.spellBar(ids) })
}
const occupied = (fight, cell, except) => fight.fighters.some(f => f.alive && f.cell === cell && f !== except && !f.carriedBy)
function sequence(s, author, type, actionId, fn) {
  s.send('SequenceStartMessage', { sequenceType: type, authorId: author })
  s._seqDepth = (s._seqDepth || 0) + 1
  try { fn() } finally { s._seqDepth-- }
  // murs de bombes recalculés après chaque action complète (pose, explosion, déplacement, poussée…)
  if (!s._seqDepth && s.fight && s.fight.phase === 'fighting') { updateWalls(s.fight); updateAuras(s.fight) }
  s.send('SequenceEndMessage', { actionId, authorId: author, sequenceType: type })
}

// ------------------------------------------------------------------ placement
exports.placement = function (s, cellId) {
  const fight = s.fight
  if (!fight || fight.phase !== 'placement') return
  const p = playerOf(fight)
  if (!fight.cells[0].includes(cellId) || occupied(fight, cellId, p)) return
  p.cell = cellId
  s.send('GameEntitiesDispositionMessage', { dispositions: [disposition(p)] })
}

exports.ready = function (s, isReady) {
  const fight = s.fight
  if (!fight || fight.phase !== 'placement') return
  s.send('GameFightHumanReadyStateMessage', { characterId: s.character.id, isReady })
  if (isReady) startFighting(fight)
}

function startFighting(fight) {
  const s = fight.session
  fight.phase = 'fighting'
  clearTimeout(fight.timer)
  fight.timeline = fight.labOrder ? orderFromIds(fight, fight.labOrder) : initiativeOrder(fight.fighters)
  s.send('GameEntitiesDispositionMessage', { dispositions: fight.fighters.map(disposition) })
  s.send('GameFightStartMessage', { idols: [] })
  s.send('GameFightTurnListMessage', turnList(fight))
  s.send('GameFightSynchronizeMessage', { fighters: fight.fighters.map(fighterInfos) })
  chStart(fight, fight.labChallenges, fight.labAchievements)
  // passifs de début de combat dans une séquence : sinon le client lit la frise (TurnList) avant d'avoir créé les invocations
  // qu'ils posent (Cœur élémentaire : « Fighter … not found when refreshing timeline »)
  const boss = fight.fighters.find(f => f.monster) || fight.fighters[0]
  sequence(s, boss.id, 1, 0, () => bossStart(fight))
  castInitialSpells(fight)
  for (const f of fight.fighters.filter(f => f.isPlayer && (f.itemMods || []).length)) {
    for (const m of f.itemMods.filter(m => m.e === 283 || m.e === 293))
      f.buffs.push({ uid: nextBuffUid++, sourceId: f.id, targetId: f.id, turns: 999, kind: 'spellBoost', spell: m.spell, value: m.value || 0, spellId: 0, effectId: m.e })
    for (const m of f.itemMods.filter(m => m.e === 2822)) {
      journal(fight, `  ${nameOf(f)} : sort de l'équipement lancé au début du combat`)
      try { castSub(fight, f, f.cell, m.spell, m.grade || 1) } catch (e) { G.log(`sort de début de combat ${m.spell} : ${e.message}`) }
    }
  }
  nextTurn(fight)
}

// Ordre de jeu comme Dofus : chaque équipe triée par initiative (caractéristiques + initiative, au prorata des PV),
// les équipes jouent en alternance, en commençant par celle du combattant à la plus haute initiative ;
// les combattants en surnombre d'une équipe jouent à la suite, en fin de tour.
function initiativeOrder(fighters) {
  const ini = f => (f.initiative || 0) * (f.maxLife ? f.life / f.maxLife : 1)
  const teams = {}
  for (const f of fighters) (teams[f.team] = teams[f.team] || []).push(f)
  const lists = Object.values(teams).map(l => l.sort((a, b) => ini(b) - ini(a) || (b.isPlayer ? 1 : 0) - (a.isPlayer ? 1 : 0)))
  lists.sort((a, b) => ini(b[0]) - ini(a[0]) || (b[0].isPlayer ? 1 : 0) - (a[0].isPlayer ? 1 : 0))
  const out = []
  for (let i = 0; lists.some(l => i < l.length); i++) for (const l of lists) if (i < l.length) out.push(l[i])
  return out
}
// ordre imposé par l'utilisateur (identifiants) ; les combattants oubliés gardent leur place relative, à la fin
function orderFromIds(fight, ids) {
  const out = ids.map(id => fight.fighters.find(f => f.id === id)).filter(Boolean)
  for (const f of initiativeOrder(fight.fighters)) if (!out.includes(f)) out.push(f)
  return out
}
// Bouton « Ordre de jeu » (onglet Combattants) : nouvel ordre en plein combat. Le combattant qui joue garde la main ;
// le tour suivant est celui qui le suit dans le nouvel ordre.
exports.labOrder = function (s, ids) {
  const fight = s.fight
  if (!fight || fight.phase !== 'fighting') return 'Aucun combat en cours.'
  if (!Array.isArray(ids) || !ids.length) return 'Ordre vide.'
  const cur = fight.timeline[fight.turn]
  const next = orderFromIds(fight, ids.map(Number))
  // invocations : toujours juste après leur invocateur, comme le jeu
  const roots = next.filter(f => !f.summoner || !next.some(x => x.id === f.summoner))
  const tl = []
  const add = f => { tl.push(f); for (const x of next.filter(x => x.summoner === f.id)) add(x) }
  for (const f of roots) add(f)
  fight.timeline = tl
  fight.turn = Math.max(0, tl.indexOf(cur))
  s.send('GameFightTurnListMessage', turnList(fight))
  journal(fight, `✎ Ordre de jeu : ${tl.filter(f => f.alive).map(nameOf).join(', ')}`)
  snapshot(fight, `Tour ${fight.round} : ordre de jeu modifié`, 'manuel')
  return null
}
exports._initiativeOrder = initiativeOrder
exports._los = (fight, a, b, c) => lineOfSight(fight, a, b, c)
exports.initiativeOrder = initiativeOrder
exports.monsterStats = monsterStats

// ------------------------------------------------------------------ tours
function nextTurn(fight) {
  let idx
  for (;;) {
    if (fight.phase !== 'fighting') return
    if (!fight.timeline.some(f => f.alive && !isStatic(f))) return
    idx = fight.turn
    do { idx = (idx + 1) % fight.timeline.length; if (idx === 0) newRound(fight) } while (!fight.timeline[idx].alive)
    fight.turn = idx
    if (!isStatic(fight.timeline[idx])) break
    staticTurn(fight, fight.timeline[idx])
  }
  startTurn(fight, fight.timeline[idx]).catch(e => G.log(`tour : ${e.stack}`))
}

// Créature statique (bombe, Cawotte, balise…) : pas de tour de jeu (retour de l'utilisateur du 28 décembre 2026 ; vidéo du Comte : la
// frise passe du Roublard au Comte sans s'arrêter sur les bombes). Ni mur, ni glyphe, ni poison de début ou de fin de tour, rien
// n'est annoncé au client. À sa place dans l'ordre, seuls ses déclencheurs partent (Allumage : +1 Combo, vu dans la vidéo)
function staticTurn(fight, f) {
  tickBuffs(fight, f)
  sequence(fight.session, f.id, 1, 0, () => tickMarks(fight, f))
  delayedEffects(fight, f)
  if (f.alive) fireTriggers(fight, f, /TB/)
  if (f.alive) fireTriggers(fight, f, /TE/)
  checkEnd(fight)
}

function newRound(fight) {
  fight.round++
  fight.session.send('GameFightNewRoundMessage', { roundNumber: fight.round })
}

async function startTurn(fight, f) {
  const s = fight.session
  f.ap = Math.max(0, f.maxAp)
  f.turnStartCell = f.cell
  f.wallHits = [] // murs de bombes : voir wallSpent
  for (const x of fight.fighters) if (x.wallHits) x.wallHits = x.wallHits.filter(k => !k.startsWith(f.id + ':'))
  f.casts = {}
  f.castsOn = {}
  f.perTargetBonus = {}
  f.mp = Math.max(0, f.maxMp)
  for (const x of fight.fighters.filter(x => x.alive && x.illusion && x.summoner === f.id)) kill(fight, f, x)
  // buffs : décompte (ceux lancés par ce combattant), puis poisons du combattant qui commence
  const pctBefore = f.life / f.maxLife * 100 // Comtoise (Comte) : % de vie avant la fin des effets (PV rendus par Dernier Souffle)
  tickBuffs(fight, f)
  journal(fight, `— Tour ${fight.round} : ${nameOf(f)} (${f.life}/${f.maxLife} PV) —`)
  auraTurnStart(fight, f)
  // dans une séquence : les invocations de début de tour (Ul'Khan) arrivent au client avant la frise qui les cite
  sequence(s, f.id, 1, 0, () => bossTurnStart(fight, f, pctBefore))
  chTurnStart(fight, f)
  const skip = (f.buffs || []).find(b => b.kind === 'skipTurn')
  // tour sauté : les déclencheurs de début de tour partent quand même (zombie de Sylargh : Zombigre ramène le mort suivant)
  if (skip) { triggerTurnStart(fight, f); removeBuff(f, skip, fight); journal(fight, `  ${nameOf(f)} passe son tour`); s.send('GameFightTurnStartMessage', { id: f.id, ...turnClock(fight) }); return endTurn(fight, f) }
  const god = godRefill(fight, f)
  if (f.ally || f.controllable) await slaveSwitch(fight, f)
  s.send('GameFightTurnStartMessage', { id: f.id, ...turnClock(fight) }) // endTime : ajouté par le proxy d'Ankama
  if (god) await godShow(fight, f)
  sequence(s, f.id, 1, 0, () => tickMarks(fight, f))
  triggerTurnStart(fight, f)
  glyphsAtTurnStart(fight, f)
  if (!f.alive || fight.phase !== 'fighting') { checkEnd(fight); if (fight.phase === 'fighting') endTurn(fight, f); return }
  snapshot(fight, `Tour ${fight.round} : début du tour de ${nameOf(f)}`, 'tour')
  if (fight.sandbox) return
  playTurn(fight, f)
}

// durée du tour (0 = sans limite : le client affiche un chrono à zéro et rien ne coupe le tour)
const turnClock = fight => fight.turnTime > 0 ? { waitTime: fight.turnTime / 100, endTime: Date.now() + fight.turnTime } : { waitTime: 0, endTime: 0 }

// donne la main : au joueur (chrono éventuel) ou à l'IA
function playTurn(fight, f) {
  const s = fight.session
  clearTimeout(fight.timer)
  if (f.isPlayer || f.controllable) {
    s.send('GameFightTurnStartPlayingMessage')
    if (fight.turnTime > 0) fight.timer = setTimeout(() => endTurn(fight, f), fight.turnTime)
  } else {
    monsterTurn(fight, f).catch(e => { G.log(`IA : ${e.stack}`); endTurn(fight, f) })
  }
}

function endTurn(fight, f) {
  if (fight.phase !== 'fighting' || fight.timeline[fight.turn] !== f) return
  clearTimeout(fight.timer)
  const s = fight.session
  triggerPoisons(fight, f, 'end')
  fireTriggers(fight, f, /TE/)
  wallsAtTurnEnd(fight, f)
  chTurnEnd(fight, f)
  if (f.alive && f.monster && f.monster.id === 3120 && f.summoner) { journal(fight, `  ${nameOf(f)} explose à la fin de son tour`); sequence(s, f.id, 1, 0, () => kill(fight, f, f)) }
  s.send('GameFightTurnEndMessage', { id: f.id })
  // le client confirme qu'il a fini d'afficher le tour avant de passer au suivant
  fight.waitingReady = true
  s.send('GameFightTurnReadyRequestMessage', { id: f.id })
  // filet de sécurité : le client répond quand il a fini d'animer le tour. À 4 s, un client en retard (onglet en arrière-plan,
  // longues animations) recevait la suite trop tôt et pouvait se figer à la fin du combat (carte jamais rechargée)
  if (!fight.sandbox) fight.readyTimer = setTimeout(() => turnReady(s), 15000)
  checkEnd(fight)
}

// le combattant joué (Roublabot qui explose, personnage tué dans un mur ou par un renvoi…) est mort pendant son tour :
// la main passe aussitôt, sans attendre « Fin du tour »
function endIfDead(fight, f) {
  if (f.alive || fight.phase !== 'fighting' || fight.waitingReady || fight.timeline[fight.turn] !== f) return false
  checkEnd(fight)
  if (fight.phase === 'fighting') endTurn(fight, f)
  return true
}
exports._endIfDead = endIfDead

function turnReady(s) {
  const fight = s.fight
  if (!fight || !fight.waitingReady) return
  fight.waitingReady = false
  clearTimeout(fight.readyTimer)
  if (fight.phase === 'ending') { fight.readyTimer = setTimeout(() => finish(fight, fight.endWon), 600); return } // dernières animations jouées
  nextTurn(fight)
}
exports.turnReady = turnReady

exports.finishTurn = function (s) {
  const fight = s.fight
  if (!fight || fight.phase !== 'fighting') return
  const p = controlled(fight)
  if (fight.timeline[fight.turn] === p) endTurn(fight, p)
}

// ------------------------------------------------------------------ déplacement en combat
exports.move = function (s, keys) {
  const fight = s.fight
  if (!fight) return
  const p = controlled(fight)
  if (fight.phase !== 'fighting' || fight.timeline[fight.turn] !== p) return s.send('GameMapNoMovementMessage', { cellX: 0, cellY: 0 })
  const path = G.expandPath(keys)
  if (path[0] !== p.cell) path.unshift(p.cell)
  const cost = path.length - 1
  const blocked = path.slice(1).some(c => !fightWalkable(fight.map, c) || occupied(fight, c, p))
  if (cost <= 0 || cost > p.mp || blocked) return s.send('GameMapNoMovementMessage', { cellX: 0, cellY: 0 })
  walkPath(fight, p, path)
  if (endIfDead(fight, p)) return
  refreshAlly(fight, p).catch(() => {})
  if (fight.phase === 'fighting') snapshot(fight, `Tour ${fight.round} : ${nameOf(p)} se déplace (${p.mp} PM restants)`, 'action')
}

// ------------------------------------------------------------------ fin de combat
async function finish(fight, playerWon) {
  if (fight.phase === 'ended') return
  fight.phase = 'ended'
  clearTimeout(fight.timer); clearTimeout(fight.readyTimer)
  const s = fight.session
  const p = playerOf(fight)
  const c = p.character
  const monsters = fight.fighters.filter(f => f.team === TEAM_DEFENDER && !f.summoner).map(f => f.monster)
  let xp = 0, loot = { items: {}, kamas: 0 }
  if (playerWon && !fight.lab) {
    xp = soloXp(c.level, p.carac.wisdom, monsters)
    loot = await rollLoot(fight, p.carac.prospecting)
  }
  if (fight.lab) { c.life = null; G.labEnded && G.labEnded(s, playerWon) } // labo : on repart toujours en pleine forme
  else G.setLife(c, playerWon ? p.life : 1) // la vie est conservée après le combat (1 PV en cas de défaite)
  const after = G.xpPreview(c, xp) // niveau / paliers après gain
  // format attendu par le client Touch (ajouté par le proxy d'Ankama) : des instances d'objets
  const lootObjects = Object.entries(loot.items).map(([gid, q], i) => G.T('ObjectItem', { objectGID: Number(gid), quantity: q,
    objectUID: 900000 + i, position: 63, effects: [] }))
  const results = fight.fighters.filter(f => !f.summoner).map(f => f.ally
    ? G.T('FightResultPlayerListEntry', { outcome: playerWon ? 2 : 0, wave: 0, rewards: G.T('FightLoot', { objects: [], kamas: 0 }),
      id: f.id, alive: f.alive, level: f.character.level, additional: [] })
    : f.isPlayer
    ? G.T('FightResultPlayerListEntry', { outcome: playerWon ? 2 : 0, wave: 0,
      rewards: G.T('FightLoot', { objects: lootObjects, kamas: loot.kamas }),
      id: f.id, alive: f.alive, level: after.level,
      additional: [G.T('FightResultExperienceData', { experience: after.xp, showExperience: true,
        experienceLevelFloor: after.floor, showExperienceLevelFloor: true, experienceNextLevelFloor: after.next,
        showExperienceNextLevelFloor: true, experienceFightDelta: xp, showExperienceFightDelta: true,
        experienceForGuild: 0, showExperienceForGuild: false, experienceForMount: 0, showExperienceForMount: false,
        isIncarnationExperience: false, rerollExperienceMul: 1 })] })
    : G.T('FightResultFighterListEntry', { outcome: playerWon ? 0 : 2, wave: 0, rewards: G.T('FightLoot', { objects: [], kamas: 0 }),
      id: f.id, alive: f.alive, level: f.monster.level }))
  s.send('GameFightEndMessage', { duration: Date.now() - fight.started, rewardRate: 100, lootShareLimitMalus: 0,
    results, namedPartyTeamsOutcomes: [],
    entities: fight.fighters.map(f => ({ id: f.id, look: G.T('EntityLook', f.look) })) }) // ajouté par le proxy d'Ankama
  G.log(`combat #${fight.id} terminé : ${playerWon ? `victoire, +${xp} XP, +${loot.kamas} kamas, ${lootObjects.length} objet(s)` : 'défaite'}`)
  if (!playerWon && !fight.lab) G.world.groups[fight.mapId] = [...(G.world.groups[fight.mapId] || []), fight.group] // le groupe revient
  if (s.labAudit) s.labLastFight = fight // batterie de tests : audit encore lisible après la fin
  s.fight = null
  // retour sur la carte, puis application des gains (XP, niveaux, objets, kamas)
  s.send('GameContextDestroyMessage')
  s.send('GameContextCreateMessage', { context: 1 })
  G.sendMap(s, c.mapId)
  if (playerWon && !fight.lab) await G.reward(s, xp, loot)
  else await G.refreshStats(s)
}

exports.abandon = s => s.fight && finish(s.fight, false)

// Commande de test : tue tous les monstres
exports.win = function (s) {
  const fight = s.fight
  if (!fight || fight.phase !== 'fighting') return
  for (const f of fight.fighters.filter(f => !f.isPlayer && f.alive)) {
    f.alive = false
    sequence(s, playerOf(fight).id, 6, 103, () => s.send('GameActionFightDeathMessage', { actionId: 103, sourceId: playerOf(fight).id, targetId: f.id }))
  }
  finish(fight, true)
}

// =================================================================== SORTS
// ------------------------------------------------------------------ géométrie
const P = c => G.cellPos(c)
const cellAt = (x, y) => { const c = G.coordToCell(x, y); return c >= 0 && c < 560 && P(c).x === x && P(c).y === y ? c : -1 }

// Copie de la fonction getLine du client (même résultat de ligne de vue des deux côtés)
function getLine(x1, y1, x2, y2) {
  const r = [], s = { x: x1 + 0.5, y: y1 + 0.5 }, c = { x: x2 + 0.5, y: y2 + 0.5 }, l = { x: 0, y: 0 }
  let d = 0
  if (Math.abs(s.x - c.x) === Math.abs(s.y - c.y)) {
    d = Math.abs(s.x - c.x); l.x = c.x > s.x ? 1 : -1; l.y = c.y > s.y ? 1 : -1
    for (let u = 0; u < d; u++) { r.push({ x: Math.floor(s.x + l.x), y: Math.floor(s.y + l.y) }); s.x += l.x; s.y += l.y }
  } else {
    let p = 'y', h = 'x'
    if (Math.abs(s.x - c.x) > Math.abs(s.y - c.y)) { p = 'x'; h = 'y' }
    d = Math.abs(s[p] - c[p]); l[p] = c[p] >= s[p] ? 1 : -1
    l[h] = c[h] > s[h] ? Math.abs(s[h] - c[h]) / d : -Math.abs(s[h] - c[h]) / d
    for (let f = 0; f < d; f++) {
      let m = []
      const b = Math.round(1e4 * s[h] + 5e3 * l[h]) / 1e4, g = Math.round(1e4 * s[h] + 15e3 * l[h]) / 1e4
      if (Math.floor(b) === Math.floor(g)) {
        m = [Math.floor(s[h] + l[h])]
        if (b === m[0] && g < m[0]) m = [Math.ceil(s[h] + l[h])]
        if (g === m[0] && b < m[0]) m = [Math.ceil(s[h] + l[h])]
      } else if (Math.ceil(b) === Math.ceil(g)) {
        m = [Math.ceil(s[h] + l[h])]
        if (b === m[0] && g < m[0]) m = [Math.floor(s[h] + l[h])]
        if (g === m[0] && b < m[0]) m = [Math.floor(s[h] + l[h])]
      } else m = [Math.floor(b), Math.floor(g)]
      for (const v of m) p === 'x' ? r.push({ x: Math.floor(s.x + l.x), y: v }) : r.push({ x: v, y: Math.floor(s.y + l.y) })
      s.x += l.x; s.y += l.y
    }
  }
  return r
}

function lineOfSight(fight, from, to, caster) {
  const a = P(from), b = P(to)
  const line = getLine(a.x, a.y, b.x, b.y)
  for (let i = 0; i < line.length; i++) {
    const c = cellAt(line[i].x, line[i].y)
    if (c < 0) continue
    const last = i === line.length - 1
    if ((fight.map.cells[c].l & 2) !== 2) return false
    if (!last && occupied(fight, c, caster)) return false
  }
  return true
}

// ------------------------------------------------------------------ zones (rawZone : P, C2, X1, L3, T1, O2, G1, a…)
// Copie des fonctions de forme du client (getSpellEffectZone) : mêmes cases des deux côtés.
const SHAPE_MIN = new Set(['X', 'T', 'C', 'Q', '+', '#', '-', 'U', 'R'])
const ZONE_FN = (() => {
  const circle = (e, t, i, n) => { const o = []; if (i === 0) o.push([e, t]); for (let a = i || 1; a <= n; a++) for (let r = 0; r < a; r++) { const s = a - r; o.push([e + r, t - s], [e + s, t + r], [e - r, t + s], [e - s, t - r]) } return o }
  const cross = (e, t, i, n) => { const o = []; if (i === 0) o.push([e, t]); for (let a = i || 1; a <= n; a++) o.push([e - a, t], [e + a, t], [e, t - a], [e, t + a]); return o }
  const diag = (e, t, i, n) => { const o = []; if (i === 0) o.push([e, t]); for (let a = i || 1; a <= n; a++) o.push([e - a, t - a], [e - a, t + a], [e + a, t - a], [e + a, t + a]); return o }
  const star = (e, t, i, n) => cross(e, t, i, n).concat(diag(e, t, 1, n))
  const ring = (e, t, a) => { const o = [[e - a, t], [e + a, t], [e, t - a], [e, t + a], [e - a, t - a], [e - a, t + a], [e + a, t - a], [e + a, t + a]]; for (let r = 1; r < a; r++) o.push([e + a, t + r], [e + a, t - r], [e - a, t + r], [e - a, t - r], [e + r, t + a], [e - r, t + a], [e + r, t - a], [e - r, t - a]); return o }
  const square = (e, t, i, n) => { const o = []; if (i === 0) o.push([e, t]); for (let a = i || 1; a <= n; a++) o.push(...ring(e, t, a)); return o }
  const contour = (e, t, i, n) => { const o = []; for (let a = i || 1; a <= n; a++) o.push(...ring(e, t, a)); return o }
  const cone = (e, t, i, n, o, a) => { const r = []; for (let s = i; s <= n; s++) { const c = e + s * o, l = t + s * a; r.push([c, l]); for (let d = 1; d <= s; d++) r.push([c + d * a, l - d * o], [c - d * a, l + d * o]) } return r }
  const half = (e, t, i, n, o, a) => { const r = []; if (i === 0) r.push([e, t]); for (let s = i || 1; s <= n; s++) { const c = e - s * o, l = t - s * a; r.push([c + s * a, l - s * o], [c - s * a, l + s * o]) } return r }
  const line = (e, t, i, n, o, a) => { const r = []; for (let s = i; s <= n; s++) r.push([e + o * s, t + a * s]); return r }
  const perp = (e, t, i, n, o, a) => { const r = []; if (i === 0) r.push([e, t]); for (let s = i || 1; s <= n; s++) r.push([e + a * s, t - o * s], [e - a * s, t + o * s]); return r }
  const rect = (e, t, i, n, o, a, r, s) => { const c = []; for (let l = r; l <= s; l++) for (let d = i; d <= n; d++) c.push([e + a * l + o * d, t - o * l + a * d], [e - a * l + o * d, t + o * l + a * d]); return c }
  return {
    X: [cross], L: [line, 1], T: [perp, 1], C: [circle], O: [(e, t, i, n) => circle(e, t, n, n)], '+': [diag], G: [square], B: [square],
    V: [cone, 1], W: [contour], '/': [line, 1], '-': [perp, 1], U: [half, 1], Q: [cross, 0, 1], '#': [diag, 0, 1], '*': [star],
    I: [(e, t, i, n) => circle(e, t, n, 39)], R: [rect, 1],
  }
})()
function zoneCells(fight, caster, target, raw) {
  raw = String(raw || 'P')
  const kind = raw[0]
  if (kind === 'a' || kind === 'A') { const all = []; for (let c = 0; c < 560; c++) all.push(c); return all }
  const p = raw.length > 1 ? raw.slice(1).split(',').map(n => parseInt(n, 10)) : []
  const shape = ZONE_FN[kind]
  if (kind === 'D') { // damier (absent de la table du client) : distances de même parité que la taille
    // (Glyphe Pair D60 / Glyphe Impair D61 du Kimbo, Brasier et Embruns posent D62 et D63 ensemble)
    const size = p[0] || 0, t = P(target), out = []
    for (let c = 0; c < 560; c++) { const q = P(c), d = Math.abs(q.x - t.x) + Math.abs(q.y - t.y); if (d <= size && d % 2 === size % 2) out.push(c) }
    return out
  }
  if (!shape) return [target]
  // parseZone du client : taille 1 par défaut, taille minimale en 2e paramètre pour les formes qui en ont une
  let size = 1, min = 0, minW = 0, width = 1
  if (kind === 'R') { if (p[0] >= 0) size = p[0]; if (p[1] >= 0) width = p[1]; if (p[2] >= 0) min = p[2]; if (p[3] >= 0) minW = p[3] }
  else { if (p.length) size = p[0] || 0; if (p.length >= 2 && SHAPE_MIN.has(kind) || p.length >= 4) min = p[1] || 0 }
  const [fn, directed, noCenter] = shape
  const t = P(target)
  let dx = 0, dy = 0
  if (directed) { const c = P(caster.cell); dx = Math.sign(t.x - c.x); dy = Math.sign(t.y - c.y) }
  const pts = fn(t.x, t.y, noCenter ? min || 1 : min, size, dx, dy, minW, width)
  const out = new Set()
  for (const [x, y] of pts) { const c = cellAt(x, y); if (c >= 0) out.add(c) }
  return [...out]
}

// cibles calculées au moment de l'effet : ressuscité (U), téléporté (T), et masques à # (comme le client, qui y ajoute
// les états posés pendant le lancer : c'est ce qui enchaîne le marquage puis le déclenchement de l'Aura du Bellaphone)
const lateTargets = e => maskHas(e, 'U') || maskHas(e, 'T') || String(e.targetMask || '').includes('#')
const maskHas = (e, k) => String(e.targetMask || '').split(',').map(x => x.trim()).includes(k)
function targetsFor(fight, caster, cells, mask) {
  // masque de cible, mêmes règles que le client (verifySpellEffectMask) :
  // a : alliés, lanceur compris ; g : alliés sans le lanceur ; A : ennemis ; c/C : lanceur ; h/H personnages ; m/M monstres ;
  // i/I invocations ; s/S invocations fixes ; j/J invocations des deux sortes ; l/L joueurs.
  // Conditions : E12/e12 avec/sans l'état, *E12/*e12 sur le lanceur, F/f monstre, B/b classe, V/v seuil de PV, P/p lié ou non par invocation, K porté.
  const parts = String(mask || 'a,A').split('#').join('').split(',').map(x => x.trim()).filter(Boolean)
  const st = (re) => parts.filter(x => re.test(x)).map(x => Number(x.replace(/\D/g, '')))
  const need = st(/^E\d+$/), forbid = st(/^e\d+$/), cNeed = st(/^\*E\d+$/), cForbid = st(/^\*e\d+$/)
  const only = st(/^F\d+$/), not = st(/^f\d+$/), breeds = st(/^B\d+$/), notBreeds = st(/^b\d+$/), lifeAbove = st(/^v\d+$/), lifeBelow = st(/^V\d+$/)
  const related = parts.includes('P'), unrelated = parts.includes('p'), carried = parts.includes('K')
  const byTrigger = parts.includes('O') || parts.includes('o'), revived = parts.includes('U')
  const teleported = parts.includes('T') // téléporté pendant le lancer en cours (client : isFighterTeleported)
  const mid = f => f.monster ? f.monster.id : -1
  if (cNeed.some(s => !hasState(caster, s)) || cForbid.some(s => hasState(caster, s))) return []
  // conditions sur le lanceur (préfixe *) : monstre, classe, seuil de PV (Shushubversion : *F3656 = lancé par ce Shushboul)
  const cOnly = st(/^\*F\d+$/), cNot = st(/^\*f\d+$/), cBreeds = st(/^\*B\d+$/), cNotBreeds = st(/^\*b\d+$/), cAbove = st(/^\*v\d+$/), cBelow = st(/^\*V\d+$/)
  const cMid = caster.monster ? caster.monster.id : -1, cBreed = caster.character ? caster.character.breed : 0, cPct = caster.life / Math.max(1, caster.maxLife) * 100
  if ((cOnly.length && !cOnly.includes(cMid)) || cNot.includes(cMid) || (cBreeds.length && !cBreeds.includes(cBreed)) || cNotBreeds.includes(cBreed) ||
    cAbove.some(v => cPct < v) || cBelow.some(v => cPct >= v)) return []
  // Aura (1.75) : Au / au = dans / hors de l'Aura du lanceur (*Au : le lanceur dans la sienne) ;
  // Bl / bl = lignée du Bellaphone (Bl : l'une de celles citées), Bm / bm = maturité (2 Juvénile, 3 Mature, 4 Vénérable)
  const inAura = parts.includes('Au'), outAura = parts.includes('au')
  if (parts.includes('*Au') && !inAuraOf(fight, caster, caster.id)) return []
  if (parts.includes('*au') && inAuraOf(fight, caster, caster.id)) return []
  const lin = st(/^Bl\d+$/), notLin = st(/^bl\d+$/), mat = st(/^Bm\d+$/), notMat = st(/^bm\d+$/)
  const cLin = st(/^\*Bl\d+$/), cNotLin = st(/^\*bl\d+$/), cMat = st(/^\*Bm\d+$/), cNotMat = st(/^\*bm\d+$/)
  if ((cLin.length && !cLin.includes(lineageOf(caster))) || cNotLin.includes(lineageOf(caster)) ||
    (cMat.length && !cMat.includes(maturityOf(caster))) || cNotMat.includes(maturityOf(caster))) return []
  const kinds = new Set(parts.filter(x => /^[a-zA-Z]$/.test(x) && !'PpKOoUT'.includes(x)))
  // lanceur et cible liés : l'un a invoqué l'autre, ou même invocateur
  const linked = f => f === caster || (!!(f.summoner || caster.summoner) && (f.summoner === caster.summoner || f.summoner === caster.id || caster.summoner === f.id))
  const classes = f => {
    if (f === caster) return 'caC'
    const ally = f.team === caster.team
    if (f.summoner && !f.isPlayer) return !f.maxMp ? (ally ? 'agsj' : 'ASJ') : (ally ? 'agij' : 'AIJ')
    if (f.monster) return ally ? 'agm' : 'AM'
    return ally ? 'gahl' : 'AHL'
  }
  // effet réservé au lanceur (masque « C ») : il le reçoit où qu'il soit
  const onlyCaster = kinds.size > 0 && [...kinds].every(k => k === 'C' || k === 'c')
  return fight.fighters.filter(f => f.alive && (cells.includes(f.cell) || (onlyCaster && f === caster) || byTrigger)).filter(f => {
    if (byTrigger && f.id !== fight._trigBy) return false
    if (revived && f.id !== fight._revived) return false
    if (f === caster && kinds.has('g')) return false
    if (![...classes(f)].some(c => kinds.has(c))) return false
    if (need.some(s => !hasState(f, s)) || forbid.some(s => hasState(f, s))) return false
    if (only.length && !only.includes(mid(f))) return false
    if (not.includes(mid(f))) return false
    const breed = f.character ? f.character.breed : 0
    if (breeds.length && !breeds.includes(breed)) return false
    if (notBreeds.includes(breed)) return false
    const pct = f.life / f.maxLife * 100
    if (lifeAbove.some(v => pct < v) || lifeBelow.some(v => pct >= v)) return false
    if (related && !linked(f)) return false
    if (unrelated && linked(f)) return false
    if (carried && !f.carriedBy) return false
    if (teleported && !(fight._tp && fight._tp.has(f.id))) return false
    if ((inAura || outAura) && inAuraOf(fight, f, caster.id) !== inAura) return false
    if ((lin.length && !lin.includes(lineageOf(f))) || notLin.includes(lineageOf(f))) return false
    if ((mat.length && !mat.includes(maturityOf(f))) || notMat.includes(maturityOf(f))) return false
    return true
  })
}

// ------------------------------------------------------------------ Aura des Bellaphones (mise à jour 1.75)
// Une Aura est un cercle de 1 à 5 cases (taille) autour de son porteur, qui le suit. Elle appartient au Bellaphone qui
// l'a créée (son « propriétaire ») ; Don d'Aura la pose 2 tours sur une autre entité. Le client la dessine comme une
// marque de type 4 (LIVING_AURA) attachée au combattant de la case visée, et retire des Auras d'une même équipe les
// cases qu'elles partagent (auraManager._applyAuraRules) : on fait pareil ici. Les Auras ennemies ne s'annulent pas.
// Sort d'Aura (Souffle de la lignée) : 3057 [élément, taille max, couleur], 3059 [tailles, taille min, groupes] et sa
// zone C<n> (taille de départ), puis des groupes d'un effet par taille (le premier pour la taille 1, le plus fort),
// puis des effets fixes (poussée, attirance), puis l'état d'élément du lanceur (1334 Air, 1335 Eau, 1336 Terre).
// C'est la lecture du client (getAuraEffectInstances : effet 1 + taille + tailles × groupe).
// Déclenchement (3069) : quand les dégâts d'un sort de classe touchent une cible dans l'Aura (sous-sorts 14093 et
// 14089 des sorts du Bellaphone). Une cible n'est touchée qu'une fois par tour du propriétaire ; changer d'élément
// remet ce compte à zéro. 3069 : 0 = règle normale, 1 = ignore la limite sans compter, 2 = ignore la limite et compte.
const BELLAPHONE = 21
// sort initial (Souffle) par lignée et maturité, comme le client (BreedLineageData : Juvénile 1, Mature 70, Vénérable 140)
const LINEAGE_SPELLS = { 1: [13579, 13773, 13797], 2: [13581, 13777, 13801], 3: [13583, 13781, 13805], 4: [13587, 13785, 13809], 5: [13589, 13789, 13813], 6: [13585, 13793, 13817] }
const LINEAGE_NAMES = { 1: 'Émeraude', 2: 'Pourpre', 3: 'Turquoise', 4: 'Ocre', 5: 'Ivoire', 6: 'Ébène' }
const lineageOfChar = c => c && c.breed === BELLAPHONE ? (LINEAGE_SPELLS[c.lineage] ? Number(c.lineage) : 1) : 0
const maturityOfChar = c => !c || c.breed !== BELLAPHONE ? 0 : c.level >= 140 ? 4 : c.level >= 70 ? 3 : 2
const lineageOf = f => f && f.character && !f.illusion ? lineageOfChar(f.character) : 0
const maturityOf = f => f && f.character && !f.illusion ? maturityOfChar(f.character) : 0
const initialSpellOf = c => { const l = lineageOfChar(c); return l ? LINEAGE_SPELLS[l][maturityOfChar(c) - 2] : 0 }
exports.initialSpellOf = initialSpellOf
exports.LINEAGE_NAMES = LINEAGE_NAMES
const AURA_EFFECTS = new Set([3055, 3057, 3059, 3061, 3063, 3065, 3067, 3069, 3073, 3075, 3077, 3079])
const ELEMENT_NAMES = { 0: 'Neutre', 1: 'Terre', 2: 'Feu', 3: 'Eau', 4: 'Air', 5: 'meilleur élément' }

function levelOfSpell(spellId, grade) {
  const sp = DATA && DATA.spells[spellId]
  return sp && DATA.levels[sp.spellLevels[Math.max(0, Math.min(sp.spellLevels.length, grade || 1) - 1)]]
}
// effets d'un niveau que le lancer ne doit pas appliquer lui-même : ils décrivent l'Aura (créée ou changée d'élément)
function auraLayoutSkip(effects) {
  const skip = new Set()
  const first = effects[0] && effects[0].effectId
  if (first === 3055 || first === 3057 || first === 3063) effects.forEach((e, i) => { if (i > 0 && e.effectId !== 950 && e.effectId !== 951) skip.add(i) })
  return skip
}
const auraOf = (fight, ownerId) => fight.auras && fight.auras[ownerId]
function auraZone(fight, a) {
  const bearer = byId(fight, a.bearer)
  if (!bearer || !bearer.alive) return []
  return zoneCells(fight, bearer, bearer.cell, 'C' + a.size)
}
// cases de l'Aura, moins celles partagées avec une autre Aura de la même équipe
function auraCells(fight, a) {
  const own = auraZone(fight, a)
  const others = Object.values(fight.auras || {}).filter(b => b !== a && b.team === a.team)
  if (!others.length) return own
  const taken = new Set(others.flatMap(b => auraZone(fight, b)))
  return own.filter(c => !taken.has(c))
}
const inAuraOf = (fight, f, ownerId) => { const a = auraOf(fight, ownerId); return !!a && auraCells(fight, a).includes(f.cell) }

function auraMsg(fight, a) {
  const bearer = byId(fight, a.bearer)
  const cell = bearer ? bearer.cell : -1
  return G.T('GameActionMark', { markAuthorId: a.owner, markTeamId: a.team, markSpellId: a.spellId, markSpellLevel: 1, markId: a.markId,
    markType: 4, markimpactCell: cell, targetedCell: cell, active: true, effectId: a.effectUid,
    cells: [G.T('GameActionMarkedCell', { cellId: cell, zoneSize: a.size, cellColor: a.color, cellsType: 0 })] })
}
// redessine l'Aura (taille, élément, porteur) : le client n'a pas de message pour la modifier, on la repose
function drawAura(fight, a) {
  if (a.markId) fight.session.send('GameActionFightUnmarkCellsMessage', { actionId: 310, sourceId: a.owner, markId: a.markId })
  a.markId = nextMarkId++
  fight.session.send('GameActionFightMarkCellsMessage', { actionId: 3057, sourceId: a.owner, mark: auraMsg(fight, a) })
}
function removeAura(fight, a, why) {
  if (a.markId) fight.session.send('GameActionFightUnmarkCellsMessage', { actionId: 310, sourceId: a.owner, markId: a.markId })
  delete fight.auras[a.owner]
  if (why) journal(fight, `  Aura de ${nameOf(byId(fight, a.owner) || { name: '?' })} ${why}`)
}

// 3055 / 3057 : crée l'Aura d'après tout le niveau du sort
function createAura(fight, caster, spellId, grade) {
  const lvl = levelOfSpell(spellId, grade)
  if (!lvl) return
  const fx = lvl.effects, e0 = fx[0], e1 = fx[1]
  if (!e1 || e1.effectId !== 3059) return note(e0.effectId, `Aura du sort ${spellId} sans zone (3059)`)
  const sizes = Math.max(1, e1.diceNum || 5), groups = Math.max(1, e1.value || 0)
  const body = fx.slice(2).filter(e => e.effectId !== 950 && e.effectId !== 951)
  const strip = e => { const o = { ...e }; delete o._targets; return o }
  const group = b => body.slice(sizes * b, sizes * (b + 1)).map(strip)
  const old = auraOf(fight, caster.id)
  if (old) removeAura(fight, old)
  const uids = effectUids(lvl.id, false)
  const size = Math.max(1, Math.min(sizes, parseInt(String(e1.rawZone).slice(1), 10) || 1))
  const a = { owner: caster.id, bearer: caster.id, team: caster.team, spellId, grade: grade || 1, sizes, minSize: Math.max(1, e1.diceSide || 1),
    size, initSize: size, groups: Array.from({ length: groups }, (x, b) => group(b)), extra: body.slice(sizes * groups).map(strip),
    element: e0.diceNum, color: e0.value, triggered: [], detach: 0, markId: 0, effectUid: uids[1] || 0,
    // 3055 (Aura de monstre : Présence dévorante de Zabelle…) : se déclenche quand un ennemi y entre ; ses effets durables tombent à la sortie
    onEnter: e0.effectId === 3055, inside: [] }
  a.init = { element: a.element, color: a.color, group: a.groups[0] }
  ;(fight.auras = fight.auras || {})[caster.id] = a
  drawAura(fight, a)
  journal(fight, `  ${nameOf(caster)} : Aura ${ELEMENT_NAMES[a.element] || ''} de taille ${a.size} (${spellName(spellId)})`)
}

// 3069 : l'Aura agit sur ceux qui s'y trouvent
function triggerAura(fight, owner, mode, only) {
  const a = auraOf(fight, owner.id)
  if (!a) return
  const bearer = byId(fight, a.bearer)
  if (!bearer || !bearer.alive) return
  const cells = auraCells(fight, a)
  const inside = only || fight.fighters.filter(f => f.alive && f !== owner && !f.carriedBy && cells.includes(f.cell) && (mode === 1 || mode === 2 || !a.triggered.includes(f.id)))
  if (!inside.length) return
  fight.session.send('GameActionFightTriggerLivingAuraMessage', { actionId: 3069, sourceId: owner.id })
  journal(fight, `  Aura de ${nameOf(owner)} déclenchée (taille ${a.size})`)
  if (mode !== 1) for (const f of inside) if (!a.triggered.includes(f.id)) a.triggered.push(f.id)
  const k = a.size - 1
  const effects = [...a.groups.map(g => g[k]).filter(Boolean), ...a.extra]
  const center = bearer.cell
  for (const e of effects) {
    const targets = targetsFor(fight, owner, inside.map(f => f.cell), e.targetMask).filter(t => inside.includes(t))
    if (!targets.length) continue
    if (PUSH_EFFECTS.has(e.effectId)) { // poussée et attirance de l'Aura : depuis son centre (le porteur)
      const pull = e.effectId === 6 || e.effectId === 1022 || e.effectId === 3029
      const order = [...targets].sort((x, y) => (G.dist(y.cell, center) - G.dist(x.cell, center)) * (pull ? -1 : 1))
      for (const t of order) {
        if (!t.alive || t.cell === center) continue
        const dir = pull ? dirBetween(P(t.cell), P(center)) : dirBetween(P(center), P(t.cell))
        if (dir) pushTarget(fight, owner, t, e.diceNum || 1, pull, { dir, pullDamage: e.effectId === 3029 })
      }
      continue
    }
    applyEffect(fight, owner, center, { ...e, rawZone: 'P', triggers: 'I', _targets: targets }, false, a.spellId)
  }
}

// 3073 : repousse hors de l'Aura (sans dommages de collision) ; 3075 : attire jusqu'à l'Aura
// collide : Emblème Bellaphone : Ire (état 1338, variante diceSide 1 de 3073) : « la poussée provoque des dommages de collision »
function pushOutOfAura(fight, owner, t, pull, collide) {
  const a = auraOf(fight, owner.id)
  const bearer = a && byId(fight, a.bearer)
  if (!bearer || t === bearer) return
  const d = G.dist(bearer.cell, t.cell)
  if (pull) {
    if (d <= a.size) return
    const dir = dirBetween(P(t.cell), P(bearer.cell))
    if (dir) pushTarget(fight, owner, t, (d - a.size) * dir.step, true, { dir, noDamage: true })
  } else {
    if (d > a.size) return
    const dir = dirBetween(P(bearer.cell), P(t.cell))
    if (dir) pushTarget(fight, owner, t, (a.size - d + 1) * dir.step, false, { dir, noDamage: !collide })
  }
}

function auraEffect(fight, caster, cell, e, targets, spellId) {
  const id = e.effectId
  if (id === 3055 || id === 3057) return createAura(fight, caster, spellId, e._grade || 1)
  if (id === 3059) return // lu avec 3057
  const a = auraOf(fight, caster.id)
  if (id === 3073 || id === 3075) { for (const t of targets) if (t.alive) pushOutOfAura(fight, caster, t, id === 3075, id === 3073 && e.diceSide === 1); return }
  if (!a) return
  if (id === 3061) { // taille de l'Aura
    const size = Math.max(a.minSize, Math.min(a.sizes, a.size + (e.diceNum || 0)))
    if (size === a.size) return
    a.size = size; drawAura(fight, a)
    return journal(fight, `  Aura de ${nameOf(caster)} : taille ${size}`)
  }
  if (id === 3063) { // élément : nouveau groupe de dommages (les effets suivants du sort), compte des déclenchements remis à zéro
    const lvl = levelOfSpell(spellId, e._grade || 1)
    const fx = (lvl && lvl.effects) || []
    const group = fx.slice(1, 1 + a.sizes).map(x => { const o = { ...x }; delete o._targets; return o })
    if (group.length === a.sizes) a.groups[0] = group
    if (a.element !== e.diceNum) a.triggered = []
    a.element = e.diceNum; a.color = e.value || a.color
    drawAura(fight, a)
    return journal(fight, `  Aura de ${nameOf(caster)} : élément ${ELEMENT_NAMES[a.element] || a.element}`)
  }
  if (id === 3067) { // Vocalises : taille et élément de départ ; le compte n'est remis à zéro que si l'élément change
    if (a.element !== a.init.element) a.triggered = []
    a.size = a.initSize; a.element = a.init.element; a.color = a.init.color; a.groups[0] = a.init.group
    drawAura(fight, a)
    return journal(fight, `  Aura de ${nameOf(caster)} réinitialisée`)
  }
  if (id === 3069) {
    // Don d'Aura : « déclenche l'Aura une fois posée » alors que 3069 vient avant 3065 dans le sort
    const lvl = levelOfSpell(spellId, e._grade || 1)
    if (lvl && lvl.effects.some(x => x.effectId === 3065)) { fight._auraAfterDetach = e.diceNum || 0; return }
    return triggerAura(fight, caster, e.diceNum || 0)
  }
  if (id === 3065) { // Don d'Aura : sur la cible pour 2 tours, ou retour sur le lanceur
    const t = targets.find(x => x.alive) || caster
    a.bearer = t.id
    a.detach = t === caster ? 0 : (e.duration > 0 ? e.duration : 2)
    drawAura(fight, a)
    journal(fight, t === caster ? `  ${nameOf(caster)} rappelle son Aura` : `  Aura de ${nameOf(caster)} posée sur ${nameOf(t)} (${a.detach} tours)`)
    const mode = fight._auraAfterDetach
    delete fight._auraAfterDetach
    if (mode !== undefined) triggerAura(fight, caster, mode)
    return
  }
  if (id === 3079) return removeAura(fight, a, 'dissipée')
  note(id, 'effet d\'Aura pas encore géré')
}

// début du tour du propriétaire : compte des déclenchements remis à zéro, Aura posée ailleurs qui revient au bout de 2 tours
function auraTurnStart(fight, f) {
  const a = auraOf(fight, f.id)
  if (!a) return
  a.triggered = []
  if (a.detach > 0 && --a.detach <= 0) { a.bearer = a.owner; drawAura(fight, a); journal(fight, `  L'Aura revient sur ${nameOf(f)}`) }
}
// Auras de monstre (3055) : un ennemi qui entre la déclenche sur lui ; en sortant, il perd ce qu'elle lui a donné
// (Présence dévorante : −25 % de vitalité tant qu'on est dedans). Appelé en fin de séquence, comme les glyphes-auras.
function auraEntries(fight) {
  for (const a of Object.values(fight.auras || {}).filter(a => a.onEnter)) {
    const owner = byId(fight, a.owner), bearer = byId(fight, a.bearer)
    if (!owner || !owner.alive || !bearer || !bearer.alive) continue
    const cells = auraCells(fight, a)
    const now = fight.fighters.filter(f => f.alive && f.team !== owner.team && !f.carriedBy && cells.includes(f.cell))
    for (const f of fight.fighters) {
      if (now.includes(f) || !a.inside.includes(f.id)) continue
      for (const b of [...(f.buffs || [])].filter(b => b.livingAura === a.owner)) {
        removeBuff(f, b, fight)
        fight.session.send('GameActionFightDispelBoostMessage', { actionId: 951, sourceId: b.sourceId, targetId: f.id, boostUID: b.uid })
      }
    }
    const fresh = now.filter(f => !a.inside.includes(f.id))
    a.inside = now.map(f => f.id)
    for (const f of fresh) {
      const before = new Set(f.buffs || [])
      triggerAura(fight, owner, 1, [f])
      for (const b of (f.buffs || []).filter(b => !before.has(b))) { b.livingAura = a.owner; if (b.turns >= 999) b.turns = 999 }
    }
  }
}
// mort : l'Aura du mort disparaît ; celle qu'il portait revient à son propriétaire
function auraOnDeath(fight, f) {
  for (const a of Object.values(fight.auras || {})) {
    if (a.owner === f.id) removeAura(fight, a, 'disparaît')
    else if (a.bearer === f.id) { a.bearer = a.owner; a.detach = 0; drawAura(fight, a) }
  }
}
// début du combat : chaque Bellaphone lance le Souffle de sa lignée (son « sort initial »)
function castInitialSpells(fight) {
  for (const f of fight.fighters.filter(f => f.alive && lineageOf(f))) {
    const spellId = initialSpellOf(f.character)
    if (spellId) sequence(fight.session, f.id, 1, 0, () => castSub(fight, f, f.cell, spellId, 1))
  }
}

// ------------------------------------------------------------------ effets
const ELEMENT = { // effectId -> [élément, caractéristique]
  96: ['water', 'chance'], 97: ['earth', 'strength'], 98: ['air', 'agility'], 99: ['fire', 'intelligence'], 100: ['neutral', 'strength'],
  91: ['water', 'chance'], 92: ['earth', 'strength'], 93: ['air', 'agility'], 94: ['fire', 'intelligence'], 95: ['neutral', 'strength'],
}
// effets aléatoires (champ random, en %) : un seul par groupe est tiré à chaque lancer (Boomerang perfide : un élément sur quatre)
function randomSkip(effects) {
  const skip = new Set(), groups = {}
  effects.forEach((e, i) => { if (e.random > 0) (groups[e.group || 0] = groups[e.group || 0] || []).push(i) })
  for (const list of Object.values(groups)) {
    const total = list.reduce((t, i) => t + effects[i].random, 0)
    let r = Math.random() * Math.max(100, total), keep = -1
    for (const i of list) { if (r < effects[i].random) { keep = i; break } r -= effects[i].random }
    for (const i of list) if (i !== keep) skip.add(i)
  }
  return skip
}
exports._randomSkip = randomSkip
const roll = e => { const a = e.diceNum || 0, b = e.diceSide || 0; return b > a ? a + Math.floor(Math.random() * (b - a + 1)) : a }

// efficacité d'une zone selon la distance au centre, en % (client : getShapeEfficiency, parseZone)
// « X2,1,20,3 » : taille, taille minimale, perte par case, nombre de cases maximum ; par défaut 10 % sur 4 cases
const MIN_SIZE_ZONES = 'XTCQ+#-UR'
function zoneEfficiency(raw, center, cell) {
  const shape = raw[0]
  if ('AaZIOP;l'.includes(shape)) return 100
  const a = raw.slice(1).split(',').filter(x => x !== '').map(Number)
  const hasMin = MIN_SIZE_ZONES.includes(shape)
  let size = a.length ? a[0] : 1, min = 0, eff = 10, max = 4
  if (shape === 'R') { min = a[2] || 0; if (a[4] !== undefined) eff = a[4]; if (a[5] !== undefined) max = a[5] }
  else if (a.length === 2) { if (hasMin) min = a[1]; else eff = a[1] }
  else if (a.length === 3) { if (hasMin) { min = a[1]; eff = a[2] } else { eff = a[1]; max = a[2] } }
  else if (a.length >= 4) { min = a[1]; eff = a[2]; max = a[3] }
  const p = P(center), q = P(cell), dx = Math.abs(p.x - q.x), dy = Math.abs(p.y - q.y)
  const d = 'BVGW'.includes(shape) ? Math.max(dx, dy) : '-+U'.includes(shape) ? (dx + dy) / 2 : dx + dy
  if (size <= 0 || size >= 50 || d > size || eff <= 0) return 100
  if (hasMin) return d <= min ? 100 : Math.max(0, 100 - Math.min(d - min, max) * eff)
  return Math.max(0, 100 - Math.min(d, max) * eff)
}

let lastRaw = null
// Résistances de la cible, comme le client (_computeDamage) : fixes (et résistance critique) retirées d'abord, puis les %.
// Un personnage (allié compris) ne dépasse pas 50 % en combat (MAX_RESISTANCE du client) ; les monstres vont jusqu'à 100 %.
const MAX_RESIST_PLAYER = 50
function resPct(t, el) { const r = (t.res && t.res[el]) || 0; return Math.min(t.isPlayer ? MAX_RESIST_PLAYER : 100, r) }
function resist(t, el, v, extra = 0) {
  v = v - ((t.fixedRes && t.fixedRes[el]) || 0) - extra
  return Math.max(0, Math.floor(Math.max(0, v) * (100 - resPct(t, el)) / 100))
}
exports._resist = resist
function computeDamage(caster, target, e, crit) {
  const [el, stat] = ELEMENT[e.effectId]
  const maxi = (caster.buffs || []).some(b => b.kind === 'maximize')
  const mini = (caster.buffs || []).some(b => b.kind === 'minimize')
  let v = maxi ? Math.max(e.diceNum || 0, e.diceSide || 0) : mini ? (e.diceNum || 0) : roll(e)
  const jet = v
  // « augmente les dégâts de base du sort » (Iop : Épée du Jugement, Colère…)
  if (e._spell != null) for (const b of (caster.buffs || []).filter(b => b.kind === 'spellBoost' && b.spell === e._spell)) v += b.value
  // puissance des sorts (1054, Tir Puissant…) : pas pour l'arme (e._center)
  const pow = caster.carac.power + (e._center === undefined ? caster.carac.spellPower || 0 : 0)
  v = Math.floor(v * (100 + Math.max(0, caster.carac[stat]) + pow) / 100) + caster.carac.damages + ((caster.carac.elemDamages || {})[el] || 0)
  if (crit) v += caster.carac.critDamage || 0
  if (e._at !== undefined && e._center === undefined && e.rawZone) v = Math.floor(v * zoneEfficiency(e.rawZone, e._at, target.cell) / 100)
  if (e._center !== undefined && target.cell !== e._center) v = Math.floor(v * 0.75)
  if (e._center === undefined && caster.carac.spellPct) v = Math.floor(v * (100 + caster.carac.spellPct) / 100) // % dommages aux sorts
  const combo = e._combo || caster._combo // mur ou explosion de bombes : combo de la chaîne
  if (combo) v = Math.floor(v * (100 + combo) / 100)
  const melee = G.dist(caster.cell, target.cell) <= 1
  const pct = (melee ? caster.carac.meleePct || 0 : caster.carac.rangePct || 0) + (e._center !== undefined ? caster.carac.weaponPct || 0 : 0)
    - (melee ? target.carac.meleeResist || 0 : target.carac.rangeResist || 0) - (caster.carac.finalMalus || 0) - (e._center === undefined ? target.carac.spellResist || 0 : 0)
  if (pct) v = Math.floor(v * Math.max(0, 100 + pct) / 100)
  lastRaw = { v, el, jet, crit: !!crit, pw: Math.max(0, caster.carac[stat]) + pow, fx: caster.carac.damages + ((caster.carac.elemDamages || {})[el] || 0) } // dommages avant les résistances de la cible : base des éclaboussures (1123 à 1128, client : damageWithoutResist)
  v = resist(target, el, v, crit ? (target.carac && target.carac.critResist) || 0 : 0) // résistance critique : retirée des coups critiques, avec les fixes
  return Math.max(0, v)
}

// Audit pour la batterie de tests (s.labAudit) : lancers, coups (dégâts bruts avant résistances), tours des monstres
function audit(fight, o) { if (fight.session && fight.session.labAudit) (fight.audit = fight.audit || []).push({ r: fight.round, ...o }) }
exports._audit = audit
function loseLife(fight, source, target, amount, effectId) {
  const s = fight.session
  const raw0 = lastRaw, amount0 = amount
  if (target.illusion) { if (target.alive) { journal(fight, `  ${nameOf(target)} était une illusion`); kill(fight, source, target) } return 0 }
  // le vrai lanceur touché : ses illusions disparaissent (retour de l'utilisateur, 7 décembre 2026)
  if (amount > 0 && fight.fighters.some(x => x.alive && x.illusion && x.summoner === target.id)) {
    journal(fight, `  ${nameOf(target)} est touché : ses illusions disparaissent`)
    for (const x of fight.fighters.filter(x => x.alive && x.illusion && x.summoner === target.id)) kill(fight, source, x)
  }
  // interception (Sacrifice) : le protecteur encaisse à la place de la cible
  const icp = !fight._intercepting && (target.buffs || []).find(b => b.kind === 'intercept')
  const guard = icp && byId(fight, icp.sourceId)
  if (guard && guard.alive && guard !== target) {
    fight._intercepting = true
    try {
      journal(fight, `  ${nameOf(guard)} intercepte les dommages destinés à ${nameOf(target)}`)
      return loseLife(fight, source, guard, amount, effectId)
    } finally { fight._intercepting = false }
  }
  // partage des dommages (1061, Harmonie de Hanshi et Shihan) : le coup est réparti entre tous ceux qui partagent
  const share = !fight._sharing && amount > 0 && (target.buffs || []).find(b => b.kind === 'share')
  if (share) {
    const group = fight.fighters.filter(x => x.alive && (x.buffs || []).some(b => b.kind === 'share' && b.group === share.group))
    if (group.length > 1) {
      fight._sharing = true
      try {
        const part = Math.ceil(amount / group.length)
        journal(fight, `  dommages partagés entre ${group.map(nameOf).join(', ')} (${part} chacun)`)
        let total = 0
        for (const x of group) total += loseLife(fight, source, x, part, effectId) || 0
        return total
      } finally { fight._sharing = false }
    }
  }
  // dommages indirects (glyphe, piège, poison de début ou de fin de tour) : bonus du lanceur (Dofus Ébène) et de la cible
  const ctx = fight._ctx || {}
  if (amount > 0 && (ctx.glyph || ctx.trap || ctx.wall || ctx.phase || source._combo !== undefined)) { // explosion de bombe : indirecte aussi pour le client
    const author = source && source.summoner ? byId(fight, source.summoner) || source : source
    const pct = ((author && author.carac && author.carac.indirectPct) || 0) + ((target.carac && target.carac.indirectResist) || 0)
    if (pct) amount = Math.max(0, Math.floor(amount * (100 + pct) / 100))
  }
  const melee = G.dist(source.cell, target.cell) <= 1
  const wasInvulnerable = hasState(target, 56) // le coup qui déclenche une vulnérabilité (Harebourg) reste absorbé
  bossOnHit(fight, source, target)
  // dommages renvoyés (107) : pas une attaque, ils ne déclenchent rien chez celui qui les reçoit (le client lie les déclencheurs aux
  // effets d'un sort ; Glace de pic de Missiz Frizz attirait le joueur qui avait du renvoi quand elle le frappait)
  if (wasInvulnerable && amount > 0 && !fight._reflecting) { // les passifs de boss réagissent aux coups même s'ils sont absorbés
    fight._lastHit = amount; fight._lastHitEffect = effectId; fight._lastRaw = lastRaw || { v: amount, el: 'neutral' }; lastRaw = null
    fireTriggers(fight, target, damageEvent(fight, source, target, effectId), source)
  }
  if (wasInvulnerable || hasState(target, 56) || hasState(target, 320) || (melee && hasState(target, 192)) || (!melee && (hasState(target, 193) || hasState(target, 1277)))) amount = 0
  for (const b of (target.buffs || []).filter(b => b.kind === 'mult')) amount = Math.floor(amount * b.value / 100) // dommages subis x%
  if (source !== target && !fight._reflecting) {
    const melee0 = G.dist(source.cell, target.cell) <= 1
    // esquive en reculant (9) : x % de chances d'éviter un coup au corps à corps en reculant
    const dodge = melee0 && (target.buffs || []).find(b => b.kind === 'dodgeBack')
    if (dodge && Math.random() * 100 < dodge.pct) {
      journal(fight, `  ${nameOf(target)} esquive en reculant`)
      pushTarget(fight, source, target, dodge.cells, false)
      return 0
    }
    // quitte ou double (79) : x % de chances de dommages multipliés, sinon soigné
    const gamble = (target.buffs || []).find(b => b.kind === 'gamble')
    if (gamble) {
      if (Math.random() * 100 < gamble.pct) amount = Math.floor(amount * gamble.mul)
      else { gainLife(fight, target, target, Math.floor(amount * gamble.heal), 108); return 0 }
    }
    // renvoi de dommages (107) : une partie des dommages repart vers l'attaquant
    const reflect = (target.buffs || []).filter(b => b.kind === 'reflect').reduce((t, b) => t + b.value, (target.carac && target.carac.reflect) || 0)
    if (reflect > 0 && source.alive) {
      const back = Math.min(amount, reflect)
      amount -= back
      fight._reflecting = true
      try { journal(fight, `  ${nameOf(target)} renvoie ${back} dommages`); loseLife(fight, target, source, back, 107) } finally { fight._reflecting = false }
    }
  }
  amount = armorReduce(fight, source, target, amount)
  const shieldLoss = Math.min(target.shield || 0, amount)
  if (shieldLoss) { target.shield -= shieldLoss; amount -= shieldLoss }
  const loss = Math.min(target.life, amount)
  if (loss > 0 || shieldLoss > 0) { chHurt(fight, target); if (target.invis) invisSeen(fight, target) } // un invisible touché est localisé
  target.life -= loss
  target.lastDamage = loss
  if (loss > 0) { fight._lastHit = loss; fight._lastHitEffect = effectId; fight._lastRaw = lastRaw || { v: loss, el: 'neutral' }; lastRaw = null }
  // 2850 « splash de bouclier » (Aura Protectrice, Bouclier Protecteur…) : l'auteur des dommages gagne x % de ce qu'il inflige en bouclier
  const splash = source && source !== target && (source.buffs || []).filter(b => b.kind === 'splashShield').reduce((a, b) => a + b.value, 0)
  if (splash && loss + shieldLoss > 0) addBuff(fight, source, source, { effectId: 1040, diceNum: Math.floor((loss + shieldLoss) * splash / 100), diceSide: 0, value: 0, duration: 1, targetMask: 'C', triggers: 'I' }, 0)
  chDamage(fight, source, target, loss, effectId)
  // érosion : une part des dégâts réduit les PV max (10 % de base, + les bonus d'érosion de la cible)
  const erosionPct = Math.min(50, 10 + (target.carac.erosion || 0))
  const eroded = target.life > 0 ? Math.min(Math.floor(loss * erosionPct / 100), target.maxLife - target.life) : 0
  if (eroded > 0) { target.maxLife -= eroded; target.eroded = (target.eroded || 0) + eroded }
  if (shieldLoss) s.send('GameActionFightLifeAndShieldPointsLostMessage', { actionId: effectId, effectId, sourceId: source.id, targetId: target.id, loss, permanentDamages: eroded, elementId: 0, shieldLoss })
  else s.send('GameActionFightLifePointsLostMessage', { actionId: effectId, effectId, sourceId: source.id, targetId: target.id, loss, permanentDamages: eroded, elementId: 0 })
  audit(fight, { k: 'hit', src: source && source.id, tg: target.id, loss, shield: shieldLoss, amt: amount0, raw: raw0 ? raw0.v : null, el: raw0 ? raw0.el : null, jet: raw0 ? raw0.jet : null, crit: raw0 ? raw0.crit : null, pw: raw0 ? raw0.pw : null, fx: raw0 ? raw0.fx : null, eff: effectId, sp: fight._castSpell == null ? null : fight._castSpell, ind: !!(fight._ctx && (fight._ctx.glyph || fight._ctx.trap || fight._ctx.wall || fight._ctx.phase)) })
  journal(fight, `  ${nameOf(target)} : −${loss} PV${shieldLoss ? ` (−${shieldLoss} bouclier)` : ''}${eroded ? ` (−${eroded} PV max)` : ''} → ${target.life}/${target.maxLife}`)
  if (target.life > 0 && loss > 0) for (const b of (target.buffs || []).filter(b => b.kind === 'punish')) {
    const gain = b.cap ? Math.min(loss, b.cap - b.gained) : loss
    if (gain <= 0) continue
    b.gained += gain
    addBuff(fight, target, target, { effectId: b.statEffect, diceNum: gain, diceSide: 0, duration: b.gainTurns, triggers: 'I', targetMask: 'C' }, b.spellId)
  }
  if (target.life <= 0) kill(fight, source, target)
  // un coup élémentaire entièrement résisté (0 PV) déclenche quand même « dommages subis » : Offrande des Shushbouls
  // (500 % de résistance dans leur élément, frappées dans cet élément pour en prendre le contrôle)
  else if (!fight._reflecting && (loss > 0 || (!wasInvulnerable && ELEMENT[effectId] && source !== target))) fireTriggers(fight, target, damageEvent(fight, source, target, effectId), source)
  return loss
}
function gainLife(fight, source, target, amount, effectId) {
  for (const b of (target.buffs || []).filter(b => b.kind === 'healMult')) amount = Math.floor(amount * b.value / 100)
  const gain = Math.min(target.maxLife - target.life, Math.max(0, amount))
  if (gain <= 0) return 0
  target.life += gain
  chHeal(fight, source, target, gain)
  journal(fight, `  ${nameOf(target)} : +${gain} PV → ${target.life}/${target.maxLife}`)
  fight.session.send('GameActionFightLifePointsGainMessage', { actionId: effectId, effectId, sourceId: source.id, targetId: target.id, delta: gain })
  fireTriggers(fight, target, { kind: 'heal', ally: source.team === target.team }, source)
  if (source && source.alive) fireTriggers(fight, source, { kind: 'healDone', ally: source.team === target.team }, target) // Fanfaronnade
  return gain
}
function kill(fight, source, target) {
  if (!target._exploding) fireTriggers(fight, target, { kind: 'death' }, source) // Poudre, Contrat… : sauf bombe déjà en train d'exploser
  if (!target.alive) return
  target.alive = false
  bossOnKill(fight, source, target)
  ;(fight.deaths = fight.deaths || []).push(target.id)
  if (isTeam(target)) fight.teamDeaths = (fight.teamDeaths || 0) + 1 // score de l'Ascension (les résurrections n'effacent pas la mort)
  chKill(fight, source, target)
  journal(fight, `  ✝ ${nameOf(target)} meurt`)
  fight.session.send('GameActionFightDeathMessage', { actionId: 103, sourceId: source.id, targetId: target.id })
  for (const m of [...(fight.marks || [])].filter(m => m.author === target.id)) removeMark(fight, m)
  auraOnDeath(fight, target)
  for (const f of fight.fighters.filter(x => x.alive && x.summoner === target.id)) kill(fight, source, f)
  if (source !== target) fireTriggers(fight, source, { kind: 'kill', ally: source.team === target.team })
}

// Retire d'une cible les effets d'un sort donné (« Enlève les effets du sort »)
function removeSpellEffects(fight, caster, t, spellId) {
  const list = (t.buffs || []).filter(b => b.spellId === Number(spellId))
  if (!list.length) return
  for (const b of list) removeBuff(t, b, fight)
  fight.session.send('GameActionFightDispellSpellMessage', { actionId: 406, sourceId: caster.id, targetId: t.id, spellId: Number(spellId) })
  journal(fight, `  ${nameOf(t)} : effets de ${DATA && DATA.spells[spellId] ? DATA.spells[spellId].nameId : 'un sort'} retirés`)
}
// ------------------------------------------------------------------ bombes (Roublard)
// Activer une bombe : elle explose (sort d'explosion, renforcé par son combo), puis déclenche les bombes voisines (réaction en chaîne)
// Une bombe explose avec les caractéristiques de son Roublard au moment de l'explosion, bonus du combat compris (client : retrieveStats
// lit getTotalStat du personnage pour une bombe ; vidéo du Comte : mur et explosions au même niveau). Avant : celles du moment de la pose.
// Un bonus ou un malus reçu par la bombe elle-même (écart avec sa pose, `posed`) s'ajoute.
const BOMB_STATS = ['strength', 'intelligence', 'chance', 'agility', 'power', 'damages', 'crit', 'critDamage']
function bombCarac(fight, bomb) {
  const owner = byId(fight, bomb.summoner)
  const out = { spellPct: 0 } // celui de la bombe est son combo, compté à part
  if (!owner || !owner.carac) return out
  for (const k of BOMB_STATS) out[k] = (owner.carac[k] || 0) + (bomb.posed ? (bomb.carac[k] || 0) - (bomb.posed[k] || 0) : 0)
  out.elemDamages = { ...(owner.carac.elemDamages || {}) }
  for (const k of ['spellPct', 'spellPower', 'meleePct', 'rangePct']) out[k] = owner.carac[k] || 0
  return out
}
function explodeBomb(fight, by, bomb) {
  const sb = bomb.monster && DATA.bombs && DATA.bombs[bomb.monster.id]
  if (!sb || !bomb.alive || bomb._exploding) return
  bomb._exploding = true
  const grade = bomb.monster.grade || 1
  // toutes les bombes de la réaction en chaîne explosent avec le combo cumulé (client : getComboCoeffBomb)
  const first = fight._chainCombo === undefined
  if (first) fight._chainCombo = bombChain(fight, bomb).reduce((n, b) => n + (b.carac.spellPct || 0), 0)
  const combo = fight._chainCombo, own = bomb.carac
  // « Combo : +N% dommages d'explosion » dans le chat du jeu, une fois par réaction en chaîne
  if (first && combo) fight.session.send('TextInformationMessage', { msgType: 7, msgId: 1, parameters: [String(combo)], text: "Combo : +%1% dommages d'explosion" })
  try {
    journal(fight, `  ${nameOf(bomb)} explose${combo ? ` (combo +${combo} %)` : ''}`)
    bomb.carac = { ...own, ...bombCarac(fight, bomb) }; bomb._combo = combo
    castSub(fight, bomb, bomb.cell, sb.explodSpellId, grade)
    bomb.carac = own; delete bomb._combo
    if (bomb.alive) kill(fight, by, bomb)
    castSub(fight, bomb, bomb.cell, sb.chainReactionSpellId, grade)
  } finally {
    bomb.carac = own; delete bomb._combo
    if (first) delete fight._chainCombo
  }
}

// ------------------------------------------------------------------ porter / lancer (Pandawa)
function carry(fight, carrier, t) {
  if (carrier === t || carrier.carrying || t.carriedBy || !can(t, 'canBeCarried') || UNMOVABLE.some(st => hasState(t, st))) return
  if (G.dist(carrier.cell, t.cell) !== 1) return
  if (t.illusion) return vanishIllusion(fight, carrier, t)
  carrier.carrying = t.id; t.carriedBy = carrier.id
  fight.session.send('GameActionFightCarryCharacterMessage', { actionId: 50, sourceId: carrier.id, targetId: t.id, cellId: carrier.cell })
  leaveCells(t, t.cell); t.cell = carrier.cell
  addState(fight, carrier, carrier, { value: 3, duration: -1 }, 0)
  addState(fight, carrier, t, { value: 8, duration: -1 }, 0)
  journal(fight, `  ${nameOf(carrier)} porte ${nameOf(t)}`)
}
function throwCarried(fight, carrier, cell) {
  const t = carrier.carrying && byId(fight, carrier.carrying)
  if (!t) return
  if (occupied(fight, cell, t) || !fightWalkable(fight.map, cell)) return
  carrier.carrying = null; t.carriedBy = null
  fight.session.send('GameActionFightThrowCharacterMessage', { actionId: 51, sourceId: carrier.id, targetId: t.id, cellId: cell })
  t.cell = cell
  removeState(fight, carrier, carrier, 3); removeState(fight, carrier, t, 8)
  journal(fight, `  ${nameOf(carrier)} lance ${nameOf(t)} en case ${cell}`)
}

// Ramène le dernier allié mort (pas une invocation) sur la case visée, avec x % de ses PV
function revive(fight, caster, cell, pct) {
  if (occupied(fight, cell) || !fightWalkable(fight.map, cell)) return null
  const id = [...(fight.deaths || [])].reverse().find(id => { const f = byId(fight, id); return f && !f.alive && f.team === caster.team && !f.summoner })
  const f = id && byId(fight, id)
  if (!f) return null
  fight.deaths = fight.deaths.filter(x => x !== id)
  f.alive = true; f.cell = cell; f.buffs = []
  f.life = Math.max(1, Math.floor(f.maxLife * pct / 100))
  fight.session.send('GameActionFightSummonMessage', { actionId: 780, sourceId: caster.id, summon: fighterInfos(f) })
  fight.session.send('GameFightTurnListMessage', turnList(fight))
  journal(fight, `  ${nameOf(caster)} ramène ${nameOf(f)} (${f.life}/${f.maxLife} PV)`)
  return f
}
// 1034 : ramène le dernier mort. Zone en anneau (Sylargh) : à 6 cases à droite, puis dans le sens horaire
function reviveZombie(fight, caster, cell, e) {
  if (!(fight.deaths || []).length) return
  let to = cell
  if ((e.rawZone || 'P')[0] !== 'P') {
    const C = P(caster.cell), free = []
    for (let d = 6; d <= 10 && !free.length; d++) for (let dx = -d; dx <= d; dx++) for (const dy of new Set([d - Math.abs(dx), Math.abs(dx) - d])) {
      const c = cellAt(C.x + dx, C.y + dy)
      if (c >= 0 && !occupied(fight, c) && fightWalkable(fight.map, c)) free.push({ c, a: (Math.atan2(dx - dy, dx + dy) + 2 * Math.PI) % (2 * Math.PI) })
    }
    if (!free.length) return
    to = free.sort((x, y) => x.a - y.a)[0].c
  }
  const f = revive(fight, caster, to, e.diceNum || 20)
  if (!f) return
  fight._revived = f.id
  // le zombie devient une invocation du boss et joue juste après celui qui l'a ramené : à son début de tour, Zombigre
  // ramène le mort suivant, et ainsi de suite (avant le 7 décembre 2026, il gardait sa place dans la frise et son tour,
  // sauté par l'effet 140, ne déclenchait rien : un seul mort ramené)
  f.summoner = caster.summoner || caster.id
  const tl = fight.timeline, cur = tl[fight.turn]
  tl.splice(tl.indexOf(f), 1); tl.splice(tl.indexOf(caster) + 1, 0, f)
  fight.turn = Math.max(0, tl.indexOf(cur))
  fight.session.send('GameFightTurnListMessage', turnList(fight))
  addState(fight, caster, f, { value: 74, duration: -1 }, 0)
  // son explosion est due dès qu'il revient, même s'il meurt avant de jouer
  if (DATA.spells[3608]) addBuff(fight, f, f, { effectId: 793, diceNum: 3608, diceSide: 1, value: 0, duration: -1, triggers: 'X', targetMask: 'C', rawZone: 'P' }, 3607)
}

// PA/PM utilisés qui font perdre des PV (Abraknyde, Champa…)
function painFor(fight, f, on, used) {
  for (const b of (f.buffs || []).filter(b => b.kind === 'pain' && b.on === on)) {
    const n = Math.floor(used / Math.max(1, b.per))
    if (n > 0 && f.alive) loseLife(fight, byId(fight, b.sourceId) || f, f, n * b.dmg, b.el)
  }
}

// Téléportation d'un combattant sur une case (si elle est libre et qu'il peut être déplacé)
// Une illusion (Multicomte, Roublardise) qu'on déplace disparaît, seul le vrai lanceur bouge (retour de l'utilisateur et vidéo du
// Comte, tour 9 : l'Aimantation efface les trois illusions et attire le vrai)
function vanishIllusion(fight, source, f) {
  journal(fight, `  ${nameOf(f)} était une illusion : elle disparaît`)
  kill(fight, source, f)
}
function teleport(fight, source, f, cell, why, back) {
  if (cell == null || cell < 0 || cell === f.cell || occupied(fight, cell) || !fightWalkable(fight.map, cell)) return
  if (UNTELEPORTABLE.some(st => hasState(f, st)) || (source !== f && !can(f, 'canSwitchPos'))) return
  if (f.illusion) return vanishIllusion(fight, source, f)
  fight.session.send('GameActionFightTeleportOnSameMapMessage', { actionId: 4, sourceId: source.id, targetId: f.id, cellId: cell })
  journal(fight, `  ${nameOf(f)} ${why} : case ${f.cell} → ${cell}`)
  if (back) f.hist = historyOf(f).slice(0, -1); else leaveCells(f, f.cell)
  f.cell = cell
  ;(fight._tp = fight._tp || new Set()).add(f.id)
  fireTriggers(fight, f, { kind: 'teleport' })
}
// téléportation sur une case prise : les deux échangent leur place, c'est un téléfrag
function teleportOrSwap(fight, source, f, cell, why, back) {
  const other = cell >= 0 && fight.fighters.find(x => x.alive && x.cell === cell && x !== f && !x.carriedBy)
  if (!other) return teleport(fight, source, f, cell, why, back)
  if (!swapPositions(fight, f, other, back)) return
  for (const x of fight.fighters.filter(x => x.alive)) fireTriggers(fight, x, { kind: 'telefrag' })
}
// Durée des effets d'une cible : +/− n tours (les effets qui tombent à 0 disparaissent).
// Depuis la 1.75, les « désenvoûtements » de monstres (Rave, Amende, Jouvence…) sont un 1075 à −10 au lieu d'un 132.
// Comme le client (incrementDuration) : effets permanents intouchés ; comme 132 : mécaniques de boss intouchées.
function modifyDurations(fight, caster, t, n) {
  for (const b of [...(t.buffs || [])]) {
    if (b.turns >= 999 || b.boss) continue
    b.turns += n
    if (b.turns <= 0) removeBuff(t, b, fight)
  }
  fight.session.send('GameActionFightModifyEffectsDurationMessage', { actionId: 1075, sourceId: caster.id, targetId: t.id, delta: n })
  journal(fight, `  ${nameOf(t)} : durée de ses effets ${n > 0 ? '+' : '−'}${Math.abs(n)} tour${Math.abs(n) > 1 ? 's' : ''}`)
}
// Portée maximale, comme le client 1.75 (getRange) : un retrait de PO ne descend pas sous la PO minimale,
// ni sous 1 pour un sort lançable de 0 à au moins 1 PO (avant la 1.75, il pouvait tomber à 0)
function maxRangeOf(level, caster) {
  if (!level.rangeCanBeBoosted) return level.range
  const floor = Math.max(level.minRange || 0, Math.min(level.range, 1))
  return Math.max(level.range + ((caster.carac && caster.carac.range) || 0), floor)
}
// Sort modifié par un effet (PO, coût en PA, ligne de vue) ou par l'équipement (emblèmes, panoplies de classe)
function effLevel(caster, level, spellId) {
  const mods = (caster.buffs || []).filter(b => b.kind === 'spellMod' && b.spell === spellId)
  const items = (caster.itemMods || []).filter(m => m.spell === spellId && m.e !== 2822)
  if (!mods.length && !items.length) return level
  const l = { ...level }
  for (const m of items) {
    const v = m.value || 1
    if (m.e === 281) l.range += v
    else if (m.e === 294) l.range = Math.max(l.minRange || 0, l.range - v)
    else if (m.e === 282) l.rangeCanBeBoosted = true
    else if (m.e === 285) l.apCost = Math.max(0, l.apCost - v)
    else if (m.e === 286) l.minCastInterval = Math.max(0, (l.minCastInterval || 0) - v)
    else if (m.e === 292) l.minCastInterval = v
    else if (m.e === 287) l.criticalHitProbability = (l.criticalHitProbability || 0) + v
    else if (m.e === 288) l.castInLine = false
    else if (m.e === 289) l.castTestLos = false
    else if (m.e === 290) { if (l.maxCastPerTurn) l.maxCastPerTurn += v }
    else if (m.e === 291) { if (l.maxCastPerTarget) l.maxCastPerTarget += v }
  }
  for (const m of mods) {
    if (m.mod === 'range') l.range += m.value
    if (m.mod === 'ap') l.apCost += m.value
    if (m.mod === 'nolos') l.castTestLos = false
  }
  return l
}

// Échange de positions (Osamodas : Substitution)
function swapPositions(fight, a, b, back) {
  if (a === b || UNTELEPORTABLE.some(st => hasState(a, st) || hasState(b, st)) || !can(a, 'canSwitchPos') || !can(b, 'canSwitchPos')) return false
  // échange avec une illusion : elle disparaît, l'autre reste sur place (hypothèse, jamais vu en vrai)
  if (a.illusion || b.illusion) { for (const x of [a, b]) if (x.illusion) vanishIllusion(fight, x === a ? b : a, x); return false }
  const ca = a.cell, cb = b.cell
  fight.session.send('GameActionFightExchangePositionsMessage', { actionId: 8, sourceId: a.id, targetId: b.id, casterCellId: cb, targetCellId: ca })
  if (back) a.hist = historyOf(a).slice(0, -1); else leaveCells(a, ca)
  leaveCells(b, cb)
  a.cell = cb; b.cell = ca
  fight._tp = fight._tp || new Set(); fight._tp.add(a.id); fight._tp.add(b.id)
  journal(fight, `  ${nameOf(a)} et ${nameOf(b)} échangent leurs places`)
  fireTriggers(fight, a, { kind: 'teleport' }); fireTriggers(fight, b, { kind: 'teleport' })
  return true
}
// Avance le lanceur de n cases en ligne droite vers la case visée (Iop : Poursuite, Concentration)
function advance(fight, f, cell, n) {
  const a = P(f.cell), b = P(cell)
  const sx = Math.sign(b.x - a.x), sy = Math.sign(b.y - a.y)
  if (sx && sy) return
  let cur = f.cell, mark = null
  for (let i = 0; i < n; i++) {
    const p = P(cur), nxt = cellAt(p.x + sx, p.y + sy)
    if (nxt < 0 || nxt === cell || !fightWalkable(fight.map, nxt) || occupied(fight, nxt)) break
    cur = nxt
    // un piège ou un mur de bombes l'arrête sur sa case et se déclenche, même s'il partait déjà du mur (vrai combat du
    // Comte, tour 2 : le Nocturlabe s'arrête dans le mur de feu en chargeant le joueur, puis n'avance que d'une case
    // en chargeant la bombe, repris par le mur)
    mark = marksAt(fight, cur, f)[0]
    if (mark) break
  }
  if (cur === f.cell) return
  fight.session.send('GameActionFightSlideMessage', { actionId: 1042, sourceId: f.id, targetId: f.id, startCellId: f.cell, endCellId: cur })
  journal(fight, `  ${nameOf(f)} avance : case ${f.cell} → ${cur}`)
  leaveCells(f, f.cell)
  f.cell = cur
  if (mark) { triggerTrap(fight, f, mark); if (!fight.session._seqDepth) checkEnd(fight) }
}

// direction de a vers b : diagonale si elle est exacte (2 de force par case), sinon l'axe le plus proche
function dirBetween(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y
  if (!dx && !dy) return null
  if (Math.abs(dx) === Math.abs(dy)) return { sx: Math.sign(dx), sy: Math.sign(dy), step: 2 }
  return Math.abs(dx) > Math.abs(dy) ? { sx: Math.sign(dx), sy: 0, step: 1 } : { sx: 0, sy: Math.sign(dy), step: 1 }
}
// directions du client (getNearestCellInDirection)
const DIRECTIONS = [[1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]]
// zones dont la référence de poussée est la case visée (client : hasMinSize) ; pour les autres, c'est le lanceur
const CENTERED_ZONES = 'XTCQ+#-UR'
// direction d'une poussée ou attirance d'un sort (client : _pullPushEffects) ; diceSide : 1 depuis le lanceur,
// 2 la case centrale ne bouge pas, 3 même sens pour tous (lanceur → centre), 4 sens fixe (poussée) ou arrêt au centre (attirance)
// Illusions qu'un sort va pousser ou attirer : elles disparaissent avant ses autres effets, sinon elles bloquent ceux qui passent
// par leur case (vidéo du Comte, tour 9 : « se rend visible » dès le début de l'Aimantation, puis les bombes arrivent au centre)
function clearMovedIllusions(fight, caster, cell, effects, pre, skip) {
  if (!fight.fighters.some(x => x.alive && x.illusion)) return
  effects.forEach((e, i) => {
    if (skip.has(i) || !PUSH_EFFECTS.has(e.effectId) || (e.triggers && e.triggers !== 'I' && e.triggers !== 'DT')) return
    for (const t of (pre[i] || []).filter(t => t.alive && t.illusion)) {
      const dir = spellPushDir(caster, t, cell, e, [6, 1022, 3029].includes(e.effectId))
      if (!dir) continue
      const p = P(t.cell), next = cellAt(p.x + dir.sx, p.y + dir.sy)
      if (next >= 0 && fightWalkable(fight.map, next) && !occupied(fight, next)) vanishIllusion(fight, caster, t)
    }
  })
}
function spellPushDir(caster, t, center, e, pull) {
  const side = e.diceSide || 0
  if ((side === 2 || (pull && side === 4)) && t.cell === center) return null
  const R = P(t.cell), H = P(caster.cell), V = P(center)
  if (side === 3) return pull ? dirBetween(V, H) : dirBetween(H, V)
  if (side === 4 && !pull) { const [sx, sy] = DIRECTIONS[e.value] || []; return sx === undefined ? null : { sx, sy, step: sx && sy ? 2 : 1 } }
  const shape = (e.rawZone || 'P')[0]
  let ref = t.cell === center || !CENTERED_ZONES.includes(shape) ? caster.cell : center
  if (side === 1) ref = caster.cell
  if (ref === t.cell) ref = caster.cell
  return pull ? dirBetween(R, P(ref)) : dirBetween(P(ref), R)
}

// o : dir (sens calculé par spellPushDir), noDamage (effet 1103), force (ignore Indéplaçable), stopAt (case d'arrêt)
// Illusions (1097, Roublardise, Multicomte) : la case visée est tournée de 0, 90, 180 et 270° autour du lanceur.
// Le lanceur se téléporte au hasard sur l'une d'elles, ses illusions occupent les autres. Une illusion n'a qu'1 PV,
// ne joue pas, et disparaît au début du tour suivant de son lanceur.
function mirrorImages(fight, caster, cell, n) {
  for (const x of fight.fighters.filter(x => x.alive && x.illusion && x.summoner === caster.id)) kill(fight, caster, x)
  const spots = [0, 2, 4, 6].map(k => rotateCell(caster.cell, cell, k))
    .filter(c => c >= 0 && (c === caster.cell || (!occupied(fight, c) && fightWalkable(fight.map, c))))
  if (!spots.length) return
  // le lanceur va sur la case visée (aperçu du client : le lanceur seul est déplacé, vers la case visée ; Papycha : l'anneau
  // de dégâts part du vrai Comte, JOL : autour de la case visée) ; au hasard seulement si elle est prise
  const target = rotateCell(caster.cell, cell, 0)
  const real = spots.includes(target) ? target : spots[Math.floor(Math.random() * spots.length)]
  if (real !== caster.cell) teleport(fight, caster, caster, real, 'se dédouble')
  for (const c of spots.filter(c => c !== real).slice(0, n)) {
    if (occupied(fight, c)) continue
    fight.summonCount = (fight.summonCount || 0) + 1
    const f = { id: -(fight.id * 100 + 50 + fight.summonCount), team: caster.team, isPlayer: false, illusion: true, summoner: caster.id,
      character: caster.character, monster: caster.monster, look: caster.look, cell: c, dir: caster.dir, alive: true,
      // mêmes PV, PA, PM et résistances affichés que le lanceur (sinon on reconnaît le vrai) ; un seul coup suffit (loseLife)
      life: caster.life, maxLife: caster.maxLife, ap: caster.ap, maxAp: caster.maxAp, mp: caster.mp, maxMp: caster.maxMp, initiative: 0,
      dodgeAp: caster.dodgeAp, dodgeMp: caster.dodgeMp,
      res: { ...caster.res }, fixedRes: { ...(caster.fixedRes || {}) },
      carac: { strength: 0, intelligence: 0, chance: 0, agility: 0, wisdom: 0, power: 0, damages: 0, heal: 0, crit: 0, range: 0 }, buffs: [] }
    fight.fighters.push(f)
    fight.session.send('GameActionFightSummonMessage', { actionId: 1097, sourceId: caster.id, summon: fighterInfos(f) })
  }
  journal(fight, `  ${nameOf(caster)} crée des illusions`)
}

// Peur (783) : l'entité collée au lanceur, dans la direction visée, est poussée jusqu'à la case visée (client : PUSH_UP_TO)
function pushUpTo(fight, caster, cell) {
  const C = P(caster.cell), V = P(cell), dir = dirBetween(C, V)
  if (!dir) return
  const near = cellAt(C.x + dir.sx, C.y + dir.sy)
  const t = fight.fighters.find(f => f.alive && f.cell === near)
  const force = Math.abs(V.x - C.x) + Math.abs(V.y - C.y) - 1
  if (t && force > 0) pushTarget(fight, caster, t, force, false, { dir, noDamage: true })
}

function pushTarget(fight, source, target, cells, towardSource, o = {}) {
  // déplacements : bonus de celui qui pousse (2909/2911, Dofus Tâcheté…) moins la résistance de la cible (2913/2915)
  if (!o.force) cells += ((source && source.carac && source.carac.pushForce) || 0) - (target.carac.moveResist || 0)
  if (cells <= 0) return
  if (!o.force && (UNMOVABLE.some(st => hasState(target, st)) || !can(target, 'canBePushed'))) return
  const S = P(source.cell), T = P(target.cell)
  const dir = o.dir || (towardSource ? dirBetween(T, S) : dirBetween(S, T))
  if (!dir) return
  const { sx, sy, step } = dir
  let cur = target.cell, left = 0, hit = null, mark = null
  const start = target.cell
  for (let i = 0; i < cells; i += step) {
    if (o.stopAt === cur) break
    const p = P(cur), nxt = cellAt(p.x + sx, p.y + sy)
    if (nxt < 0 || !fightWalkable(fight.map, nxt) || occupied(fight, nxt)) {
      left = cells - i
      hit = nxt >= 0 ? fight.fighters.find(f => f.alive && f.cell === nxt) : null
      break
    }
    cur = nxt
    // un piège ou un mur arrête la poussée sur sa case, sans dommages de poussée (comme le client : force 0)
    mark = markStopsPush(fight, target, cur)
    if (mark) break
  }
  if (cur !== target.cell && target.illusion) return vanishIllusion(fight, source, target)
  if (cur !== target.cell) {
    fight.session.send('GameActionFightSlideMessage', { actionId: towardSource ? 6 : 5, sourceId: source.id, targetId: target.id, startCellId: target.cell, endCellId: cur })
    leaveCells(target, target.cell)
    target.cell = cur
    fireTriggers(fight, target, { kind: 'moved', direct: !fight._depth, enemy: source.team !== target.team }) // combo d'Aimantation, poussée en chaîne de Frizz…
    if (o.noDamage) fireTriggers(fight, target, { kind: 'pushed' })
  }
  // le lanceur a poussé ou attiré (Fanfaronnade : MPC), même si la cible est bloquée
  if (source !== target && source.alive && (cur !== start || left > 0)) fireTriggers(fight, source, { kind: 'moveDone', how: towardSource ? 'pull' : 'push' }, target)
  if (!towardSource) bossOnPush(fight, source, target, hit, left, sx, sy)
  // poussée bloquée (obstacle ou combattant) : dommages de poussée, seulement quand on repousse (pas quand on attire)
  if ((!towardSource || o.pullDamage) && left > 0 && !o.noDamage) {
    const base = (levelOf(source) / 2 + (source.carac.pushDamage || 0) + 32) * left / 4
    const dmg = Math.max(0, Math.floor(base) - (target.carac.pushResist || 0))
    if (dmg > 0) { journal(fight, `  ${nameOf(target)} est bloqué (${left} case${left > 1 ? 's' : ''} restante${left > 1 ? 's' : ''})`); loseLife(fight, source, target, dmg, 80); fireTriggers(fight, target, { kind: 'pushDamage' }, source); if (source.alive) fireTriggers(fight, source, { kind: 'pushDamageDone' }, target) }
    if (hit && hit !== source && hit.alive) {
      const d2 = Math.max(0, Math.floor(base / 2) - (hit.carac.pushResist || 0))
      if (d2 > 0) loseLife(fight, source, hit, d2, 80)
    }
  }
  if (mark) { triggerTrap(fight, target, mark); if (!fight.session._seqDepth) checkEnd(fight) }
}

const spellName = id => (DATA && DATA.spells[id] && DATA.spells[id].nameId) || 'sort'
// 3029 (1.75) : attirance avec dommages de collision
const PUSH_EFFECTS = new Set([5, 6, 1021, 1022, 1103, 3029])
// soins dans un élément (1.75 : « PV rendus (Eau) »…) : caractéristique de l'élément et soins, comme le soin Feu (108)
const HEAL_STAT = { 3005: ['agility'], 3007: ['chance'], 3009: ['strength'], 3011: ['strength'], 3013: ['strength', 'intelligence', 'chance', 'agility'] }
function elementHeal(caster, id, v) {
  const stat = Math.max(...HEAL_STAT[id].map(k => caster.carac[k] || 0))
  return Math.floor(v * (100 + stat) / 100) + (caster.carac.heal || 0)
}
// effets qui s'appliquent tout de suite même si les données leur donnent une durée
const DIRECT_EFFECTS = new Set([...PUSH_EFFECTS, 4, 8, 78, 120, 141, 406, 1009, 1094, 1123, 1125, 1200, 2027, 2909, 2911, 2913, 2915, 1190, 1099, 1100, 84, 3005, 3007, 3009, 3011, 3013, 1036])
// pur affichage ou sans effet
// 2945, 2947 : sans description, inactifs dans Effects ; leur valeur est un identifiant de texte (Ataraxie, Fanfaronnade…)
// 1060 = « Taille : #1 » (DofusDB, caractéristique 99) : la créature grossit (combo des bombes, Gros Noeul)
const COSMETIC_EFFECTS = new Set([149, 333, 335, 1060, 666, 2905, 2945, 2947])
// traités après la boucle des cibles, qui n'a donc rien à signaler
const AFTER_TARGETS = new Set([4, 51, 780, 783, 1026, 1034, 1097, 1041, 1042, 1099, 1100, 1104])
const unhandled = new Set()
const note = (id, why = 'pas encore géré') => { if (!unhandled.has(id)) { unhandled.add(id); G.log(`effet ${id} ${why}`) } }
function applyEffect(fight, caster, cell, e, crit, spellId) {
  if (e.isPreview || COSMETIC_EFFECTS.has(e.effectId)) return // aperçu d'infobulle ou pur affichage : pas un vrai effet
  // Kaboom 2815 : les données réservent l'état 92 aux alliés qui ne sont pas des bombes (elles n'ont que le Combo), mais il protège
  // aussi les bombes du mur d'un autre type (retour de l'utilisateur du 28 décembre 2026)
  if (spellId === 2815 && e.effectId === 950 && e.targetMask !== 'a') { e = { ...e, targetMask: 'a' }; delete e._targets }
  // cibles calculées au début du sort (les conditions d'état se lisent avant que le sort ne les change)
  const targets = e._targets ? e._targets.filter(t => t.alive) : targetsFor(fight, caster, zoneCells(fight, caster, cell, e.rawZone), e.targetMask)
  if (e._targets) { e = { ...e }; delete e._targets } // pas de références vers les combattants dans les buffs (sauvegardes JSON)
  // immunité (1044) : la cible ignore les effets de ce sort
  for (let i = targets.length - 1; i >= 0; i--) if ((targets[i].buffs || []).some(b => b.kind === 'immune' && b.spell === spellId)) targets.splice(i, 1)
  const id = e.effectId
  const trig = !e.triggers || e.triggers === 'DT' ? 'I' : e.triggers // DT : effet direct pour le client
  if (trig === 'I') chEffect(fight, caster, id, targets)
  if (e.delay > 0) { // effet à retardement : il part au début d'un prochain tour du lanceur
    for (const t of targets) if (t.alive) (t.buffs = t.buffs || []).push({ uid: nextBuffUid++, sourceId: caster.id, targetId: t.id, turns: 999, spellId, effectId: id, kind: 'delayed', left: e.delay, e: { ...e, delay: 0, rawZone: 'P' }, crit })
    return
  }
  if (AURA_EFFECTS.has(id) && trig === 'I') return auraEffect(fight, caster, cell, e, targets, spellId)
  // 1043 « Attire jusqu'à la case visée » (Aspirateur du Roublabot, Attirance pour la boisson) : la case visée est libre,
  // le premier combattant aligné derrière elle (dans l'axe lanceur → case) est attiré jusqu'à elle ; un obstacle arrête la recherche
  if (id === 1043 && trig === 'I' && cell !== caster.cell) {
    const d = dirBetween(P(caster.cell), P(cell))
    if (!d) return
    let c = cell, t = null
    for (let i = 0; i < 40 && !t; i++) {
      const p = P(c); c = cellAt(p.x + d.sx, p.y + d.sy)
      if (c < 0 || !fightWalkable(fight.map, c)) break
      t = fight.fighters.find(f => f.alive && f.cell === c) || null
    }
    if (t && targetsFor(fight, caster, [t.cell], e.targetMask).includes(t))
      pushTarget(fight, caster, t, G.dist(t.cell, cell) * d.step, true, { dir: { sx: -d.sx, sy: -d.sy, step: d.step }, stopAt: cell })
    return
  }
  // 3023 : la cible lance le sort #1 (niveau #2) sur la case du lanceur (« La cible booste le lanceur », Éclosion de Zabelle…)
  if (id === 3023 && trig === 'I') { for (const t of targets) if (t.alive && e.diceNum) castSub(fight, t, caster.cell, e.diceNum, e.diceSide || 1); return }
  if ((id === 950 || id === 951 || id === 952) && trig === 'I') {
    for (const t of targets) {
      if (!t.alive) continue
      if (id === 952 && Number(e.value) === 56) { // vulnérabilité d'un boss : jusqu'au prochain tour de celui qui joue
        if (bossKind(t) !== 'klime') makeVulnerable(fight, t, fight.timeline[fight.turn] || caster, spellName(spellId), e.duration > 1 ? e.duration : 1)
        continue
      }
      if (id === 950) addState(fight, caster, t, e, spellId)
      else removeState(fight, caster, t, e.value)
    }
    return
  }
  if (CAST_EFFECTS.has(id) && trig === 'I') { // lance un autre sort (diceNum, rang diceSide) sur chaque cible
    // 792 / 1018 / 1019 / 2160 : c'est la cible qui lance le sort (sur sa propre case) ; 1160… : le lanceur le lance sur la cible
    const byTarget = [792, 793, 1018, 1019, 2160].includes(id)
    for (const t of targets) if (t.alive) castSub(fight, byTarget ? t : caster, t.cell, e.diceNum, e.diceSide || 1)
    if (!targets.length && !e.targetMask && !byTarget) castSub(fight, caster, cell, e.diceNum, e.diceSide || 1)
    return
  }
  if (SUMMON_EFFECTS.has(id)) {
    const count = fight.fighters.length
    const zone = String(e.rawZone || 'P')
    // bombe lancée sur une case occupée : pas de bombe, mais son explosion immédiate sur la cible (instantSpellId)
    const bomb = DATA.bombs && DATA.bombs[e.diceNum]
    if (bomb && bomb.instantSpellId && occupied(fight, cell)) { castSub(fight, caster, cell, bomb.instantSpellId, e.diceSide || 1); return }
    // « ;356 » : case fixe ; autre zone que P sur une case prise (Karne sous Dark Vlad) : la case libre la plus proche
    // zone autour d'une case prise (+4,3 des échos de Katamashii) : première case libre de la zone, sinon la plus proche
    const inZone = zone[0] !== 'P' && zone[0] !== ';' && occupied(fight, cell) ? zoneCells(fight, caster, cell, zone).find(c => c >= 0 && c !== cell && !occupied(fight, c) && fightWalkable(fight.map, c)) : null
    summon(fight, caster, zone[0] === ';' ? nearestFree(fight, Number(zone.slice(1))) : inZone != null ? inZone : zone[0] !== 'P' && occupied(fight, cell) ? nearestFree(fight, cell) : cell, e)
    const born = fight.fighters.length > count && fight.fighters[fight.fighters.length - 1]
    if (born) fight._revived = born.id // masque U : la dernière entité apparue
    if (born && born.monster && SUMMON_PASSIVES[born.monster.id]) castSub(fight, born, born.cell, SUMMON_PASSIVES[born.monster.id], 1)
    // bombes du Roublard : Allumage 8403 (rattaché à rien dans les données) = un palier de combo au début de chacun de leurs tours.
    // Vidéo du Comte : les deux Explobombes passent de Combo II à Combo III à leur tour, d'où un mur de Feu à ~1 400 sur le Nocturlabe
    if (born && born.monster && ROGUE_BOMBS.has(born.monster.id)) castSub(fight, born, born.cell, 8403, 1)
    // créature posée dans un mur (bombe d'un autre type, Cawotte…) : elle y entre, donc le subit une fois (retours de l'utilisateur du 28 décembre 2026)
    if (born && born.alive && born.monster) { const m = marksAt(fight, born.cell, born).find(m => m.wall); if (m) triggerTrap(fight, born, m) }
    return
  }
  if (id === 401 || id === 1091 || id === 400 || id === 402) return addMark(fight, caster, cell, e, spellId)
  if (trig !== 'I' || ((e.duration > 0 || e.duration < 0) && !ELEMENT[id] && !DIRECT_EFFECTS.has(id))) { // effet à durée ou déclenché
    // déclencheur de début ou fin de tour sur toute la carte sans cible au lancer (Démonstration de force d'Ul'Khan :
    // Offrande sur les Shushbouls, qui n'existent pas encore) : porté par le lanceur, cibles recalculées à chaque fois
    if (!targets.length && /^T[BE]$/.test(trig) && /^(A|a|C63)/.test(e.rawZone || '') && caster.alive) {
      addBuff(fight, caster, caster, { ...e, _retarget: true }, spellId)
      return
    }
    for (const t of targets) if (t.alive) {
      addBuff(fight, caster, t, e, spellId)
      if (trig === 'I' && (id === 116 || id === 320)) fireTriggers(fight, t, { kind: 'range' }, caster)
    }
    return
  }
  // 784 (Shulshok d'Ul'Khan) : retour de tous à leur case de départ. Plusieurs passes : une case de départ encore
  // occupée par un autre combattant qui repart lui aussi se libère pendant la passe (sinon le premier restait sur place)
  if (id === 784) {
    let left = targets.filter(t => t.alive && t.startCell != null && t.cell !== t.startCell)
    for (let pass = 0; pass < 4 && left.length; pass++) {
      for (const t of left) teleport(fight, caster, t, t.startCell, 'revient à sa position de départ')
      const next = left.filter(t => t.cell !== t.startCell)
      if (next.length === left.length) break
      left = next
    }
    return
  }
  // poussée : du plus loin au plus près du centre, pour ne pas se bloquer ; attirance : l'inverse
  const pulling = id === 6 || id === 1022
  const order = PUSH_EFFECTS.has(id) ? [...targets].sort((a, b) => (G.dist(b.cell, cell) - G.dist(a.cell, cell)) * (pulling ? -1 : 1)) : targets
  for (const t of order) {
    if (!t.alive) continue
    if (id >= 96 && id <= 100) loseLife(fight, caster, t, computeDamage(caster, t, { ...e, _spell: spellId, _at: cell }, crit), id)
    else if (id >= 91 && id <= 95) { const l = loseLife(fight, caster, t, computeDamage(caster, t, { ...e, _spell: spellId, _at: cell }, crit), id); gainLife(fight, caster, caster, Math.floor(l / 2), 108) }
    else if (id === 1200) { // dommages dans le meilleur élément du lanceur
      const best = [96, 97, 98, 99].map(el => ({ el, v: computeDamage(caster, t, { ...e, effectId: el, diceNum: avg(e), diceSide: 0, _spell: spellId, _at: cell }, crit) })).sort((a, b) => b.v - a.v)[0]
      loseLife(fight, caster, t, computeDamage(caster, t, { ...e, effectId: best.el, _spell: spellId, _at: cell }, crit), best.el)
    }
    else if (id === 1094) { // x % des PV érodés de la cible, en dommages Feu
      const v = Math.floor((t.eroded || 0) * roll(e) / 100)
      const dmg = resist(t, 'fire', v)
      loseLife(fight, caster, t, dmg, 99)
    }
    else if (id === 1048 && !(e.duration > 0)) loseLife(fight, caster, t, Math.floor(t.life * roll(e) / 100), 100) // −% PV actuels
    else if ([85, 86, 87, 88, 89, 672, 275, 276, 277, 278, 279, 1121, 1120, 1118, 1119, 1122, 1092, 1093, 1094, 1095, 1096].includes(id)) { // dégâts basés sur les PV du lanceur ou l'érosion
      const missing = id >= 275 && id <= 279
      const base = missing ? caster.maxLife - caster.life : [1118, 1119, 1120, 1121, 1122].includes(id) ? caster.eroded || 0 : id >= 1092 && id <= 1096 ? t.eroded || 0 : caster.life
      const el = { 85: 'water', 86: 'earth', 87: 'air', 88: 'fire', 89: 'neutral', 672: 'neutral', 275: 'water', 276: 'earth', 277: 'air', 278: 'fire', 279: 'neutral', 1121: 'water', 1120: 'fire', 1118: 'neutral', 1119: 'air', 1122: 'earth', 1092: 'neutral', 1093: 'air', 1094: 'fire', 1095: 'water', 1096: 'earth' }[id]
      const v = Math.floor(base * roll(e) / 100)
      loseLife(fight, caster, t, resist(t, el, v), { neutral: 100, air: 98, water: 96, earth: 97, fire: 99 }[el])
    }
    else if (id === 1207) { // vol dans le meilleur élément
      const best = [91, 92, 93, 94].map(el => ({ el, v: computeDamage(caster, t, { ...e, effectId: el, diceNum: avg(e), diceSide: 0, _spell: spellId, _at: cell }, crit) })).sort((a, b) => b.v - a.v)[0]
      const l = loseLife(fight, caster, t, computeDamage(caster, t, { ...e, effectId: best.el, _spell: spellId, _at: cell }, crit), best.el)
      gainLife(fight, caster, caster, Math.floor(l / 2), 108)
    }
    else if (id === 90) { const v = Math.floor(caster.life * roll(e) / 100); loseLife(fight, caster, caster, v, 90); gainLife(fight, caster, t, v, 108) } // donne x % de sa vie
    else if (HEAL_STAT[id]) gainLife(fight, caster, t, elementHeal(caster, id, roll(e)), 108)
    else if (id === 1075) modifyDurations(fight, caster, t, e.diceNum || -1)
    else if (id === 1045 || id === 1035) { // fixe / allonge le temps de relance d'un sort
      t.cd = t.cd || {}
      const n = e.value || 1
      t.cd[e.diceNum] = id === 1045 ? fight.round + n : Math.max(t.cd[e.diceNum] || fight.round, fight.round) + n
      fight.session.send('GameActionFightSpellCooldownVariationMessage', { actionId: id, sourceId: caster.id, targetId: t.id, spellId: e.diceNum, value: n })
    }
    else if (id === 1100 && historyOf(t).length) teleportOrSwap(fight, caster, t, historyOf(t).at(-1), 'revient à sa position précédente', true)
    else if (id === 1099 && t.turnStartCell != null) teleport(fight, caster, t, t.turnStartCell, 'revient à sa position de début de tour')
    else if (id === 1105) { const a = P(caster.cell), b = P(t.cell); teleportOrSwap(fight, caster, t, cellAt(2 * a.x - b.x, 2 * a.y - b.y), 'est téléporté (symétrie)') }
    else if (id === 1009) explodeBomb(fight, caster, t)
    else if (id === 2027) makeControllable(fight, caster, t)
    else if (id === 405) { const c = t.cell; kill(fight, caster, t); summon(fight, caster, c, e) } // tue et remplace par une invocation
    else if (id === 132) { for (const b of [...(t.buffs || [])].filter(b => !b.boss)) removeBuff(t, b, fight); fight.session.send('GameActionFightDispellMessage', { actionId: 132, sourceId: caster.id, targetId: t.id }); journal(fight, `  ${nameOf(t)} : envoûtements retirés`) }
    else if (id === 84) { const l = removePoints(fight, caster, t, 'ap', roll(e), true, e); if (l) { caster.ap += l; fight.session.send('GameActionFightPointsVariationMessage', { actionId: 120, sourceId: caster.id, targetId: caster.id, delta: l }) } } // vol de PA
    else if (id === 78) { const v = roll(e); t.mp += v; fight.session.send('GameActionFightPointsVariationMessage', { actionId: 78, sourceId: caster.id, targetId: t.id, delta: v }); journal(fight, `  ${nameOf(t)} : +${v} PM`) }
    else if (id === 143) gainLife(fight, caster, t, roll(e), 108)
    else if (id === 1031) { if (fight.timeline[fight.turn] === t) setTimeout(() => endTurn(fight, t), 50) } // termine le tour
    else if (id === 202) { for (const f of fight.fighters) for (const b of (f.buffs || []).filter(b => b.kind === 'invisible')) removeBuff(f, b, fight) } // dévoile les invisibles
    else if (id >= 1067 && id <= 1071) { // x % des PV de la cible
      const el = { 1067: 'earth', 1068: 'water', 1069: 'fire', 1070: 'air', 1071: 'neutral' }[id]
      const v = Math.floor(t.life * roll(e) / 100)
      loseLife(fight, caster, t, resist(t, el, v), { earth: 97, water: 96, fire: 99, air: 98, neutral: 100 }[el])
    }
    else if (id === 2020) gainLife(fight, caster, t, Math.floor((caster.lastDamage || 0) * roll(e) / 100), 108) // splash de soin : x % des derniers dégâts subis par le lanceur
    else if (id === 50) carry(fight, caster, t)
    else if (id === 1109) gainLife(fight, caster, t, Math.floor(t.maxLife * roll(e) / 100), 108) // soin en % des PV max
    else if (id === 120 || id === 111) { const v = roll(e); t.ap += v; fight.session.send('GameActionFightPointsVariationMessage', { actionId: 120, sourceId: caster.id, targetId: t.id, delta: v }); journal(fight, `  ${nameOf(t)} : +${v} PA`) }
    else if (id === 406) removeSpellEffects(fight, caster, t, e.value)
    else if (id === 1036) { // réduit le temps de relance d'un sort
      const sp = e.diceNum, n = e.value || roll(e) || 1
      const spl0 = DATA.spells[sp], lv0 = spl0 && DATA.levels[spl0.spellLevels[Math.max(0, Math.min(spl0.spellLevels.length, (t.spells || t.spellGrades || {})[sp] || 1) - 1)]]
      if (!(t.lastCast && t.lastCast[sp] !== undefined) && lv0 && lv0.initialCooldown) { t.initialCut = t.initialCut || {}; t.initialCut[sp] = (t.initialCut[sp] || 0) + n } // relance initiale (Shulshok d'Ul'Khan)
      if (t.lastCast && t.lastCast[sp] !== undefined) {
        t.lastCast[sp] -= n
        // le client attend la relance restante (forceCooldown), pas la variation
        const spl = DATA.spells[sp], lv = spl && DATA.levels[spl.spellLevels[Math.max(0, Math.min(spl.spellLevels.length, (t.spells || {})[sp] || 1) - 1)]]
        const left = Math.max(0, ((lv && lv.minCastInterval) || 0) - (fight.round - t.lastCast[sp]))
        fight.session.send('GameActionFightSpellCooldownVariationMessage', { actionId: 1036, sourceId: caster.id, targetId: t.id, spellId: sp, value: left })
      }
    }
    else if (id === 2018) for (const m of [...(fight.marks || [])].filter(m => m.author === t.id)) removeMark(fight, m) // dissipe les glyphes de la cible
    // Carcassetagne (3486, lancée par Galuchat au début du tour de chaque monstre) : d'après Papycha, Klime
    // n'est pris en compte qu'à partir du tour 5 (les autres monstres dès le tour 3)
    else if (id === 141 && spellId === 3486 && bossKind(caster) === 'klime' && fight.round < 5) journal(fight, `  ${nameOf(caster)} : Carcassetagne sans effet avant le tour 5`)
    else if (id === 141) { if (t.alive) journal(fight, `  ${nameOf(t)} : tué par ${(DATA && DATA.spells[spellId] && DATA.spells[spellId].nameId) || "l’effet 141"}${caster !== t ? ` (${nameOf(caster)})` : ''}`); kill(fight, caster, t) }
    else if (id === 8) swapPositions(fight, caster, t)
    else if (id === 108) gainLife(fight, caster, t, Math.floor(roll(e) * (100 + caster.carac.intelligence) / 100) + caster.carac.heal, id)
    else if (id === 101 || id === 168) removePoints(fight, caster, t, 'ap', roll(e), id === 101, e)
    else if (id === 127 || id === 169 || id === 77) removePoints(fight, caster, t, 'mp', roll(e), id !== 169, e)
    else if (PUSH_EFFECTS.has(id)) { // diceSide n'est pas un dé ici : c'est le mode de la poussée
      const pull = id === 6 || id === 1022 || id === 3029
      if (e._pushRef !== undefined && t.cell === e._pushRef) continue // glyphe : celui qui est au centre ne bouge pas
      const dir = spellPushDir(caster, t, e._pushRef !== undefined ? e._pushRef : cell, e, pull)
      if (dir) pushTarget(fight, caster, t, e.diceNum || 1, pull, { dir, noDamage: id === 1103, pullDamage: id === 3029, force: id === 1021 || id === 1022, stopAt: pull && e.diceSide === 4 ? cell : undefined })
    }
    else if (id === 78) { const v = roll(e); t.mp += v; fight.session.send('GameActionFightPointsVariationMessage', { actionId: 78, sourceId: caster.id, targetId: t.id, delta: v }) } // PM pour le tour
    else if (id === 2913) t.carac.moveResist = (t.carac.moveResist || 0) + (e.value || 1) // déplacements subis réduits
    else if (id === 2915) t.carac.moveResist = (t.carac.moveResist || 0) - (e.value || 1) // déplacements subis augmentés
    // 1190 : « +N bombes » (caractéristique 93, nombre maximal de bombes). Flamme éternelle (Dark Vlad) donne +10 : sans effet visible
    else if (id === 1190) t.carac.bombLimit = (t.carac.bombLimit || 0) + (e.diceNum || 1)
    else if (id === 2909) t.carac.pushForce = (t.carac.pushForce || 0) + (e.value || 1) // déplacements occasionnés augmentés
    else if (id === 2911) t.carac.pushForce = (t.carac.pushForce || 0) - (e.value || 1) // déplacements occasionnés réduits
    else if (id === 1033) addBuff(fight, caster, t, { ...e, duration: e.duration || 2 }, spellId) // % de vitalité
    else if (id === 1039) addBuff(fight, caster, t, { ...e, duration: 1 }, spellId) // bouclier en % des PV du lanceur, sans durée
    else if (id === 291) { t.perTargetBonus = t.perTargetBonus || {}; t.perTargetBonus[e.diceNum] = (t.perTargetBonus[e.diceNum] || 0) + (e.value || 1) } // Félintion
    // Hiboum (échange du Granduk) : son éclaboussure ne touche jamais personne en vrai (vidéo du Comte, 5 déclenchements : ni la
    // bombe voisine du mur, ni la Cawotte à côté de laquelle il arrive ; « lance Hiboum » s'affiche avant les PV perdus)
    else if (id === 1123 && spellId === 3625) {}
    else if (id >= 1123 && id <= 1128) { // éclaboussure : x % des derniers dommages, comme le client (addSplashDamages) :
      // dommages avant résistances du coup d'origine, réduction de zone, puis résistances de chaque cible dans l'élément
      // de l'effet (1124 Neutre, 1125 Air, 1126 Feu, 1127 Eau, 1128 Terre ; 1123 = élément du coup). Avant le 7 décembre
      // 2026 : x % des dégâts finaux sans résistance (échange de Nileza, Molalité 200 % : beaucoup trop fort)
      const raw = fight._lastRaw || { v: fight._lastHit || 0, el: 'neutral' }
      const el = { 1124: 'neutral', 1125: 'air', 1126: 'fire', 1127: 'water', 1128: 'earth' }[id] || raw.el
      let v = Math.floor(raw.v * roll(e) / 100)
      if (e.rawZone) v = Math.floor(v * zoneEfficiency(e.rawZone, cell, t.cell) / 100)
      v = resist(t, el, v)
      if (v > 0) loseLife(fight, caster, t, v, { neutral: 100, air: 98, water: 96, fire: 99, earth: 97 }[el])
    }
    else if (id === 2873) { // sort rejoué symétriquement à travers le Cadran
      const a = P(caster.cell), b = P(t.cell), c = cellAt(2 * b.x - a.x, 2 * b.y - a.y)
      if (c >= 0) castSub(fight, caster, c, e.diceNum, e.diceSide || 1)
    }
    else if (id === 1106) { const a = P(cell), b = P(t.cell); teleportOrSwap(fight, caster, t, cellAt(2 * a.x - b.x, 2 * a.y - b.y), 'est téléporté (symétrie)') }
    // caractéristique sans durée (Crakolère : +Tacle ; Blague hilarante : +Fuite…) : vaut pour le tour en cours
    else if (STAT[id] && !AFTER_TARGETS.has(id)) addBuff(fight, caster, t, { ...e, duration: 1 }, spellId)
    else if (!AFTER_TARGETS.has(id)) note(id)
  }
  if (id === 783) pushUpTo(fight, caster, cell)
  if (id === 1097) mirrorImages(fight, caster, cell, e.diceNum || 3)
  if (id === 1034) reviveZombie(fight, caster, cell, e)
  if (id === 1026 && targetsFor(fight, caster, [caster.cell], e.targetMask).length) forceGlyphs(fight, caster, cell)
  if (id === 51) throwCarried(fight, caster, cell) // lance l'entité portée
  if (id === 780) revive(fight, caster, cell, roll(e) || 10) // ramène le dernier allié mort
  if (id === 1042 && !hasState(caster, 7) && !hasState(caster, 6)) advance(fight, caster, cell, roll(e) || 1) // avance vers la cible
  if (id === 1041 && !hasState(caster, 7) && !hasState(caster, 6)) { const a = P(caster.cell), b = P(cell); advance(fight, caster, cellAt(2 * a.x - b.x, 2 * a.y - b.y), roll(e) || 1) } // recule
  // 1104 (TELESWAP_MIRROR, Charge Croquante, Ricochet…) : le lanceur passe de l'autre côté de la case visée ; case prise = échange (aperçu du client)
  if (id === 1104 && !UNTELEPORTABLE.some(st => hasState(caster, st))) { const a = P(caster.cell), b = P(cell); const to = cellAt(2 * b.x - a.x, 2 * b.y - a.y); if (to >= 0 && fightWalkable(fight.map, to)) teleportOrSwap(fight, caster, caster, to, 'se téléporte (symétrie)') }
  if (id === 1106) { const a = P(caster.cell), b = P(cell); teleport(fight, caster, caster, cellAt(2 * b.x - a.x, 2 * b.y - a.y), 'se téléporte (symétrie)') } // symétrie par rapport à la cible
  if (id === 1026) { // déclenche les glyphes du lanceur sur les combattants qui s'y trouvent
    for (const m of [...(fight.marks || [])].filter(m => m.author === caster.id && !m.trap))
      for (const f of fight.fighters.filter(f => f.alive && m.cells.includes(f.cell) && concerns(m, f))) fireMark(fight, m, f)
  }
  if (id === 4 && !occupied(fight, cell) && fightWalkable(fight.map, cell) && !hasState(caster, 7) && !hasState(caster, 6)) { // bond / téléportation
    fight.session.send('GameActionFightTeleportOnSameMapMessage', { actionId: 4, sourceId: caster.id, targetId: caster.id, cellId: cell })
    leaveCells(caster, caster.cell)
    caster.cell = cell
  }
}

// ------------------------------------------------------------------ lancer de sort
// Coup d'arme : le « sort 0 » utilise l'arme portée (portée, PA, critique et dégâts de l'arme)
async function castWeapon(fight, caster, cell, check) {
  const s = fight.session
  const w = caster.weapon
  // zone : 100 % sur la case visée, 75 % sur les autres cases touchées ; une arme ne touche jamais son porteur (masque g)
  const effects = w.dmg.map(d => ({ effectId: d.e, diceNum: d.min, diceSide: d.max, rawZone: w.zone, targetMask: 'A,g', triggers: 'I', duration: 0, _center: cell }))
  const level = { id: 0, apCost: w.apCost, minRange: w.minRange, range: w.range, castInLine: w.castInLine, castInDiagonal: w.castInDiagonal,
    castTestLos: w.castTestLos, maxCastPerTurn: w.maxCastPerTurn, criticalHitProbability: w.criticalHitProbability,
    effects, criticalEffect: effects.map(e => ({ ...e, diceNum: e.diceNum + w.criticalHitBonus, diceSide: e.diceSide + w.criticalHitBonus })) }
  const refuse = why => { s.send('GameActionFightNoSpellCastMessage', { spellLevelId: 0 }); G.info(s, why); return false }
  if (fight.timeline[fight.turn] !== caster) return refuse("Ce n'est pas ton tour.")
  const why = canCast(fight, caster, level, caster.cell, cell, 0)
  if (why) return refuse(why)
  if (check) return true
  caster.casts = caster.casts || {}
  caster.casts[0] = (caster.casts[0] || 0) + 1
  const crit = Math.random() * 100 < (level.criticalHitProbability ? level.criticalHitProbability + caster.carac.crit : 0)
  const list = crit ? level.criticalEffect : level.effects
  const target = fight.fighters.find(f => f.alive && f.cell === cell)
  caster.dir = dirTo(caster.cell, cell, caster.dir)
  if (isInvisible(caster)) invisSeen(fight, caster)
  sequence(s, caster.id, 1, 0, () => {
    s.send('GameActionFightCloseCombatMessage', { actionId: 300, sourceId: caster.id, targetId: target ? target.id : 0, destinationCellId: cell,
      critical: crit ? 2 : 1, silentCast: false, verboseCast: true, weaponGenericId: w.gid })
    chCast(fight, caster, 0)
    fight._weaponHit = true
    journal(fight, `${nameOf(caster)} frappe avec ${w.name}${target ? ' sur ' + nameOf(target) : ''}${crit ? ' (coup critique)' : ''}`)
    list.forEach(e => applyEffect(fight, caster, cell, e, crit, 0))
    fight._weaponHit = false
    caster.ap -= level.apCost
    s.send('GameActionFightPointsVariationMessage', { actionId: ACTION_AP_USE, sourceId: caster.id, targetId: caster.id, delta: -level.apCost })
  })
  checkEnd(fight)
  return true
}

// check : dit seulement si le lancer est permis (refus signalé au joueur), sans lancer
async function castSpell(fight, caster, spellId, cell, check) {
  const s = fight.session
  if (spellId === 0 && caster.weapon && caster.weapon.dmg && caster.weapon.dmg.length) return castWeapon(fight, caster, cell, check)
  const spells = await G.getClass('Spells'), levels = await G.getClass('SpellLevels')
  const spell = spells[spellId]
  // sans arme, le sort 0 est le coup de poing (3 PA, 5 à 6 Neutre au contact, monstres seulement d'après son masque)
  const grade = spellId === 0 ? 1 : caster.isPlayer || caster.controllable ? (caster.spells[spellId] || 0) : (caster.spellGrades && caster.spellGrades[spellId]) || 1
  const level = spell && levels[spell.spellLevels[Math.max(0, Math.min(spell.spellLevels.length, grade) - 1)]]
  const refuse = why => { if (caster.isPlayer || caster.controllable) { s.send('GameActionFightNoSpellCastMessage', { spellLevelId: level ? level.id : 0 }); G.info(s, why); G.log(`  sort ${spellId} refusé (${nameOf(caster)}, niv. ${caster.level}, ${Object.keys(caster.spells || {}).length} sorts) : ${why}`) } return false }
  if (!spell || !level || !grade) return refuse('Sort inconnu.')
  if (fight.timeline[fight.turn] !== caster) return refuse("Ce n'est pas ton tour.")
  const why = canCast(fight, caster, level, caster.cell, cell, spellId, check)
  if (why) return refuse(why)
  if (check) return true
  caster.casts = caster.casts || {}
  caster.casts[spellId] = (caster.casts[spellId] || 0) + 1
  caster.lastCast = caster.lastCast || {}
  caster.lastCast[spellId] = fight.round

  const critPct = effLevel(caster, level, spellId).criticalHitProbability
  const crit = Math.random() * 100 < (critPct ? critPct + caster.carac.crit : 0)
  const effects = crit && level.criticalEffect && level.criticalEffect.length ? level.criticalEffect : level.effects
  const target = fight.fighters.find(f => f.alive && f.cell === cell)
  if (target) { caster.castsOn = caster.castsOn || {}; const k = spellId + ':' + target.id; caster.castsOn[k] = (caster.castsOn[k] || 0) + 1 }
  caster.dir = dirTo(caster.cell, cell, caster.dir)
  const silent = isInvisible(caster) && silentSpell(level)
  if (isInvisible(caster) && !silent) invisSeen(fight, caster)
  sequence(s, caster.id, 1, 0, () => {
    s.send('GameActionFightSpellCastMessage', { actionId: 300, sourceId: caster.id, targetId: target ? target.id : 0, destinationCellId: cell,
      critical: crit ? 2 : 1, silentCast: silent, verboseCast: true, spellId, spellLevel: grade, portalsIds: [], _scriptParams: scriptParams(spell, crit) })
    chCast(fight, caster, spellId)
    audit(fight, { k: 'cast', c: caster.id, sp: spellId, g: grade, cell, from: caster.cell, tg: target ? target.id : null, crit })
    const prevSpell = fight._castSpell; fight._castSpell = spellId
    journal(fight, `${nameOf(caster)} lance ${spell.nameId}${target && target !== caster ? ' sur ' + nameOf(target) : ''}${crit ? ' (coup critique)' : ''}`)
    const uids = effectUids(level.id, crit && effects === level.criticalEffect)
    fight._tp = new Set() // téléportés pendant ce lancer (masque T)
    // masque T : cibles calculées au moment de l'effet, après les téléportations des effets précédents
    const pre = effects.map(e => lateTargets(e) ? null : targetsFor(fight, caster, zoneCells(fight, caster, cell, e.rawZone), e.targetMask))
    const skip = new Set([...randomSkip(effects), ...auraLayoutSkip(effects)])
    clearMovedIllusions(fight, caster, cell, effects, pre, skip)
    effects.forEach((e, i) => skip.has(i) || applyEffect(fight, caster, cell, { ...e, _uid: uids[i], _grade: grade, ...(pre[i] ? { _targets: pre[i] } : {}) }, crit, spellId))
    if (crit) fireTriggers(fight, caster, { kind: 'crit' })
    fight._castSpell = prevSpell
    const cost = effLevel(caster, level, spellId).apCost
    caster.ap -= cost
    painFor(fight, caster, 'ap', cost)
    s.send('GameActionFightPointsVariationMessage', { actionId: ACTION_AP_USE, sourceId: caster.id, targetId: caster.id, delta: -cost })
  })
  checkEnd(fight)
  return true
}
exports.castSpell = castSpell

// Peut-on lancer ce niveau de sort depuis `from` sur `cell` ? (null = oui, sinon la raison)
// aimed : case visée sous confusion ; la cible exigée est celle de la case tournée (vidéo du Comte, tour 6 : Stratagème visé sur une case vide)
function canCast(fight, caster, level, from, cell, spellId, aimed) {
  level = effLevel(caster, level, spellId)
  if (caster.cd && caster.cd[spellId] > fight.round) return 'Sort en cours de relance.'
  if (caster.ap < level.apCost) return 'Pas assez de PA.'
  if ((level.statesRequired || []).some(st => !hasState(caster, st))) return 'Il te manque un état pour lancer ce sort.'
  if ((level.statesForbidden || []).some(st => hasState(caster, st))) return 'Un état t\'empêche de lancer ce sort.'
  if ((caster.buffs || []).some(b => b.kind === 'state' && DATA && DATA.states[b.state] && DATA.states[b.state].preventsSpellCast)) return 'Ton état t\'empêche de lancer des sorts.'
  const a = P(from), b = P(cell), d = Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
  if (d < level.minRange || d > maxRangeOf(level, caster)) return 'Hors de portée.'
  if (level.castInLine && !level.castInDiagonal && a.x !== b.x && a.y !== b.y) return 'Le sort se lance en ligne.'
  if (level.castInDiagonal && !level.castInLine && Math.abs(a.x - b.x) !== Math.abs(a.y - b.y)) return 'Le sort se lance en diagonale.'
  if (level.castTestLos && d > 1 && !lineOfSight(fight, from, cell, caster)) return 'Pas de ligne de vue.'
  if (level.needFreeCell && occupied(fight, cell)) return 'La case doit être libre.'
  if (level.needTakenCell && !aimed && !occupied(fight, cell)) return 'Il faut une cible.'
  // variantes d'un même sort chez un monstre (Jaquemart 3655 et 8305 du Comte) : limites communes, comme un seul sort
  // (vidéo réelle : jamais deux Jaquemart dans le même tour)
  const twins = homonyms(caster, spellId)
  if (level.maxCastPerTurn && twins.reduce((n, id) => n + ((caster.casts || {})[id] || 0), 0) >= level.maxCastPerTurn) return 'Plus de lancers possibles ce tour.'
  if (level.maxCastPerTarget) {
    const target = fight.fighters.find(f => f.alive && f.cell === cell)
    const done = target ? twins.reduce((n, id) => n + ((caster.castsOn || {})[id + ':' + target.id] || 0), 0) : 0
    if (target && done >= level.maxCastPerTarget + ((caster.perTargetBonus || {})[spellId] || 0)) return 'Plus de lancers possibles sur cette cible ce tour.'
  }
  if (cooldownLeft(fight, caster, spellId, level) > 0) return 'Sort en cours de relance.'
  return null
}
// tours de relance restants ; relance initiale (initialCooldown) tant que le sort n'a jamais été lancé
function cooldownLeft(fight, f, spellId, level) {
  const last = (f.lastCast || {})[spellId]
  if (last !== undefined) return Math.max(0, (level.minCastInterval || 0) - (fight.round - last))
  if (level.initialCooldown) return Math.max(0, level.initialCooldown + 1 - fight.round - ((f.initialCut || {})[spellId] || 0))
  return 0
}

function dirTo(from, to, fallback) {
  const a = P(from), b = P(to), dx = Math.sign(b.x - a.x), dy = Math.sign(b.y - a.y)
  const i = DIRS.findIndex(([x, y]) => x === dx && y === dy)
  return i < 0 ? fallback : i
}
const DIRS = [[1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]]

function checkEnd(fight) {
  if (fight.phase !== 'fighting') return
  const alive = t => fight.fighters.some(f => f.team === t && f.alive && !f.summoner)
  const won = !alive(TEAM_DEFENDER), lost = !alive(TEAM_CHALLENGER)
  if (!won && !lost) return
  fight.phase = 'ending' // plus aucune action ni tour suivant
  clearTimeout(fight.timer); clearTimeout(fight.readyTimer)
  if (won) { chWin(fight); ascScore(fight) }
  if (fight.sandbox) return
  // le client vide sa file d'animations dès qu'il reçoit la fin : on attend qu'il ait montré les derniers dégâts et la mort.
  // Il répond GameFightTurnReadyMessage quand tout est joué (turnReady) ; sinon, fin au bout de 8 s. Demande envoyée hors de la
  // séquence en cours (checkEnd peut être appelé dedans).
  fight.endWon = won
  const asked = fight.waitingReady // la fin du tour l'a déjà demandé
  fight.waitingReady = true
  if (!asked) setTimeout(() => { if (fight.phase === 'ending') fight.session.send('GameFightTurnReadyRequestMessage', { id: (fight.timeline[fight.turn] || fight.fighters[0]).id }) }, 30)
  fight.readyTimer = setTimeout(() => finish(fight, won), 8000)
}

exports.cast = async function (s, spellId, cell) {
  const fight = s.fight
  if (!fight || fight.phase !== 'fighting') return
  const p = controlled(fight)
  if (spellId === 0 && !p.character) return fight.session.send('GameActionFightNoSpellCastMessage', { spellLevelId: 0 }) // invocation contrôlable : pas d'arme
  const conf = (p.buffs || []).find(b => b.kind === 'confusion')
  if (conf && cell !== p.cell && fight.timeline[fight.turn] === p) {
    // les contraintes du sort (case libre, portée, ligne de vue…) valent d'abord sur la case visée, avant la rotation ; pas la cible exigée
    if (!await castSpell(fight, p, spellId, cell, true)) return
    const to = rotateCell(p.cell, cell, conf.eighths)
    if (to < 0 || !fightWalkable(fight.map, to)) return confusedFail(fight, p, spellId)
    journal(fight, `${nameOf(p)} est confus : case ${cell} → ${to}`)
    cell = to
  }
  const ok = await castSpell(fight, p, spellId, cell)
  if (ok && endIfDead(fight, p)) return
  if (ok) await refreshAlly(fight, p)
  if (ok && fight.phase === 'fighting') {
    const sp = DATA && DATA.spells[spellId]
    const what = spellId === 0 && p.weapon ? p.weapon.name : sp ? sp.nameId : 'un sort'
    snapshot(fight, `Tour ${fight.round} : ${nameOf(p)} ${spellId === 0 && p.weapon ? 'frappe avec' : 'lance'} ${what} (${p.ap} PA restants)`, 'action')
  }
}
exports.castOnTarget = async function (s, spellId, targetId) {
  const fight = s.fight
  const t = fight && byId(fight, targetId)
  if (t) await exports.cast(s, spellId, t.cell)
}

// =================================================================== IA DES MONSTRES
// Inspirée de Symbioz : à chaque tour, le monstre frappe s'il le peut, sinon il s'approche
// d'une case d'où il peut frapper (ou au plus près), puis réessaie.
let FAST = 0 // banc d'essai de l'IA : aucune attente
const sleep = ms => FAST ? Promise.resolve() : new Promise(r => setTimeout(r, ms))
const MOVE_DIRS = [[1, 0], [0, -1], [-1, 0], [0, 1]] // en combat : pas de diagonale

// =================================================================== INVISIBILITÉ : ce que savent les ennemis
// Un invisible reste localisé à sa dernière position connue (devenir invisible, lancer un sort qui le révèle, être touché).
// Les ennemis voient ensuite les PM qu'il dépense en marchant, pas où il va : les cases possibles sont celles à portée de
// marche de cette position. Une poussée, une attirance ou une téléportation subie ne compte pas : ils ne l'anticipent pas.
const isInvisible = x => (x.buffs || []).some(b => b.kind === 'invisible')
// Sort qui ne révèle pas son lanceur : il ne fait que poser des pièges (400), ou les données le cachent (hideCast)
function silentSpell(level) {
  const fx = ((level && level.effects) || []).filter(e => !e.isPreview)
  return !!level && (!!level.hideCast || (fx.length > 0 && fx.every(e => e.effectId === 400)))
}
function invisSeen(fight, x, show = true) {
  if (!x.alive || !isInvisible(x)) return
  x.invis = { cell: x.cell, mp: 0, miss: [] }
  if (show) fight.session.send('GameActionFightInvisibleDetectedMessage', { actionId: 0, sourceId: x.id, targetId: x.id, cellId: x.cell })
}
function invisCandidates(fight, x) {
  const k = x.invis
  if (!k) return []
  const blocked = new Set(fight.fighters.filter(y => y.alive && y !== x && !isInvisible(y)).map(y => y.cell))
  const seen = new Set([k.cell])
  let front = [k.cell]
  for (let i = 0; i < k.mp && front.length; i++) {
    const next = []
    for (const c of front) {
      const p = P(c)
      for (const [dx, dy] of MOVE_DIRS) {
        const n = cellAt(p.x + dx, p.y + dy)
        if (n < 0 || seen.has(n) || !fightWalkable(fight.map, n) || blocked.has(n)) continue
        seen.add(n); next.push(n)
      }
    }
    front = next
  }
  return [...seen].filter(c => !blocked.has(c) && !k.miss.includes(c))
}
// Pendant que l'IA réfléchit, chaque ennemi invisible est mis sur une case supposée (tirée au hasard parmi les possibles,
// gardée pour le tour du monstre tant qu'elle n'est pas écartée) ; ses vraies cases sont rendues avant d'agir.
function ghostsOn(fight, f, ctx) {
  const out = []
  for (const x of fight.fighters.filter(x => x.alive && x.team !== f.team && isInvisible(x) && x.invis)) {
    const cand = invisCandidates(fight, x)
    if (!cand.length) continue
    ctx.guess = ctx.guess || {}
    if (!cand.includes(ctx.guess[x.id])) ctx.guess[x.id] = cand[Math.floor(Math.random() * cand.length)]
    out.push([x, x.cell]); x.cell = ctx.guess[x.id]; x._ghost = true
  }
  return out
}
function ghostsOff(list) { for (const [x, cell] of list) { x.cell = cell; delete x._ghost } }
const seenByAi = (x, f) => x.team === f.team || !isInvisible(x) || !!x._ghost
exports._invisCandidates = invisCandidates
exports._invisSeen = invisSeen
exports._silentSpell = silentSpell

// distance de marche réelle (obstacles et combattants contournés, sans limite de PM) jusqu'à une case au contact d'un ennemi
function contactDistances(fight, f, enemies) {
  const dist = new Map(), queue = []
  for (const e of enemies) {
    const p = P(e.cell)
    for (const [dx, dy] of MOVE_DIRS) {
      const n = cellAt(p.x + dx, p.y + dy)
      if (n < 0 || dist.has(n) || !fightWalkable(fight.map, n) || occupied(fight, n, f)) continue
      dist.set(n, 0); queue.push(n)
    }
  }
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i], p = P(c)
    for (const [dx, dy] of MOVE_DIRS) {
      const n = cellAt(p.x + dx, p.y + dy)
      if (n < 0 || dist.has(n) || !fightWalkable(fight.map, n) || occupied(fight, n, f)) continue
      dist.set(n, dist.get(c) + 1); queue.push(n)
    }
  }
  return dist
}
function reachable(fight, f) {
  const out = new Map([[f.cell, [f.cell]]])
  let frontier = [f.cell]
  for (let step = 0; step < f.mp; step++) {
    const next = []
    for (const c of frontier) {
      const p = P(c)
      for (const [dx, dy] of MOVE_DIRS) {
        const n = cellAt(p.x + dx, p.y + dy)
        if (n < 0 || out.has(n) || !fightWalkable(fight.map, n) || occupied(fight, n, f)) continue
        out.set(n, [...out.get(c), n])
        next.push(n)
      }
    }
    frontier = next
  }
  return out
}

// sorts de soutien que le monstre peut se lancer (bonus de stats, bouclier, armure), sans dégâts
async function supportSpells(f) {
  const spells = await G.getClass('Spells'), levels = await G.getClass('SpellLevels')
  const out = []
  for (const id of (f.monster && f.monster.spells) || []) {
    const sp = spells[id]
    if (!sp || !sp.spellLevels.length) continue
    const grade = monsterGrade(sp, f.monster.grade, id => levels[id])
    const lvl = levels[sp.spellLevels[grade - 1]]
    if (!lvl || lvl.effects.some(e => ELEMENT[e.effectId])) continue
    const good = lvl.effects.some(e => (e.duration > 0 && STAT[e.effectId] && STAT[e.effectId][1]) || e.effectId === 2849 || e.effectId === 265)
    if (good && lvl.minRange === 0) out.push({ id, grade, lvl })
  }
  return out
}

async function attackSpells(f) {
  const spells = await G.getClass('Spells'), levels = await G.getClass('SpellLevels')
  const out = []
  for (const id of (f.monster && f.monster.spells) || []) {
    const sp = spells[id]
    if (!sp || !sp.spellLevels.length) continue
    const grade = monsterGrade(sp, f.monster.grade, id => levels[id])
    const lvl = levels[sp.spellLevels[grade - 1]]
    if (!lvl || !lvl.effects.some(e => ELEMENT[e.effectId] && !(e.duration > 0))) continue
    out.push({ id, grade, lvl })
  }
  return out.sort((a, b) => b.lvl.apCost - a.lvl.apCost) // les plus gros sorts d'abord
}

function usableFrom(fight, f, spells, from, target) {
  return spells.find(sp => !canCast(fight, f, sp.lvl, from, target.cell, sp.id))
}

// Retrait de PA/PM : chaque point peut être esquivé selon retrait du lanceur / esquive de la cible et les points restants
function removePoints(fight, caster, t, k, n, dodgeable, e) {
  const s = fight.session
  if (k === 'mp' && n > 0) fireTriggers(fight, t, { kind: 'mpTry' }, caster)
  const cur = () => (k === 'ap' ? t.ap : t.mp), max = Math.max(1, k === 'ap' ? t.maxAp : t.maxMp)
  let lost = 0, dodged = 0
  for (let i = 0; i < n && cur() - lost > 0; i++) {
    const p = dodgeable ? Math.max(0, Math.min(1, 0.5 * (Math.max(1, removalOf(caster, k)) / Math.max(1, dodgeOf(t, k))) * ((cur() - lost) / max))) : 1
    if (Math.random() < p) lost++
    else dodged++
  }
  chRemoval(fight, caster, t, k)
  if (dodged || lost) journal(fight, `  ${nameOf(t)} : −${lost} ${k === 'ap' ? 'PA' : 'PM'}${dodged ? ` (${dodged} esquivé${dodged > 1 ? 's' : ''})` : ''}`)
  if (dodged) s.send('GameActionFightDodgePointLossMessage', { actionId: k === 'ap' ? 308 : 309, sourceId: caster.id, targetId: t.id, amount: dodged })
  if (lost) {
    if (k === 'ap') t.ap -= lost; else t.mp -= lost
    s.send('GameActionFightPointsVariationMessage', { actionId: k === 'ap' ? 101 : 127, sourceId: caster.id, targetId: t.id, delta: -lost })
    fireTriggers(fight, t, { kind: k }, caster)
  }
  return lost
}

// Tacle : en quittant une case au contact d'ennemis, on perd une part de ses PM et PA
// (chaque tacleur : fuite + 2 / (2 × (tacle + 2)), les parts se multiplient)
const enemiesAround = (fight, f, cell) => fight.fighters.filter(x => x.alive && x !== f && x.team !== f.team && G.dist(x.cell, cell) === 1)
// PA et PM perdus en quittant cette case avec ces PM et PA (rien si personne ne tacle ou si la fuite suffit)
function tackleLoss(fight, f, cell, mp, ap) {
  if (hasState(f, 96)) return null // intaclable
  if (f.monster && f.monster.id === 3120) return null // Roublabot : jamais taclé (retour de l'utilisateur, rien dans les données)
  const tacklers = enemiesAround(fight, f, cell).filter(x => !hasState(x, 95) && can(x, 'canTackle')) // intacleur, bombe, Roublabot… : ne tacle pas
  if (!tacklers.length) return null
  let ratio = 1
  for (const t of tacklers) ratio *= Math.max(0, Math.min(1, (evadeOf(f) + 2) / (2 * (tackleOf(t) + 2))))
  const mpLost = Math.floor(mp * (1 - ratio) + 0.5), apLost = Math.floor(ap * (1 - ratio) + 0.5)
  return mpLost || apLost ? { tacklers, mpLost, apLost } : null
}
function tackle(fight, f, cell) {
  const t = tackleLoss(fight, f, cell, f.mp, f.ap)
  if (!t) return
  const { tacklers, mpLost, apLost } = t
  journal(fight, `  ${nameOf(f)} est taclé : −${apLost} PA, −${mpLost} PM`)
  chTackled(fight, f)
  const s = fight.session
  sequence(s, f.id, SEQ_MOVE, 104, () => {
    s.send('GameActionFightTackledMessage', { actionId: 104, sourceId: f.id, tacklersIds: tacklers.map(t => t.id) })
    if (apLost) { f.ap -= apLost; s.send('GameActionFightPointsVariationMessage', { actionId: 101, sourceId: f.id, targetId: f.id, delta: -apLost }) }
    if (mpLost) { f.mp -= mpLost; s.send('GameActionFightPointsVariationMessage', { actionId: 127, sourceId: f.id, targetId: f.id, delta: -mpLost }) }
  })
}
// Parcourt un chemin en appliquant le tacle à chaque case quittée au contact d'un ennemi (le chemin est coupé là)
function walkPath(fight, f, path) {
  let cur = 0
  while (cur < path.length - 1 && f.mp > 0 && f.alive && fight.phase === 'fighting') {
    tackle(fight, f, path[cur])
    if (f.mp <= 0) break
    let end = cur + 1
    // le chemin n'est coupé que là où le tacle retire vraiment des PA ou des PM : passer au contact d'un ennemi sans être
    // taclé (fuite suffisante, intaclable) reste un seul déplacement, sans arrêt ni animation de marche
    while (end < path.length - 1 && end - cur < f.mp && !tackleLoss(fight, f, path[end], f.mp - (end - cur), f.ap)) end++
    end = Math.min(end, cur + f.mp)
    moveFighter(fight, f, path.slice(cur, end + 1))
    if (f.cell !== path[end]) break // piège
    cur = end
  }
}

function moveFighter(fight, f, path) {
  const s = fight.session
  // un piège ou un mur arrête le déplacement sur sa case. Chaque PM utilisé dans un mur le déclenche, même d'une case du mur
  // à une autre (retour de l'utilisateur du 28 décembre 2026)
  const trapAt = path.slice(1).findIndex(c => marksAt(fight, c, f).length)
  if (trapAt >= 0) path = path.slice(0, trapAt + 2)
  const cost = path.length - 1
  if (cost <= 0) return
  journal(fight, `${nameOf(f)} se déplace : case ${path[0]} → ${path[path.length - 1]} (${cost} PM)`)
  chMove(fight, f, cost)
  sequence(s, f.id, SEQ_MOVE, 5, () => {
    s.send('GameMapMovementMessage', { keyMovements: path, actorId: f.id })
    f.mp -= cost
    if (f.invis) f.invis.mp += cost
    painFor(fight, f, 'mp', cost)
    f.dir = dirTo(path[path.length - 2], path[path.length - 1], f.dir)
    leaveCells(f, ...path.slice(0, -1))
    f.cell = path[path.length - 1]
    const held = f.carrying && byId(fight, f.carrying)
    if (held && held.alive) held.cell = f.cell
    s.send('GameActionFightPointsVariationMessage', { actionId: ACTION_MP_USE, sourceId: f.id, targetId: f.id, delta: -cost })
  })
  if (trapAt >= 0) { triggerTrap(fight, f, marksAt(fight, f.cell, f)[0]); checkEnd(fight) }
}

// =================================================================== IA DES MONSTRES
// Inspirée d'Araknemu (émulateur Dofus 1.29) : chaque lancer possible est simulé (dégâts, soins, bonus, morts
// probables), puis un profil de comportement essaie ses générateurs d'action dans l'ordre, jusqu'à ne plus rien
// trouver d'utile. Profils : agressif, tactique (garde ses distances), soutien (soigne/boost ses alliés),
// fuyard (frappe puis s'éloigne), bloqueur (colle l'ennemi le plus proche), immobile.
const AI_PROFILES = ['aggressive', 'tactical', 'support', 'runaway', 'blocking', 'fixed']
// s'approche pour frapper ; après avoir frappé, se cache derrière un obstacle (hors de vue de ses ennemis), sinon fuit
// (Granduk, retours de l'utilisateur du 5 et du 14 décembre 2026)
const MELEE_OR_FLEE = new Set([3410])
// va toujours au corps à corps, par le chemin réel (obstacles contournés), puis frappe (Nocturlabe, retour du 14 décembre 2026 :
// il se cachait quand il ne pouvait pas frapper)
const MELEE_ALWAYS = new Set([3415, 3443])
const BOOST_W = { actionPoints: 200, movementPoints: 120, range: 15, damagesBonusPercent: 2, allDamagesBonus: 8, criticalHit: 8,
  healBonus: 4, strength: 2, intelligence: 2, chance: 2, agility: 2, wisdom: 1, vitality: 1, lifePoints: 1, shieldPoints: 1,
  tackleBlock: 3, tackleEvade: 3, dodgePALostProbability: 3, dodgePMLostProbability: 3, initiative: 0.1, prospecting: 0 }
const boostWeight = stat => BOOST_W[stat] ?? (/ResistPercent|globalResist/.test(stat) ? 6 : /Reduction/.test(stat) ? 3 : 1)
const avg = e => ((e.diceNum || 0) + Math.max(e.diceNum || 0, e.diceSide || 0)) / 2

// niveau d'un sort de monstre : celui de son grade, sauf les niveaux que le sort lance lui-même comme sous-sort
// (Shulshok d'Ul'Khan : le niveau 2 n'est que l'invocation des Shushbouls, lancée par le niveau 1 ; au grade 5, le
// monstre prenait ce niveau 2, sans relance initiale, et invoquait dès le tour 1)
function monsterGrade(sp, grade, levelOf) {
  const n = sp.spellLevels.length, sub = new Set()
  for (const lid of sp.spellLevels) for (const e of ((levelOf(lid) || {}).effects || [])) if (e.diceNum === sp.id && e.diceSide >= 1) sub.add(e.diceSide)
  for (let g = Math.min(Math.max(1, grade), n); g >= 1; g--) if (!sub.has(g)) return g
  return Math.min(Math.max(1, grade), n)
}
// sorts du monstre qui portent le même nom que spellId (lui compris)
function homonyms(f, spellId) {
  const sp = DATA && DATA.spells[spellId]
  if (!f.monster || !sp) return [spellId]
  return [...new Set([spellId, ...(f.monster.spells || []).filter(id => DATA.spells[id] && DATA.spells[id].nameId === sp.nameId)])]
}
async function monsterSpells(f) {
  if (f._spells) return f._spells
  await loadData()
  const out = []
  for (const id of (f.monster && f.monster.spells) || []) {
    const sp = DATA.spells[id]
    if (!sp || !sp.spellLevels.length) continue
    const grade = monsterGrade(sp, f.monster.grade || 1, id => DATA.levels[id])
    const lvl = DATA.levels[sp.spellLevels[grade - 1]]
    if (lvl && lvl.effects && lvl.effects.length) out.push({ id, grade, lvl })
  }
  f.spellGrades = Object.fromEntries(out.map(sp => [sp.id, sp.grade]))
  return (f._spells = out)
}

// Profil choisi d'après les sorts (ou imposé dans le scénario)
function aiProfile(fight, f, spells) {
  if (AI_PROFILES.includes(f.ai)) return f.ai
  if (bossKind(f) === 'ulkhan') return 'aggressive' // ses sorts portent loin : en « tactique », il fuyait
  if (bossKind(f) === 'harebourg') return 'aggressive' // il frappe puis vient au corps à corps (retour de l'utilisateur)
  if (bossKind(f) === 'frizz') return 'aggressive' // elle reculait quand elle ne pouvait pas frapper : elle doit foncer (retour du 7 décembre 2026)
  if (f.monster && MELEE_OR_FLEE.has(f.monster.id)) return 'meleeOrFlee'
  if (f.monster && MELEE_ALWAYS.has(f.monster.id)) return 'melee'
  const dmg = spells.filter(sp => sp.lvl.effects.some(e => ELEMENT[e.effectId] && !(e.duration > 0)))
  const helps = spells.some(sp => sp.lvl.range > 0 && sp.lvl.effects.some(e => e.effectId === 108 ||
    (e.duration > 0 && STAT[e.effectId] && STAT[e.effectId][1] && /a/.test(String(e.targetMask || '')))))
  if (!f.maxMp) return 'fixed'
  if (helps && fight.fighters.some(x => x.alive && x !== f && x.team === f.team)) return 'support'
  if (!dmg.length) return 'blocking'
  if (dmg.every(sp => sp.lvl.range >= 3)) return 'tactical'
  return 'aggressive'
}

// Dégâts possibles [min, max] d'un effet sur une cible (mêmes formules que le vrai calcul)
function damageRange(caster, target, e) {
  const melee = G.dist(caster.cell, target.cell) <= 1
  if (hasState(target, 56) || hasState(target, 320) || (melee && hasState(target, 192)) || (!melee && (hasState(target, 193) || hasState(target, 1277)))) return [0, 0]
  const [el, stat] = ELEMENT[e.effectId]
  const one = v => {
    v = Math.floor(v * (100 + Math.max(0, caster.carac[stat] || 0) + (caster.carac.power || 0) + (caster.carac.spellPower || 0)) / 100) + (caster.carac.damages || 0)
    v = resist(target, el, v)
    // armures (Rémission sur une bombe, Féca…), comme armorReduce : l'IA en tient compte pour choisir sa cible
    // (vrai combat du Comte, tour 2 : le Nocturlabe charge la bombe sans Rémission)
    for (const b of (target.buffs || [])) if (b.kind === 'armor' && (!b.only || (b.only === 'melee') === melee)) v -= b.value
    return Math.max(0, v)
  }
  return [one(e.diceNum || 0), one(Math.max(e.diceNum || 0, e.diceSide || 0))]
}

// Simulation d'un lancer : ce que le sort ferait, en moyenne, à chaque camp
let SUMMON_TARGET_W = 0.2
// score d'attaque en ne comptant que les personnages (invocations ennemies ignorées)
function charsOnly(fn) { const w = SUMMON_TARGET_W; SUMMON_TARGET_W = 0; try { return fn() } finally { SUMMON_TARGET_W = w } }
function simulate(fight, caster, sp, from, cell, main) {
  const sim = { enemiesLife: 0, alliesLife: 0, selfLife: 0, killedEnemies: 0, killedAllies: 0, suicide: 0,
    enemiesBoost: 0, alliesBoost: 0, selfBoost: 0, invocation: 0, mainEnemyLife: 0, mainEnemyKill: 0, apGain: 0 }
  const side = t => t === caster ? 'self' : t.team === caster.team ? 'allies' : 'enemies'
  const life = (t, v, kill = 0) => {
    const k = side(t)
    // une invocation ennemie (bombe, Chaferfu…) compte bien moins qu'un personnage : le Comte frappait une bombe
    // à sa portée plutôt que d'aller frapper le joueur (retour de l'utilisateur du 16 décembre 2026)
    if (k === 'enemies' && t.summoner && !t.controllable) { v *= SUMMON_TARGET_W; kill *= SUMMON_TARGET_W }
    sim[k + 'Life'] += v
    if (k === 'self') sim.suicide += kill; else if (k === 'allies') sim.killedAllies += kill; else sim.killedEnemies += kill
    if (t === main) { sim.mainEnemyLife += v; sim.mainEnemyKill += kill }
  }
  // même poids réduit pour un affaiblissement : Hibougie du Granduk vise le joueur, pas la bombe (vidéo réelle)
  const boost = (t, v) => { const k = side(t); sim[k + 'Boost'] += k === 'enemies' && t.summoner && !t.controllable ? v * SUMMON_TARGET_W : v }
  const damage = (t, [a, b]) => {
    const hp = t.life + (t.shield || 0)
    const kill = a >= hp ? 1 : b < hp ? 0 : (b - hp) / Math.max(1, b - a)
    const value = kill === 1 ? hp : kill === 0 ? (a + b) / 2 : ((a + hp) / 2) * (1 - kill) + hp * kill
    life(t, -value, kill)
    return value
  }
  const saved = caster.cell
  caster.cell = from
  try {
    for (const e of sp.lvl.effects) {
      if (e.isPreview) continue
      const id = e.effectId
      if (id === 780) { // ramener un allié mort : très intéressant s'il y en a un et que la case est libre
        const dead = (fight.deaths || []).some(d => { const x = byId(fight, d); return x && !x.alive && x.team === caster.team && !x.summoner })
        if (dead && !occupied(fight, cell) && fightWalkable(fight.map, cell)) sim.alliesBoost += 400
        continue
      }
      if (SUMMON_EFFECTS.has(id)) {
        const mine = fight.fighters.filter(x => x.alive && x.summoner === caster.id).length
        if (!occupied(fight, cell) && fightWalkable(fight.map, cell) && mine < MAX_SUMMONS_MONSTER) sim.invocation += 150
        continue
      }
      // un ennemi invisible n'est pas vu : l'IA ne compte pas sur lui
      const targets = targetsFor(fight, caster, zoneCells(fight, caster, cell, e.rawZone), e.targetMask)
        .filter(t => seenByAi(t, caster))
      const trig = e.triggers || 'I'
      for (const t of targets) {
        if (ELEMENT[id] && trig === 'I' && !(e.duration > 0)) {
          const v = damage(t, damageRange(caster, t, e))
          // vol de vie : sur une invocation ennemie, il compte aussi pour moins (Surchauffense du Nocturlabe visait la bombe)
          if (id <= 95) life(caster, Math.min(caster.maxLife - caster.life, v / 2) * (t.team !== caster.team && t.summoner && !t.controllable ? SUMMON_TARGET_W : 1))
        } else if (ELEMENT[id] && e.duration > 0) {
          const [a, b] = damageRange(caster, t, e)
          life(t, -Math.min(t.life, (a + b) / 2 * e.duration) * 0.75)
        } else if (id >= 1067 && id <= 1071 && trig === 'I') { // x % des PV de la cible (Légoglace du Stalak : jamais lancé avant)
          const el = { 1067: 'earth', 1068: 'water', 1069: 'fire', 1070: 'air', 1071: 'neutral' }[id]
          const v = resist(t, el, Math.floor(t.life * avg(e) / 100))
          damage(t, [v, v])
        } else if (id === 141 && trig === 'I') { // tue la cible (Fission de Grozilla, Fossoiement…)
          if (!hasState(t, 56)) life(t, -(t.life + (t.shield || 0)), 1)
        } else if (id === 108) {
          life(t, Math.min(t.maxLife - t.life, Math.floor(avg(e) * (100 + (caster.carac.intelligence || 0)) / 100) + (caster.carac.heal || 0)))
        } else if (id === 101 || id === 168 || id === 127 || id === 169 || id === 77) {
          boost(t, -avg(e) * boostWeight(id === 101 || id === 168 ? 'actionPoints' : 'movementPoints') * 0.6)
        } else if (STAT[id] && trig === 'I') {
          const [stat, up] = STAT[id]
          const turns = Math.min(3, e.duration > 0 ? e.duration : 1)
          // déjà sous l'effet de ce sort : pas la peine de le relancer
          if ((t.buffs || []).some(b => b.spellId === sp.id && b.sourceId === caster.id)) continue
          boost(t, (up ? 1 : -1) * avg(e) * boostWeight(stat) * turns)
          if (t === caster && stat === 'actionPoints' && up) sim.apGain += avg(e)
        } else if (id === 776 && trig === 'I') { // érosion (Hibougie du Granduk, lancée à chaque tour en jeu réel) : un affaiblissement
          if ((t.buffs || []).some(b => b.spellId === sp.id && b.sourceId === caster.id)) continue
          boost(t, -avg(e) * 4)
        } else if (id === 2849 || id === 1040 || id === 265) {
          if ((t.buffs || []).some(b => b.spellId === sp.id)) continue
          boost(t, avg(e) * (id === 2849 ? levelOf(caster) / 100 : 1) * 3)
        }
      }
    }
  } finally { caster.cell = saved }
  return sim
}

// Évaluations (reprises du principe d'Araknemu) : null = lancer à écarter
const AI_RATE = {
  attack(sim, ctx) {
    if (sim.enemiesLife >= 0) return null
    if (sim.killedEnemies < ctx.enemies - 0.01) {
      if (sim.suicide > sim.killedEnemies) return null
      if (sim.killedAllies > sim.killedEnemies) return null
      if (sim.killedEnemies < 0.99 && sim.enemiesLife >= sim.alliesLife + sim.selfLife) return null
    }
    const dmg = -sim.enemiesLife - sim.mainEnemyLife + sim.alliesLife + sim.selfLife * 2
    const boost = Math.min(Math.max(dmg, 0), (sim.alliesBoost + sim.selfBoost - sim.enemiesBoost) / 10)
    const kill = ctx.avgEnemyLife * (sim.killedEnemies + sim.mainEnemyKill - 1.5 * sim.killedAllies - 2 * sim.suicide)
    return dmg + boost + kill
  },
  boostSelf: sim => sim.selfBoost > 0 && sim.selfLife >= 0 && sim.alliesLife >= 0 && sim.enemiesLife <= 0 ? sim.selfBoost + sim.alliesBoost / 2 : null,
  boostAllies: sim => sim.alliesBoost > 0 && sim.alliesLife >= 0 && sim.selfLife >= 0 ? sim.alliesBoost + sim.selfBoost / 2 : null,
  heal: sim => sim.alliesLife + sim.selfLife > 0 && sim.enemiesLife <= 0 && sim.killedAllies === 0 ? (sim.alliesLife + sim.selfLife) * 1.5 : null,
  debuff: sim => sim.enemiesBoost < 0 && sim.alliesLife >= 0 && sim.selfLife >= 0 ? -sim.enemiesBoost : null,
  invoke: sim => sim.invocation > 0 && sim.selfLife >= 0 ? sim.invocation : null,
  revive: sim => sim.alliesBoost >= 400 ? sim.alliesBoost : null,
}

// Meilleur lancer d'un type depuis une case
function bestCast(fight, f, spells, from, kind, ctx) {
  let best = null
  const alive = fight.fighters.filter(x => x.alive && seenByAi(x, f))
  for (const sp of spells) {
    if (f.ap < sp.lvl.apCost) continue
    const isSummon = sp.lvl.effects.some(e => SUMMON_EFFECTS.has(e.effectId))
    if ((kind === 'invoke') !== isSummon) continue
    if (kind === 'revive' && !sp.lvl.effects.some(e => e.effectId === 780)) continue
    const maxR = maxRangeOf(sp.lvl, f)
    for (let cell = 0; cell < 560; cell++) {
      const d = G.dist(from, cell)
      if (d < sp.lvl.minRange || d > maxR) continue
      if (!isSummon && !alive.some(x => G.dist(x.cell, cell) <= 3)) continue
      if (canCast(fight, f, sp.lvl, from, cell, sp.id)) continue
      const sim = simulate(fight, f, sp, from, cell, ctx.main)
      const raw = AI_RATE[kind](sim, ctx)
      if (raw === null || raw <= 0) continue
      const score = raw / Math.max(0.1, sp.lvl.apCost - sim.apGain)
      if (!best || score > best.score) best = { sp, cell, score }
    }
  }
  return best
}

// Générateurs : chacun renvoie une action à faire maintenant, ou rien
function aiGenerators(fight, f, spells, ctx) {
  const visible = x => seenByAi(x, f)
  const enemies = () => fight.fighters.filter(x => x.alive && x.team !== f.team && visible(x))
  const allies = () => fight.fighters.filter(x => x.alive && x.team === f.team && x !== f)
  const nearest = (list, cell) => list.slice().sort((a, b) => G.dist(a.cell, cell) - G.dist(b.cell, cell))[0]
  const cast = kind => () => { const b = bestCast(fight, f, spells, f.cell, kind, ctx); return b && { type: 'cast', ...b } }
  const moveTo = (rate, once, tie) => () => { // tie : départage à note et à marche égales
    if (f.mp <= 0 || ctx.moved[once]) return null
    let best = null
    for (const [cell, path] of reachable(fight, f)) {
      const s = rate(cell, path)
      if (s === null) continue
      if (!best || s > best.s || (s === best.s && (path.length < best.path.length || (tie && path.length === best.path.length && tie(cell) > tie(best.path[best.path.length - 1]))))) best = { s, path }
    }
    if (!best || best.path.length < 2) return null
    const here = rate(f.cell, [f.cell])
    if (here !== null && here >= best.s) return null
    ctx.moved[once] = true
    return { type: 'move', path: best.path }
  }
  const attackScoreFrom = cell => { const b = bestCast(fight, f, spells, cell, 'attack', ctx); return b ? b.score : null }
  // meilleur coup d'une case sur un ennemi précis (sort et coût)
  const castOn = (from, e) => {
    let best = null
    for (const sp of spells) {
      if (f.ap < sp.lvl.apCost || sp.lvl.effects.some(x => SUMMON_EFFECTS.has(x.effectId))) continue
      if (canCast(fight, f, sp.lvl, from, e.cell, sp.id)) continue
      const raw = AI_RATE.attack(simulate(fight, f, sp, from, e.cell, ctx.main), ctx)
      if (raw !== null && raw > 0 && (!best || raw > best.score)) best = { score: raw, ap: sp.lvl.apCost, sp }
    }
    return best
  }
  // deux cibles dans le tour : à dégâts égaux, l'ordre qui coûte le moins de PM, pour garder de quoi se rapprocher ensuite
  // (vrai combat du Comte, tour 2 : la bombe d'abord, 1 PM, puis le joueur, 2 PM, puis il avance ; le labo frappait le
  // joueur, revenait sur ses pas vers la bombe et finissait sans PM)
  const attackPair = () => {
    const key = 'pair' + ctx.casts
    if (f.mp <= 0 || ctx.moved[key] || (ctx.pairPlan && ctx.casts)) return null // paire en cours : le plan ne change plus
    const es = enemies()
    if (es.length < 2) return null
    const reach = [...reachable(fight, f)]
    const hits = es.map(e => reach.map(([cell, path]) => ({ cell, pm: path.length - 1, c: castOn(cell, e) })).filter(h => h.c))
    let best = null
    es.forEach((e1, i) => {
      const firsts = hits[i].sort((a, b) => a.pm - b.pm).slice(0, 6)
      for (const a of firsts) {
        const from = reachable(fight, { ...f, cell: a.cell, mp: f.mp - a.pm })
        es.forEach((e2, j) => {
          if (j === i) return
          for (const [cell, path] of from) {
            const c = castOn(cell, e2)
            if (!c || a.c.ap + c.ap > f.ap || (c.sp === a.c.sp && c.sp.lvl.maxCastPerTurn === 1)) continue
            const pm = a.pm + path.length - 1, s = (a.c.score + c.score) * (1 - 0.02 * pm) // chaque PM gardé vaut 2 % (de quoi avancer ensuite)
            if (!best || s > best.s * 1.01 || (s >= best.s * 0.99 && pm < best.pm)) best = { s, pm, a, raw: a.c.score + c.score, first: es[i], second: e2 }
          }
        })
      }
    })
    if (!best) return null
    const single = Math.max(...hits.flat().map(h => h.c.score))
    if (best.raw <= single) return null
    // second coup prévu : après le premier, il ira le porter (son déplacement « pour attaquer » est déjà pris)
    ctx.pairPlan = { first: best.first, second: best.second }
    if (best.a.cell === f.cell) return null
    ctx.moved[key] = true
    return { type: 'move', path: reach.find(([c]) => c === best.a.cell)[1] }
  }
  // à coup égal et marche égale : au plus près de l'ennemi, personnages d'abord (vidéo du Comte, tour 7 : 345, à 6 cases, et non 399, à 10)
  const acted = () => ctx.casts - (ctx.utility ? ctx.utility.size : 0) // lancers sur un ennemi, sorts sur soi (Hiboumerang) non comptés
  const closest = cell => { const es = enemies(), ch = es.filter(e => !e.summoner || e.controllable); return -Math.min(...(ch.length ? ch : es).map(e => G.dist(e.cell, cell))) }
  // à égalité, la marche en diagonale (Granduk, tour 9 : 426 → 427, et non 399 ou 455)
  const closestDiag = cell => closest(cell) - Math.hypot(P(f.cell).x - P(cell).x, P(f.cell).y - P(cell).y) / 100
  const moveNearEnemy = () => {
    const es = enemies(), ch = es.filter(e => !e.summoner || e.controllable), tg = ch.length ? ch : es
    const aim = nearest(tg, f.cell); if (!aim) return null
    const any = tg === es ? null : contactDistances(fight, f, es)
    const walk = contactDistances(fight, f, tg), s = P(f.cell), t = P(aim.cell), dx = t.x - s.x, dy = t.y - s.y, len2 = dx * dx + dy * dy || 1
    return moveTo(cell => { const e = nearest(tg, cell), p = P(cell), q = P(e.cell)
      const w = walk.has(cell) ? walk.get(cell) : 99 + G.dist(e.cell, cell)
      const off = ((p.x - s.x) * dy - (p.y - s.y) * dx) ** 2 / len2 // écart à la ligne, au carré
      const near = any && any.has(cell) ? any.get(cell) : 0 // à égalité, plus près d'un ennemi quelconque (invocations comprises)
      // à égalité de pas : la case exactement sur la ligne droite vers lui (Comte, tour 1 : 259), sinon la plus proche à vol
      // d'oiseau, l'écart à la ligne comptant pour 0,3 (réglé sur 8 arrivées de la vidéo du Comte : 410, 428 et 299 aux tours
      // 4 à 6, Granduk 325 et 342 aux tours 5 et 6, Cycloïde 373 et 426 aux tours 1 et 2 ; toute valeur de 0,2 à 0,4 convient)
      return -w * 1e6 - near * 1e4 - (off < 1e-9 ? 0 : 1e3) - Math.hypot(p.x - q.x, p.y - q.y) - 0.3 * Math.sqrt(off) }, 'near')()
  }
  return {
    revive: cast('revive'), boostSelf: cast('boostSelf'), boostAllies: cast('boostAllies'), heal: cast('heal'), debuff: cast('debuff'), invoke: cast('invoke'),
    // un bond qui frappe (Pligeon) passe après les autres attaques : il éloigne souvent du corps à corps
    attack: () => {
      const walkOnly = spells.filter(sp => !sp.lvl.effects.some(e => e.effectId === 4 && !e.isPreview))
      const b = (walkOnly.length < spells.length && bestCast(fight, f, walkOnly, f.cell, 'attack', ctx)) || bestCast(fight, f, spells, f.cell, 'attack', ctx)
      return b && { type: 'cast', ...b }
    },
    // Comte Harebourg : il frappe d'où il est l'ennemi le plus proche à portée, bombe ou personnage, et ne marche que s'il ne peut
    // rien frapper (vidéo, tour 8 : Jaquemart sur la Tornabombe à 2 cases, le joueur étant à 4, puis Contretemps sur les deux
    // Explobombes alignées, sans bouger)
    strikeNear: () => {
      if (bossKind(f) !== 'harebourg') return null
      for (const e of enemies().sort((a, b) => G.dist(a.cell, f.cell) - G.dist(b.cell, f.cell))) {
        const c = castOn(f.cell, e)
        if (c) return { type: 'cast', sp: c.sp, cell: e.cell }
      }
      // plus rien à frapper d'ici : Multicomte sans marcher, sur l'ennemi le plus proche que l'anneau peut toucher, en visant la
      // case la plus proche où elle est seule touchée, à égalité le plus grand numéro (même tour : de 347, il vise 376, seule la bombe 306
      // est touchée ; réglé sur ce seul lancer) ; son tour s'arrête là
      if (!ctx.casts) return null
      f.ap += ctx.held || 0
      try {
        const hit = (sp, cell, e) => sp.lvl.effects.some(x => ELEMENT[x.effectId] && !x.isPreview && zoneCells(fight, f, cell, x.rawZone).includes(e.cell))
        for (const e of enemies().sort((a, b) => G.dist(a.cell, f.cell) - G.dist(b.cell, f.cell))) for (const sp of ctx.late || []) {
          let best = null
          for (let cell = 0; cell < 560; cell++) {
            if (f.ap < sp.lvl.apCost || G.dist(f.cell, cell) > maxRangeOf(sp.lvl, f) || occupied(fight, cell) || !fightWalkable(fight.map, cell)) continue
            if (canCast(fight, f, sp.lvl, f.cell, cell, sp.id) || !hit(sp, cell, e)) continue
            const v = enemies().filter(x => hit(sp, cell, x)).length * 100 + G.dist(f.cell, cell)
            if (!best || v <= best.v) best = { cell, v }
          }
          if (best) { ctx.done = true; return { type: 'cast', sp, cell: best.cell } }
        }
      } finally { f.ap -= ctx.held || 0 }
      return null
    },
    // se placer là où la meilleure attaque est possible, seulement s'il ne peut pas déjà frapper d'ici ; s'il ne peut
    // frapper d'ici qu'une invocation (bombe…), il va frapper un personnage s'il en atteint un (le Comte frappait une bombe
    // à sa portée au lieu d'aller s'aligner sur le joueur, retour du 16 décembre 2026)
    moveToAttack: () => {
      const p = attackPair()
      if (p) return p
      // premier coup de la paire porté : il va frapper la seconde cible (vidéo du Comte, tour 2 : le joueur puis la bombe 394)
      const pp = ctx.pairPlan
      if (pp && ctx.casts && !pp.done && pp.second.alive) {
        const here = castOn(f.cell, pp.second)
        if (here) { pp.done = true; return { type: 'cast', sp: here.sp, cell: pp.second.cell } }
        const to = f.mp > 0 && !ctx.moved.pair2 && [...reachable(fight, f)].filter(([c]) => castOn(c, pp.second)).sort((x, y) => x[1].length - y[1].length)[0]
        if (to && to[1].length > 1) { ctx.moved.pair2 = true; return { type: 'move', path: to[1] } }
      }
      // sur la case du premier coup prévu (arrivé ou déjà dessus) : il frappe d'ici, même si ce n'est qu'une invocation
      if ((ctx.moved['pair' + ctx.casts] || (pp && !ctx.casts && pp.first.alive && castOn(f.cell, pp.first))) && attackScoreFrom(f.cell) !== null) return null
      if (attackScoreFrom(f.cell) === null) return moveTo((cell, path) => attackScoreFrom(cell), 'attack', closest)()
      if (charsOnly(() => attackScoreFrom(f.cell)) !== null) return null
      return charsOnly(() => moveTo((cell, path) => cell === f.cell ? null : attackScoreFrom(cell), 'attack', closest)())
    },
    // tactique : frapper depuis la case la plus sûre parmi les bonnes
    attackFromBestCell: () => moveTo((cell, path) => {
      const s = attackScoreFrom(cell)
      if (s === null) return null
      const e = nearest(enemies(), cell)
      return s + (e ? Math.min(G.dist(e.cell, cell), 6) * 5 : 0) - path.length
    }, 'attack')(),
    // vers les personnages d'abord, pas vers une bombe plus proche (vrai combat du Comte, tour 2 : 301 → 356, vers le joueur)
    // distance par le vrai chemin ; à égalité, la case la plus proche de la ligne droite vers la cible
    // (vidéo du Comte, tour 1 : de 204, 258 à 261 sont à 11 pas du joueur, il va en 259, sur la ligne)
    moveNearEnemy,
    // attirer : un monstre qui ne peut frapper personne d'ici attire vers lui un ennemi éloigné (s'il peut ensuite le frapper)
    attractEnemy: () => {
      // pas s'il peut déjà frapper d'ici ; sinon d'ici, ou en marchant jusqu'à une case alignée (Gargantûl : Fil tracteur,
      // relevé sur la vidéo du Dark Vlad du 16 décembre 2026 ; avant, refusé dès qu'il avait un sort de dégâts à distance)
      if (ctx.moved.pull || attackScoreFrom(f.cell) !== null) return null
      const meleeCost = Math.min(...spells.filter(sp => sp.lvl.effects.some(e => ELEMENT[e.effectId])).map(sp => sp.lvl.apCost), 99)
      const pulls = spells.filter(sp => sp.lvl.effects.some(e => e.effectId === 6 && !e.isPreview) && f.ap - sp.lvl.apCost >= meleeCost)
      if (!pulls.length) return null
      const pullFrom = cell => {
        for (const sp of pulls) {
          const t = enemies().filter(e => G.dist(e.cell, cell) > 1 && can(e, 'canBePushed') && !UNMOVABLE.some(st => hasState(e, st)))
            .sort((a, b) => G.dist(a.cell, cell) - G.dist(b.cell, cell)).find(e => !canCast(fight, f, sp.lvl, cell, e.cell, sp.id))
          if (t) return { sp, t }
        }
        return null
      }
      const p = pullFrom(f.cell)
      if (p) { ctx.moved.pull = true; return { type: 'cast', sp: p.sp, cell: p.t.cell } }
      return moveTo((cell, path) => pullFrom(cell) ? -path.length : null, 'pullWalk')()
    },
    // bond / téléportation : vers une case d'où il pourra frapper (en gardant les PA pour frapper), sinon au plus près
    // échange de place (effet 8) avec un allié ou un ennemi pour se rapprocher, comme un bond (Kaeneko : Surprise partie,
    // lancée presque à chaque tour sur ses alliés dans la vidéo du Sanctuaire, 16 décembre 2026)
    swapNearEnemy: () => {
      if (ctx.moved.swap || UNTELEPORTABLE.some(st => hasState(f, st))) return null
      const sws = spells.filter(sp => sp.lvl.effects.some(e => e.effectId === 8 && !e.isPreview) && f.ap >= sp.lvl.apCost)
      if (!sws.length) return null
      const e0 = nearest(enemies(), f.cell)
      if (!e0) return null
      const walkBest = Math.min(...[...reachable(fight, f).keys()].map(c => G.dist(e0.cell, c)))
      let best = null
      for (const sp of sws) for (const t of fight.fighters) {
        if (!t.alive || t === f || !can(t, 'canSwitchPos') || UNTELEPORTABLE.some(st => hasState(t, st)) || canCast(fight, f, sp.lvl, f.cell, t.cell, sp.id)) continue
        const others = enemies().filter(e => e !== t)
        const ds = others.map(e => G.dist(e.cell, t.cell)); if (t.team !== f.team) ds.push(G.dist(f.cell, t.cell))
        const d = Math.min(...ds)
        if (!(d < walkBest)) continue
        const apLeft = f.ap - sp.lvl.apCost
        const canHit = spells.some(a => a.lvl.apCost <= apLeft && a.lvl.effects.some(x => ELEMENT[x.effectId]) && a.lvl.range >= d && (a.lvl.minRange || 0) <= d)
        const score = (canHit ? 100 : 0) - d
        if (!best || score > best.score) best = { sp, cell: t.cell, score }
      }
      if (!best) return null
      ctx.moved.swap = true
      return { type: 'cast', sp: best.sp, cell: best.cell }
    },
    teleportNearEnemy: () => {
      if (ctx.moved.tp) return null
      const tps = spells.filter(sp => sp.lvl.effects.some(e => e.effectId === 4 && !e.isPreview) && f.ap >= sp.lvl.apCost)
      if (!tps.length || hasState(f, 7) || hasState(f, 6)) return null
      const e0 = nearest(enemies(), f.cell)
      if (!e0) return null
      const walkBest = Math.min(...[...reachable(fight, f).keys()].map(c => G.dist(e0.cell, c)))
      let best = null
      for (const sp of tps) {
        for (let cell = 0; cell < 560; cell++) {
          if (occupied(fight, cell) || !fightWalkable(fight.map, cell)) continue
          const e = nearest(enemies(), cell)
          const d = G.dist(e.cell, cell)
          if (d >= walkBest) continue
          if (canCast(fight, f, sp.lvl, f.cell, cell, sp.id)) continue
          const apLeft = f.ap - sp.lvl.apCost
          const canHit = spells.some(a => a.lvl.apCost <= apLeft && a.lvl.effects.some(x => ELEMENT[x.effectId]) && a.lvl.range >= d && (a.lvl.minRange || 0) <= d)
          const score = (canHit ? 100 : 0) - d
          if (!best || score > best.score) best = { sp, cell, score }
        }
      }
      if (!best) return null
      ctx.moved.tp = true
      return { type: 'cast', sp: best.sp, cell: best.cell }
    },
    // bond en début de tour (Pligeon du Dodox) : si la marche seule ne lui permet pas de frapper avec un autre sort, il bondit
    // d'abord vers l'ennemi, puis marche et frappe ; s'il peut frapper en marchant, il garde le bond pour la fin du tour
    // (retour de l'utilisateur, 12 décembre 2026 ; avant, il marchait puis bondissait)
    leapFirst: () => {
      if (ctx.moved.tp || Object.keys(ctx.moved).length || hasState(f, 7) || hasState(f, 6)) return null // avant toute marche (un sort sur soi avant, comme Duvet Téran, ne compte pas)
      const isTp = sp => sp.lvl.effects.some(e => e.effectId === 4 && !e.isPreview)
      const tps = spells.filter(sp => isTp(sp) && f.ap >= sp.lvl.apCost)
      const hits = spells.filter(sp => !isTp(sp) && sp.lvl.effects.some(e => ELEMENT[e.effectId] && !e.isPreview))
      if (!tps.length || !hits.length) return null
      if (bestCast(fight, f, hits, f.cell, 'attack', ctx)) return null
      const walk = [...reachable(fight, f).keys()]
      if (walk.some(c => bestCast(fight, f, hits, c, 'attack', ctx))) return null
      const es = enemies()
      if (!es.length) return null
      const distTo = c => Math.min(...es.map(e => G.dist(e.cell, c)))
      const walkBest = Math.min(distTo(f.cell), ...walk.map(distTo))
      let best = null
      for (const sp of tps) {
        const apLeft = f.ap - sp.lvl.apCost
        for (let cell = 0; cell < 560; cell++) {
          if (occupied(fight, cell) || !fightWalkable(fight.map, cell) || canCast(fight, f, sp.lvl, f.cell, cell, sp.id)) continue
          const d = distTo(cell), after = Math.max(1, d - f.mp) // distance après la marche qui suit le bond
          if (after >= walkBest) continue
          const canHit = hits.some(a => a.lvl.apCost <= apLeft && maxRangeOf(a.lvl, f) >= after && (a.lvl.minRange || 0) <= after)
          const score = (canHit ? 1000 : 0) - after * 10 - d
          if (!best || score > best.score) best = { sp, cell, score }
        }
      }
      if (!best) return null
      ctx.moved.tp = true
      return { type: 'cast', sp: best.sp, cell: best.cell }
    },
    // Granduk (vidéo réelle du Comte) : va là où il fait le plus (coup au contact + affaiblissement à distance), puis se cache
    moveToAttackBest: () => {
      // le coup compte d'abord (au plus court, pour garder des PM et se cacher), l'affaiblissement seulement à défaut
      const val = cell => { const a = bestCast(fight, f, spells, cell, 'attack', ctx); if (a) return a.score * (enemies().some(e => G.dist(e.cell, cell) <= 3) ? 1 : 0.5) // cible à 3 cases au plus : au tour 2 de la vidéo, il avance de 2 PM (350) avant de frapper la bombe 394, à 4 cases de 336
        const d = bestCast(fight, f, spells, cell, 'debuff', ctx); return d ? d.score / 1000 : null }
      const here = val(f.cell)
      return moveTo((cell, path) => { const v = val(cell); return v === null || (here !== null && v <= here) ? null : v * 1000 - path.length }, 'attack', closestDiag)() // à égalité, au plus près (tour 10 : 455 → 441, et non 440)
    },
    // pas encore frappé : il s'approche ; après avoir frappé : se cache (aucun ennemi ne le voit), sinon fuit
    meleeOrFlee: () => {
      const es = enemies()
      if (!es.length || f.mp <= 0) return null
      if (!acted()) return moveNearEnemy()
      const far = cell => Math.min(...es.map(e => G.dist(e.cell, cell))) * 10 + es.reduce((t, e) => t + G.dist(e.cell, cell), 0)
      // seuls les obstacles de la carte cachent, pas les combattants, qui bougent (vidéo du Comte, tour 7 : 356, et non 358, collé
      // derrière le Comte)
      const walls = { map: fight.map, fighters: [] }
      const sees = (from, cell, e) => lineOfSight(walls, from, cell, e)
      const cells = [...reachable(fight, f).keys()]
      // la cachette la plus sûre, puis la plus proche, puis la plus éloignée des ennemis (vidéo du Comte : 322 → 295, que
      // le joueur ne revoit qu'après 7 pas ; la plus proche, 309, se revoit plus vite, la plus lointaine, 266, après 4)
      // sûreté d'une cachette : nombre de pas qu'un personnage ennemi doit faire pour la revoir
      const chars = es.filter(e => !e.summoner || e.controllable)
      const hidden = cell => (chars.length ? chars : es).every(e => !sees(e.cell, cell, e)) // des personnages : une bombe ne compte pas (tour 7 : 356)
      const around = (chars.length ? chars : es).map(e => [e, [...reachable(fight, { ...e, mp: 8 }).values()]])
      const safety = cell => { const was = f.cell; f.cell = cell
        try { return Math.min(...around.map(([e, ps]) => Math.min(99, ...ps.filter(p => sees(p[p.length - 1], cell, e)).map(p => p.length - 1)))) } finally { f.cell = was } }
      if (cells.some(hidden)) return moveTo((cell, path) => hidden(cell) ? safety(cell) * 1e5 - path.length * 1000 + far(cell) : null, 'far')()
      // une seule bombe est là (une Cawotte ne compte pas ; avec plusieurs bombes, il marche vers une cachette, voir plus bas : 468 au tour 15) : il fuit en ligne droite, au plus loin des personnages, sans revenir vers la case où son tour a
      // commencé ; à égalité, en dépensant tous ses PM, puis la plus petite case (vidéo du Comte : 336, 426, 398, 470 et 398 aux tours 10, 11 et 12)
      const bombs = es.filter(e => e.summoner && e.monster && DATA.bombs && DATA.bombs[e.monster.id]).length
      if (chars.length && bombs === 1 && !ctx.moved.far) {
        const h = P(f.cell), rch = reachable(fight, f)
        const line = new Map(cells.filter(c => { const p = P(c); return (p.x === h.x) !== (p.y === h.y) && rch.get(c).length - 1 === G.dist(c, f.cell) }).map(c => [c, Math.min(...chars.map(e => G.dist(e.cell, c)))]))
        const here = Math.min(...chars.map(e => G.dist(e.cell, f.cell)))
        const far12 = Math.max(...spells.map(sp => maxRangeOf(sp.lvl, f))) + 2 // jamais plus loin que sa portée + 2 (12 cases ; 13 possibles et refusées aux tours 9, 11 et 12)
        const m = moveTo(cell => line.has(cell) && line.get(cell) > here && line.get(cell) <= far12 && G.dist(cell, ctx.cell0) > 2 ? line.get(cell) * 1e6 + G.dist(cell, f.cell) * 1e3 - cell : null, 'far')()
        if (m) return m
      }
      // sinon il marche vers celle qui a le meilleur rapport sûreté / distance (pas du joueur pour la revoir, moins
      // les siens). Vidéo du Comte : 350 → 336 et 365 → 322 vers 295, 385 → 426, 427 → 468 et 428 → 468 (tours 8, 9 et 15) vers 481, derrière le rocher
      if (!ctx.moved.far) {
        const all = reachable(fight, { ...f, mp: 60 })
        const steps = around.map(([e]) => [e, [...reachable(fight, { ...e, mp: 60 }).values()].map(p => [p[p.length - 1], p.length - 1]).sort((x, y) => x[1] - y[1])])
        let goal = null
        for (const [cell, path] of all) {
          if (!hidden(cell)) continue
          const k = path.length - 1, seen = Math.min(...steps.map(([e, cs]) => { const c = cs.find(([q]) => sees(q, cell, e)); return c ? c[1] : 99 }))
          if (!goal || seen - k > goal.v || (seen - k === goal.v && k < goal.k)) goal = { cell, k, v: seen - k }
        }
        if (goal) {
          // à égalité de chemin : d'abord vers le bas à gauche de l'écran, puis par le bas à droite (336 et non 337, 468 et non 439)
          const back = reachable(fight, { ...f, cell: goal.cell, mp: 60 }), left = c => c === goal.cell ? 0 : back.has(c) ? back.get(c).length - 1 : 1e3
          return moveTo((cell, path) => path.length - 1 + left(cell) === goal.k ? -left(cell) * 1e6 - P(cell).y * 1e3 + P(cell).x : null, 'far')()
        }
      }
      // aucune cachette sur la carte : il s'éloigne au plus loin des personnages ; à égalité, une case que le plus proche ne voit pas, puis
      // en reculant tout droit (écart à la ligne personnage → lui), puis la case au plus petit numéro. Vidéo du Comte : 336 au
      // tour 2, 322 au tour 3, 356 au tour 7 (seule case masquée), 426 au tour 8 (dans l'axe, et non 342)
      const tg = chars.length ? chars : es, e0 = nearest(tg, f.cell), o = P(e0.cell), h = P(f.cell), dx = h.x - o.x, dy = h.y - o.y, len = Math.hypot(dx, dy) || 1
      const near = cell => Math.min(...tg.map(e => G.dist(e.cell, cell)))
      return moveTo(cell => { const p = P(cell)
        return near(cell) * 1e6 + (sees(e0.cell, cell, e0) ? 0 : 5e5) - Math.abs((p.x - o.x) * dy - (p.y - o.y) * dx) / len * 1e3 - cell / 1e3 }, 'far')()
    },
    // affaiblir avant d'aller au contact, où Hibougie (portée 3 minimum) ne part plus, en gardant de quoi frapper ; s'il faut
    // marcher pour ça, seulement si c'est plus court que d'aller frapper (vidéo du Comte : tour 2, 295 → 322, deux Hibougie,
    // puis il va frapper la bombe ; tour 3, Hibougie depuis 336, puis Hibouffonnerie en 365)
    debuffFirst: () => {
      const keep = Math.min(...spells.filter(sp => sp.lvl.effects.some(e => ELEMENT[e.effectId] && !e.isPreview)).map(sp => sp.lvl.apCost))
      const cheap = spells.filter(sp => f.ap - sp.lvl.apCost >= keep)
      const from = cell => bestCast(fight, f, cheap, cell, 'debuff', ctx)
      const cost = Math.min(...spells.filter(sp => sp.lvl.effects.some(e => e.effectId === 776)).map(sp => sp.lvl.apCost))
      const three = () => f.ap >= 2 * cost + keep // deux affaiblissements et un coup
      const here = charsOnly(() => from(f.cell)) || ((attackScoreFrom(f.cell) === null || three()) && from(f.cell)) // une bombe à portée de coup : il la frappe d'abord (tour 1), sauf s'il a de quoi lancer trois sorts (tour 14)
      if (here) return { type: 'cast', sp: here.sp, cell: here.cell }
      // déjà un ennemi affaibli, et de quoi en affaiblir un autre avant de frapper : il avance du minimum vers un personnage
      // (vidéo du Comte, tour 14 : bombe depuis 386, 2 PM, le joueur depuis 387, puis il va frapper)
      if (acted() === 1 && f.ap >= cost + keep) {
        // prêt à frapper : un pas en diagonale compte pour un (387, et non 401 à 1 PM)
        const h = P(f.cell), diag = attackScoreFrom(f.cell) !== null
        const steps = (cell, path) => diag ? Math.max(Math.abs(P(cell).x - h.x), Math.abs(P(cell).y - h.y)) : path.length
        const near = cell => diag ? closest(cell) / 100 : 0
        return charsOnly(moveTo((cell, path) => cell !== f.cell && from(cell) ? near(cell) - steps(cell, path) : null, 'debuff1', closestDiag))
      }
      if (acted() || attackScoreFrom(f.cell) !== null) return null
      const toHit = Math.min(...[...reachable(fight, f)].filter(([c]) => attackScoreFrom(c) !== null).map(([, p]) => p.length))
      const walk = () => moveTo((cell, path) => path.length < toHit && from(cell) ? -path.length : null, 'debuff0', closestDiag)()
      return walk() // le premier ennemi à portée, bombe ou personnage (tour 11 : 398 → 412, la bombe, puis 427, le joueur)
    },
    // il lui reste de quoi affaiblir un autre ennemi : il avance du minimum pour l'avoir à portée (vidéo du Comte, tour 7 :
    // Hibougie sur le joueur, 1 PM, Hibougie sur l'Explobombe)
    moveToDebuff: () => {
      if (!acted() || bestCast(fight, f, spells, f.cell, 'debuff', ctx)) return null
      return moveTo((cell, path) => cell !== f.cell && bestCast(fight, f, spells, cell, 'debuff', ctx) ? -path.length : null, 'debuff', closestDiag)()
    },
    // au contact par le chemin le plus court (obstacles contournés) ; s'il y est déjà, il reste
    moveToContact: () => {
      const es = enemies()
      if (!es.length || f.mp <= 0 || es.some(e => G.dist(e.cell, f.cell) === 1)) return null
      // vers les personnages d'abord : une bombe à côté ne l'attire pas (vrai combat du 16 décembre 2026)
      const chars = es.filter(e => !e.summoner || e.controllable)
      const d = contactDistances(fight, f, chars.length ? chars : es)
      // à égalité de marche, la case la plus proche à vol d'oiseau (vrai combat : 468 → 426 plutôt que 481)
      const eu = cell => Math.min(...(chars.length ? chars : es).map(e => Math.hypot(P(e.cell).x - P(cell).x, P(e.cell).y - P(cell).y)))
      // contact hors d'atteinte ce tour : il va s'aligner pour frapper un personnage à distance, ce qui le rapproche
      // (Tonnerre mécanique le fait avancer vers sa cible ; vrai combat du Comte, tour 2 : 426 → 450 aligné sur le joueur)
      const reach = [...reachable(fight, f).keys()]
      if (chars.length && !reach.some(c => d.get(c) === 0) && charsOnly(() => attackScoreFrom(f.cell)) === null) {
        const m = charsOnly(() => moveTo((cell, path) => { const s = attackScoreFrom(cell); return s === null ? null : s * 100 - path.length }, 'charge')())
        if (m) return m
      }
      return moveTo(cell => d.has(cell) ? -d.get(cell) * 100 - eu(cell) : null, 'near')()
    },
    // sorts lancés sur soi (portée 0) que la notation ne sait pas évaluer (Glyphe musical, Cristallisation, Liqueur de Fée Ling,
    // Shushubalba, Hiboumerang…) : lancés en fin de tour avec les PA restants, dès qu’ils sont disponibles (batterie du 7 décembre 2026)
    utility: () => {
      ctx.utility = ctx.utility || new Set()
      for (const sp of spells) {
        if (ctx.utility.has(sp.id) || (sp.lvl.range || 0) > 0 || f.ap < sp.lvl.apCost) continue
        if (sp.lvl.effects.some(e => ELEMENT[e.effectId] && /a/.test(String(e.targetMask || "")) && !/A/.test(String(e.targetMask || "")))) continue
        if (canCast(fight, f, sp.lvl, f.cell, f.cell, sp.id)) continue
        ctx.utility.add(sp.id)
        return { type: "cast", sp, cell: f.cell }
      }
      return null
    },
    moveFarEnemies: moveTo(cell => { const es = enemies(); return es.length ? Math.min(...es.map(e => G.dist(e.cell, cell))) * 10 + es.reduce((t, e) => t + G.dist(e.cell, cell), 0) : null }, 'far'),
    moveNearAllies: moveTo(cell => { const a = nearest(allies(), cell); return a ? -Math.abs(G.dist(a.cell, cell) - 1) : null }, 'allies'),
    blockNearestEnemy: moveTo(cell => { const e = nearest(enemies(), cell); return e ? -G.dist(e.cell, cell) : null }, 'near'),
    // conditions
    lowLife: () => f.life < f.maxLife / 2,
    enemyInRange: () => enemies().some(e => G.dist(e.cell, f.cell) <= (e.mp || 0) + 2),
    hasAllies: () => allies().length > 0,
    castThisTurn: () => ctx.casts > 0,
    hasDistanceSpell: () => spells.some(sp => sp.lvl.range > 1),
  }
}

// Ordre des générateurs par profil (comme les profils d'Araknemu)
function aiPlan(profile, g) {
  return ['revive', ...aiPlanOf(profile, g), 'utility'] // ramener un allié mort passe avant tout ; sorts sur soi non notés en dernier
}
function aiPlanOf(profile, g) {
  switch (profile) {
    case 'tactical': return ['boostSelf', 'attack', 'attackFromBestCell', g.lowLife() && 'heal', 'invoke', 'debuff', 'boostAllies', 'heal',
      g.enemyInRange() ? 'moveFarEnemies' : 'moveNearEnemy']
    case 'support': return g.hasAllies()
      ? ['heal', 'boostAllies', 'invoke', 'debuff', 'attack', 'moveToAttack', 'moveNearAllies']
      : aiPlanOf('tactical', g)
    case 'runaway': return ['boostSelf', 'attack', 'invoke', 'moveToAttack', 'boostAllies', g.castThisTurn() ? 'moveFarEnemies' : 'moveNearEnemy']
    case 'blocking': return ['teleportNearEnemy', 'blockNearestEnemy', 'debuff', 'boostSelf', 'attack']
    case 'meleeOrFlee': return ['boostSelf', 'utility', 'debuffFirst', 'moveToAttackBest', 'attack', 'debuff', 'moveToDebuff', 'invoke', 'boostAllies', 'meleeOrFlee']
    case 'melee': return ['boostSelf', 'moveToContact', 'attack', 'debuff', 'invoke', 'boostAllies']
    case 'fixed': return ['boostSelf', 'attack', 'invoke', 'boostAllies', 'heal', 'debuff']
    default: return ['boostSelf', 'leapFirst', 'strikeNear', g.hasDistanceSpell() && 'moveToAttack', 'attack', 'debuff', 'attractEnemy', 'teleportNearEnemy', 'swapNearEnemy', 'moveNearEnemy', 'invoke', 'boostAllies', 'heal']
  }
}

async function monsterTurn(fight, f) {
  const alive = () => fight.phase === 'fighting' && f.alive && fight.timeline[fight.turn] === f
  await sleep(500)
  const all = await monsterSpells(f)
  const profile = aiProfile(fight, f, all)
  const ctx = { moved: {}, casts: 0, cell0: f.cell }
  const t0 = { ap: f.ap, mp: f.mp, cell: f.cell, life: f.life }
  let stop = 'fin'
  // sorts d'illusions (1097, Multicomte…) : lancés en fin de tour, une fois les déplacements faits, sinon le lanceur
  // bouge après coup et le dédoublement ne sert à rien
  // sorts de mécanique lancés dès que possible (Shulshok d'Ul'Khan : retour aux positions de départ)
  for (const sp of all.filter(sp => (BOSS_OPENERS[bossKind(f)] || []).includes(sp.id))) {
    if (alive() && !canCast(fight, f, sp.lvl, f.cell, f.cell, sp.id) && await castSpell(fight, f, sp.id, f.cell)) await sleep(1000)
  }
  // sorts de mécanique lancés sur un boss allié dès qu'il est à portée (Raidboul : le Shushboul au contact d'Ul'Khan
  // lui retire l'invulnérabilité et meurt ; vidéos réelles, étages 50 et 100)
  for (const sp of all.filter(sp => ALLY_OPENERS[sp.id])) {
    const boss = fight.fighters.find(x => x.alive && x.team === f.team && bossKind(x) === ALLY_OPENERS[sp.id])
    if (boss && alive() && !canCast(fight, f, sp.lvl, f.cell, boss.cell, sp.id) && await castSpell(fight, f, sp.id, boss.cell)) await sleep(1000)
  }
  const late = all.filter(sp => sp.lvl.effects.some(e => e.effectId === 1097))
  let spells = all.filter(sp => !late.includes(sp)), lastPhase = false
  // PA gardés pour l'illusion de fin de tour (Multicomte) : sinon les attaques les prennent tous et elle ne part jamais
  // (sauf si un état l'interdit : Multicomte n'est lançable que lorsque le Comte n'est plus invulnérable)
  const ready = late.filter(sp => !(f.cd && f.cd[sp.id] > fight.round) && !cooldownLeft(fight, f, sp.id, sp.lvl) &&
    (sp.lvl.statesRequired || []).every(st => hasState(f, st)) && !(sp.lvl.statesForbidden || []).some(st => hasState(f, st)))
  const reserve = ready.length ? Math.min(...ready.map(sp => effLevel(f, sp.lvl, sp.id).apCost || 0)) : 0
  for (let step = 0; step < 15 && alive() && !ctx.done; step++) {
    const ghosts = ghostsOn(fight, f, ctx)
    const enemies = fight.fighters.filter(x => x.alive && x.team !== f.team && seenByAi(x, f))
    if (!enemies.length) { ghostsOff(ghosts); break }
    ctx.enemies = enemies.length
    ctx.avgEnemyLife = enemies.reduce((t, e) => t + e.maxLife, 0) / enemies.length
    // cible principale : proche et fragile, avec une préférence pour les soigneurs
    const healer = x => x.isPlayer && Object.keys(x.spells || {}).some(id => DATA.spells[id] && (DATA.levels[DATA.spells[id].spellLevels[0]] || { effects: [] }).effects.some(e => e.effectId === 108))
    const weight = x => G.dist(x.cell, f.cell) * 10 + 60 * (x.life + (x.shield || 0)) / Math.max(1, x.maxLife) - (healer(x) ? 25 : 0)
    // un personnage plutôt qu'une invocation (bombe proche et fragile : le Nocturlabe en faisait sa cible principale)
    const mains = enemies.filter(x => !x.summoner || x.controllable)
    ctx.main = (mains.length ? mains : enemies).slice().sort((a, b) => weight(a) - weight(b))[0]
    const held = !lastPhase && f.ap >= reserve ? reserve : 0
    ctx.late = late; ctx.held = held
    f.ap -= held
    let action = null
    try {
      const g = aiGenerators(fight, f, spells, ctx)
      for (const name of lastPhase ? ['attack', 'boostSelf'] : aiPlan(profile, g)) {
        if (!name || !g[name]) continue
        action = g[name]()
        if (action) break
      }
    } finally { f.ap += held; ghostsOff(ghosts) }
    if (!action && !lastPhase && late.length) { lastPhase = true; spells = late; step--; continue }
    if (!action) { stop = step === 0 ? 'aucune action' : 'plus rien'; break }
    if (action.type === 'cast') {
      const ok = await castSpell(fight, f, action.sp.id, action.cell)
      const blind = ghosts.find(([x]) => x.invis && ctx.guess[x.id] === action.cell && x.cell !== action.cell)
      if (!ok && blind) { blind[0].invis.miss.push(action.cell); continue } // sort qui exige une case occupée, lancé sur une case supposée vide
      if (!ok) { stop = 'lancer refusé ' + action.sp.id; break }
      // coup dans le vide sur une case supposée : elle est écartée (l'invisible touché, lui, est révélé)
      for (const [x] of ghosts) if (x.invis && ctx.guess[x.id] === action.cell && x.cell !== action.cell) x.invis.miss.push(action.cell)
      ctx.casts++
      await sleep(1000)
    } else {
      walkPath(fight, f, action.path)
      await sleep(330 * action.path.length + 300)
    }
  }
  audit(fight, { k: 'turn', f: f.id, profile, ap0: t0.ap, ap: f.ap, mp0: t0.mp, mp: f.mp, cell0: t0.cell, cell: f.cell, casts: ctx.casts, stop, alive: f.alive })
  if (fight.sandbox) return
  if (fight.phase === 'fighting' && fight.timeline[fight.turn] === f) endTurn(fight, f)
}

// =================================================================== RÉCOMPENSES
// Formule d'XP solo de Dofus 2 (reprise de Symbioz)
function soloXp(playerLevel, wisdom, monsters) {
  const xpBase = monsters.reduce((t, m) => t + (m.xp || 0), 0)
  const lvlMonsters = monsters.reduce((t, m) => t + m.level, 0)
  const maxLvl = Math.max(...monsters.map(m => m.level))
  let coeff = 1
  if (playerLevel - 5 > lvlMonsters) coeff = lvlMonsters / playerLevel
  else if (playerLevel + 10 < lvlMonsters) coeff = (playerLevel + 10) / lvlMonsters
  const v = Math.min(playerLevel, Math.trunc(2.5 * maxLvl))
  const xpNoWisdom = (v / playerLevel * 100) / 100 * Math.trunc(xpBase * coeff)
  return Math.trunc(xpNoWisdom * (100 + Math.max(0, wisdom)) / 100)
}

async function rollLoot(fight, prospecting) {
  const all = await G.getClass('Monsters')
  const items = {}
  let kamas = 0
  for (const f of fight.fighters.filter(x => x.team === TEAM_DEFENDER && !x.summoner)) {
    const data = all[f.monster.id] || {}
    for (const d of data.drops || []) {
      if (d.hasCriteria) continue // objets de quête, d'événement…
      const base = d[`percentDropForGrade${f.monster.grade}`] || 0
      const chance = d.hasProspectionBonus ? base * prospecting / 100 : base
      if (Math.random() * 100 < chance) items[d.objectId] = (items[d.objectId] || 0) + 1
    }
    kamas += Math.floor(f.monster.level * (2 + Math.random() * 3))
  }
  return { items, kamas }
}

// =================================================================== BUFFS (effets à durée)
// Le client applique lui-même les buffs reçus (stats, boucliers) et les fait expirer au début du tour
// du lanceur : le serveur fait exactement la même chose de son côté.
const STAT = {"101":["actionPoints",0],"110":["lifePoints",1],"111":["actionPoints",1],"112":["allDamagesBonus",1],"115":["criticalHit",1],"116":["range",0],"117":["range",1],"118":["strength",1],"119":["agility",1],"121":["allDamagesBonus",1],"123":["chance",1],"124":["wisdom",1],"125":["vitality",1],"126":["intelligence",1],"127":["movementPoints",0],"128":["movementPoints",1],"138":["damagesBonusPercent",1],"145":["allDamagesBonus",0],"152":["chance",0],"153":["vitality",0],"154":["agility",0],"155":["intelligence",0],"156":["wisdom",0],"157":["strength",0],"160":["dodgePALostProbability",1],"161":["dodgePMLostProbability",1],"162":["dodgePALostProbability",0],"163":["dodgePMLostProbability",0],"168":["actionPoints",0],"169":["movementPoints",0],"171":["criticalHit",0],"174":["initiative",1],"175":["initiative",0],"176":["prospecting",1],"177":["prospecting",0],"178":["healBonus",1],"186":["damagesBonusPercent",0],"210":["earthElementResistPercent",1],"211":["waterElementResistPercent",1],"212":["airElementResistPercent",1],"213":["fireElementResistPercent",1],"214":["neutralElementResistPercent",1],"215":["earthElementResistPercent",0],"216":["waterElementResistPercent",0],"217":["airElementResistPercent",0],"218":["fireElementResistPercent",0],"219":["neutralElementResistPercent",0],"240":["earthElementReduction",1],"241":["waterElementReduction",1],"242":["airElementReduction",1],"243":["fireElementReduction",1],"244":["neutralElementReduction",1],"245":["earthElementReduction",0],"246":["waterElementReduction",0],"247":["airElementReduction",0],"248":["fireElementReduction",0],"249":["neutralElementReduction",0],"752":["tackleEvade",1],"753":["tackleBlock",1],"754":["tackleEvade",0],"755":["tackleBlock",0],"1040":["shieldPoints",1],"1076":["globalResistPercentBonus",1],"1077":["globalResistPercentMalus",1]}
const STEAL = { 77: [169, 128], 320: [116, 117], 266: [152, 123], 267: [153, 125], 268: [154, 119], 269: [155, 126], 270: [156, 124], 271: [157, 118] } // vol -> [malus, bonus]
const STAT_FIELD = { strength: 'strength', intelligence: 'intelligence', chance: 'chance', agility: 'agility', wisdom: 'wisdom',
  allDamagesBonus: 'damages', damagesBonusPercent: 'power', healBonus: 'heal', criticalHit: 'crit', range: 'range', prospecting: 'prospecting' }
const RES_EL = { earth: 'earth', water: 'water', air: 'air', fire: 'fire', neutral: 'neutral' }
// rechargement à chaud : chaque version du module prend une plage d'identifiants neuve, pour ne pas heurter le combat en cours
const RELOADS = global.__laboReloads = (global.__laboReloads || 0) + 1
let nextBuffUid = RELOADS * 100000

const STAT_LABEL = { actionPoints: 'PA', movementPoints: 'PM', range: 'PO', strength: 'Force', intelligence: 'Intelligence', chance: 'Chance',
  agility: 'Agilité', wisdom: 'Sagesse', vitality: 'Vitalité', allDamagesBonus: 'Dommages', damagesBonusPercent: 'Puissance', criticalHit: 'Critique',
  healBonus: 'Soins', shieldPoints: 'bouclier', lifePoints: 'PV', tackleBlock: 'Tacle', tackleEvade: 'Fuite', initiative: 'Initiative',
  dodgePALostProbability: 'Esquive PA', dodgePMLostProbability: 'Esquive PM', earthElementResistPercent: '% Rés. Terre', fireElementResistPercent: '% Rés. Feu',
  waterElementResistPercent: '% Rés. Eau', airElementResistPercent: '% Rés. Air', neutralElementResistPercent: '% Rés. Neutre',
  globalResistPercentBonus: '% Rés. toutes', globalResistPercentMalus: '% Rés. toutes' }
const levelOf = f => f.isPlayer ? f.character.level : f.monster.level

// applique (sign = +1) ou retire (sign = -1) l'effet d'un buff sur les stats serveur du combattant
function applyStat(f, stat, delta, sign) {
  const d = delta * sign
  if (STAT_FIELD[stat]) f.carac[STAT_FIELD[stat]] = (f.carac[STAT_FIELD[stat]] || 0) + d
  else if (stat === 'actionPoints') { f.maxAp += d; f.ap = Math.max(0, f.ap + d) }
  else if (stat === 'movementPoints') { f.maxMp += d; f.mp = Math.max(0, f.mp + d) }
  else if (stat === 'vitality') { f.maxLife += d; f.life = Math.max(1, Math.min(f.maxLife, f.life + d)) }
  else if (stat === 'shieldPoints') f.shield = Math.max(0, (f.shield || 0) + d)
  else if (/ElementResistPercent$/.test(stat)) { const el = stat.replace('ElementResistPercent', ''); f.res[el] = (f.res[el] || 0) + d }
  else if (/ElementReduction$/.test(stat)) { const el = stat.replace('ElementReduction', ''); f.fixedRes[el] = (f.fixedRes[el] || 0) + d }
  else if (stat === 'globalResistPercentBonus' || stat === 'globalResistPercentMalus') {
    const k = stat === 'globalResistPercentBonus' ? 1 : -1
    for (const el in RES_EL) f.res[el] = (f.res[el] || 0) + d * k
  }
  else if (stat === 'dodgePALostProbability') f.dodgeAp = (f.dodgeAp || 0) + d
  else if (stat === 'dodgePMLostProbability') f.dodgeMp = (f.dodgeMp || 0) + d
  else if (['rangeResist', 'critDamage', 'tackleBlock', 'tackleEvade', 'spellPct', 'erosion', 'pushResist', 'pushDamage', 'meleePct', 'rangePct', 'weaponPct', 'meleeResist',
    'finalMalus', 'spellResist', 'apAttack', 'mpAttack', 'spellPower'].includes(stat)) f.carac[stat] = (f.carac[stat] || 0) + d
  // autres stats (initiative…) : affichées par le client, sans effet côté serveur pour l'instant
}

function addBuff(fight, caster, target, e, spellId) {
  const s = fight.session
  let id = e.effectId
  const trig = e.triggers || 'I'
  const turns = e.duration > 0 ? e.duration : e.duration < 0 ? 999 : 1 // -1 : tout le combat
  const base = { uid: nextBuffUid++, sourceId: caster.id, targetId: target.id, turns, spellId, effectId: id, e }
  // le message est gardé sur le buff : il resservira pour remettre le client à jour lors d'un rechargement d'état
  const boost = (actionId, effectId, delta) => s.send('GameActionFightDispellableEffectMessage', base.msg = { actionId, sourceId: caster.id,
    effect: G.T('FightTemporaryBoostEffect', { uid: base.uid, targetId: target.id, turnDuration: turns >= 999 ? -1 : turns, dispelable: 1, spellId,
      // combo d'une bombe (1027) : vrai identifiant de l'effet, que les données marquent invisible dans le chat (seul le total s'affiche,
      // à l'explosion : message 7, 1)
      effectId: id === 1027 && e._uid > 0 ? e._uid : effectId, parentBoostUid: 0, delta }) })
  const triggered = (p1, p2, p3) => s.send('GameActionFightDispellableEffectMessage', base.msg = { actionId: id, sourceId: caster.id,
    effect: G.T('FightTriggeredEffect', { uid: base.uid, targetId: target.id, turnDuration: turns >= 999 ? -1 : turns, dispelable: 1, spellId,
      effectId: id, parentBoostUid: 0, param1: p1, param2: p2, param3: p3, delay: 0 }) })
  target.buffs = target.buffs || []

  if (id === 150) { // invisibilité
    base.kind = 'invisible'; target.buffs.push(base)
    target.invis = { cell: target.cell, mp: 0, miss: [] } // les ennemis savent où il disparaît
    s.send('GameActionFightInvisibilityMessage', { actionId: 150, sourceId: caster.id, targetId: target.id, state: 1 })
    journal(fight, `  ${nameOf(target)} devient invisible (${turns} tour${turns > 1 ? 's' : ''})`)
    return
  }
  if (id === 765) { // interception : le lanceur subit les dommages à la place de la cible
    if (target === caster) return
    base.kind = 'intercept'; target.buffs.push(base)
    journal(fight, `  ${nameOf(caster)} protège ${nameOf(target)} (${turns} tour${turns > 1 ? 's' : ''})`)
    return triggered(0, 0, 0)
  }
  if (id === 788) { // châtiment : les dommages subis donnent un bonus (effet diceNum), jusqu'à diceSide, pendant value tours
    base.kind = 'punish'; base.statEffect = e.diceNum; base.cap = e.diceSide || 0; base.gainTurns = e.value || 1; base.gained = 0
    target.buffs.push(base)
    journal(fight, `  ${nameOf(target)} : châtiment actif`)
    return triggered(e.diceNum, e.diceSide, e.value)
  }
  if (id === 107) { base.kind = 'reflect'; base.value = Math.floor(roll(e) * (1 + levelOf(caster) / 50)); target.buffs.push(base); journal(fight, `  ${nameOf(target)} : renvoie ${base.value} dommages (${turns} tour${turns > 1 ? 's' : ''})`); return triggered(base.value, 0, base.value) }
  if (id === 105) { base.kind = 'armor'; base.only = null; base.value = roll(e); target.buffs.push(base); journal(fight, `  ${nameOf(target)} : dommages réduits de ${base.value}`); return triggered(base.value, 0, base.value) }
  if (id === 9) { base.kind = 'dodgeBack'; base.pct = e.diceNum || 0; base.cells = e.diceSide || 1; target.buffs.push(base); return triggered(base.pct, base.cells, 0) }
  if (id === 79) { base.kind = 'gamble'; base.pct = e.value || 50; base.mul = e.diceNum || 2; base.heal = e.diceSide || 1; target.buffs.push(base); return triggered(e.diceNum, e.diceSide, e.value) }
  if (id === 1044) { base.kind = 'immune'; base.spell = e.diceNum; target.buffs.push(base); const sp = DATA && DATA.spells[e.diceNum]; journal(fight, `  ${nameOf(target)} : immunisé contre ${sp ? sp.nameId : 'sort ' + e.diceNum}`); return triggered(e.diceNum, 0, 0) }
  if (id === 1061) { base.kind = 'share'; base.group = `${spellId}:${caster.id}`; target.buffs.push(base); journal(fight, `  ${nameOf(target)} : dommages partagés`); return triggered(0, 0, 0) }
  if (id === 781) { base.kind = 'minimize'; target.buffs.push(base); journal(fight, `  ${nameOf(target)} : effets minimisés`); return triggered(0, 0, 0) }
  if (id === 140) { base.kind = 'skipTurn'; target.buffs.push(base); journal(fight, `  ${nameOf(target)} passera son prochain tour`); return triggered(0, 0, 0) }
  if (id === 1134 || id === 1136 || id === 1140) { // chaque x PA / PM utilisés font perdre y PV
    base.kind = 'pain'; base.on = id === 1134 ? 'ap' : 'mp'; base.per = e.diceNum || 1; base.dmg = e.diceSide || 0; base.el = id === 1134 ? 100 : id === 1140 ? 97 : 98
    target.buffs.push(base); journal(fight, `  ${nameOf(target)} : ${base.per} ${base.on === 'ap' ? 'PA' : 'PM'} utilisés font perdre ${base.dmg} PV`)
    return triggered(base.per, base.dmg, 0)
  }
  if (id === 1163) { // dommages subis x% (Bouclier Féca, Bond…) : actif tant que l'effet dure
    base.kind = 'mult'; base.value = e.diceNum || 100
    target.buffs.push(base)
    journal(fight, `  ${nameOf(target)} : dommages subis ×${base.value} %`)
    return triggered(base.value, 0, 0)
  }
  if (trig === 'I') {
    // vols de caractéristique : malus sur la cible + bonus sur le lanceur
    if (STEAL[id]) {
      const [debuff, buff] = STEAL[id]
      addBuff(fight, caster, target, { ...e, effectId: debuff }, spellId)
      if (target !== caster) addBuff(fight, caster, caster, { ...e, effectId: buff, targetMask: 'C' }, spellId)
      return
    }
    // bouclier en % du niveau du lanceur -> bouclier classique (1040)
    if (id === 2849) { id = 1040; base.effectId = 1040; base.value = Math.floor(levelOf(caster) * roll(e) / 100) }
    if (id === 2851) { id = 1040; base.effectId = 1040; base.value = Math.floor((fight._lastHit || 0) * roll(e) / 100) } // bouclier : x % des derniers dégâts infligés (Picada, Coagulation)
    // bouclier en % des PV du lanceur (client : ACTION_CHARACTER_BOOST_SHIELD_BASED_ON_CASTER_LIFE)
    if (id === 1039) { id = 1040; base.effectId = 1040; base.value = Math.floor((caster.maxLife || target.maxLife) * roll(e) / 100) }
    if (id === 2850) { // splash de bouclier : x % des dommages occasionnés (voir loseLife)
      base.kind = 'splashShield'; base.value = roll(e); target.buffs.push(base)
      journal(fight, `  ${nameOf(target)} : ${base.value} % des dommages infligés en bouclier`)
      return triggered(base.value, 0, 0)
    }
    // % de Vitalité : de la caractéristique Vitalité d'un personnage (PV max moins ses PV de base 50 + 5 par niveau), comme
    // le jeu (vidéo du Comte : Dernier Souffle −40 % = −1094 PV à ~3800 PV, pas −1500) ; un monstre : de ses PV max
    if (id === 1078 || id === 1033) { base.value = Math.floor(vitalityOf(target) * roll(e) / 100); id = id === 1078 ? 125 : 153; base.effectId = id }
    if (id === 2812) { // % dommages aux sorts
      base.kind = 'stat'; base.stat = 'spellPct'; base.delta = roll(e)
      target.buffs.push(base); applyStat(target, 'spellPct', base.delta, 1)
      journal(fight, `  ${nameOf(target)} : +${base.delta} % dommages aux sorts (${turns} tour${turns > 1 ? 's' : ''})`)
      return boost(id, id, base.delta)
    }
    if (EXTRA_STAT[id]) { // stats propres au labo (érosion, poussée, % mêlée/distance/armes, retrait PA/PM…)
      const [stat, sign, label] = EXTRA_STAT[id]
      base.kind = 'stat'; base.stat = stat; base.delta = sign * (roll(e) || e.value || 0)
      target.buffs.push(base); applyStat(target, stat, base.delta, 1)
      journal(fight, `  ${nameOf(target)} : ${base.delta > 0 ? '+' : '−'}${Math.abs(base.delta)} ${label} (${turns >= 999 ? 'permanent' : turns + ' tour' + (turns > 1 ? 's' : '')})`)
      return boost(id, id, Math.abs(base.delta))
    }
    if (id === 1079) { id = 168; base.effectId = 168 } // −PA à durée
    if (id === 1048) { base.value = Math.floor(target.maxLife * roll(e) / 100); id = 153; base.effectId = 153 } // −% PV à durée
    if (id === 1159) { base.kind = 'healMult'; base.value = e.diceNum || 100; target.buffs.push(base); journal(fight, `  ${nameOf(target)} : soins reçus ×${base.value} %`); return triggered(base.value, 0, 0) }
    if (id === 281 || id === 2985 || id === 289) { // modifie un sort : +PO, +coût en PA, sans ligne de vue
      base.kind = 'spellMod'; base.spell = e.diceNum; base.mod = id === 281 ? 'range' : id === 2985 ? 'ap' : 'nolos'; base.value = e.value || 1
      target.buffs.push(base)
      const nm = DATA && DATA.spells[e.diceNum] ? DATA.spells[e.diceNum].nameId : 'un sort'
      journal(fight, `  ${nameOf(target)} : ${nm} ${id === 281 ? '+' + base.value + ' PO' : id === 2985 ? '+' + base.value + ' PA de coût' : 'sans ligne de vue'}`)
      return triggered(e.diceNum, 0, base.value)
    }
    if (id === 782) { base.kind = 'maximize'; target.buffs.push(base); journal(fight, `  ${nameOf(target)} : effets maximisés`); return triggered(0, 0, 0) }
    if (id === 293 || id === 283) { // augmente les dégâts de base d'un sort (283 : Spore Tafaux)
      base.kind = 'spellBoost'; base.spell = e.diceNum; base.value = e.value || roll(e)
      target.buffs.push(base)
      const nm = DATA && DATA.spells[e.diceNum] ? DATA.spells[e.diceNum].nameId : 'un sort'
      journal(fight, `  ${nameOf(target)} : +${base.value} dégâts de base à ${nm}`)
      return triggered(e.diceNum, 0, base.value)
    }
    if (id === 1080) { id = 169; base.effectId = 169 } // -PM esquivable -> -PM
    const st = STAT[id] || ({ 179: ['healBonus', 0] })[id]
    if (!st) return note(id, 'à durée pas encore géré')
    const [stat, isBoost] = st
    const v = base.value ?? roll(e)
    if (!v) return
    // retrait de PA/PM à durée : limité à ce qu'il reste
    base.stat = stat; base.delta = isBoost ? v : -v; base.kind = 'stat'
    if (e._noStack) for (const old of target.buffs.filter(x => x.kind === 'stat' && x.spellId === spellId && x.effectId === id && x.sourceId === caster.id)) {
      removeBuff(target, old, fight)
      s.send('GameActionFightDispelBoostMessage', { actionId: 951, sourceId: caster.id, targetId: target.id, boostUID: old.uid })
    }
    if (!isBoost && ['actionPoints', 'movementPoints', 'range'].includes(stat)) chRemoval(fight, caster, target, stat === 'actionPoints' ? 'ap' : stat === 'movementPoints' ? 'mp' : 'range')
    target.buffs.push(base)
    applyStat(target, stat, base.delta, 1)
    journal(fight, `  ${nameOf(target)} : ${base.delta > 0 ? '+' : '−'}${Math.abs(base.delta)} ${STAT_LABEL[stat] || stat} (${turns >= 999 ? 'permanent' : turns + ' tour' + (turns > 1 ? 's' : '')})`)
    boost(id, id, v)
    return
  }
  // effets déclenchés
  if (ELEMENT[id] && /TB|TE/.test(trig)) { // poison : à chaque début (ou fin) de tour de la cible
    base.kind = 'poison'; base.at = /TB/.test(trig) ? 'start' : 'end'
    target.buffs.push(base)
    return triggered(e.diceNum || 0, e.diceSide || 0, e.value || 0)
  }
  if (id === 265) { // armure : dommages réduits (Féca) — DM : mêlée, DR : distance
    base.kind = 'armor'; base.only = trig === 'DM' ? 'melee' : trig === 'DR' ? 'range' : null; base.value = Math.floor(roll(e) * (100 + 5 * levelOf(caster)) / 100)
    target.buffs.push(base)
    return triggered(base.value, 0, base.value) // le client affiche param1
  }
  // autre effet déclenché (début/fin de tour, dommages subis) : rejoué tel quel au déclenchement
  if (id === 1159 && trig === 'H') { base.kind = 'healMult'; base.value = e.diceNum || 100; target.buffs.push(base); return triggered(base.value, 0, 0) }
  if (trig !== 'I') {
    if (id === 793 && trig === 'X' && target.buffs.some(b => b.kind === 'trigger' && b.trig === 'X' && b.e.diceNum === e.diceNum)) return
    // déclencheur permanent identique reposé par le même sort (Offrande à chaque tour d'Ul'Khan) : pas de doublon
    if (turns >= 999 && target.buffs.some(b => b.kind === 'trigger' && b.trig === trig && b.turns > 500 && b.spellId === spellId && b.sourceId === caster.id &&
      b.e.effectId === id && b.e.diceNum === e.diceNum && b.e.diceSide === e.diceSide && b.e.value === e.value)) return
    base.kind = 'trigger'; base.trig = trig
    target.buffs.push(base)
    return triggered(e.diceNum || 0, e.diceSide || 0, e.value || 0)
  }
  note(id, 'à durée pas encore géré')
}

// effets de stats propres au labo : effectId -> [stat, signe, libellé]
const EXTRA_STAT = { 2802: ['meleeResist', -1, '% dommages de mêlée subis'], 2807: ['rangeResist', 1, '% résistance à distance'],
  418: ['critDamage', 1, 'dommages critiques'], 1027: ['spellPct', 1, '% dommages combo'], 776: ['erosion', 1, '% érosion'], 417: ['pushResist', -1, 'résistance aux collisions'], 416: ['pushResist', 1, 'résistance aux collisions'], 414: ['pushDamage', 1, 'dommages de collision'], 415: ['pushDamage', -1, 'dommages de collision'],
  2800: ['meleePct', 1, '% dommages en mêlée'], 2804: ['rangePct', 1, '% dommages à distance'], 2808: ['weaponPct', 1, '% dommages d\'armes'],
  2803: ['meleeResist', 1, '% résistance mêlée'], 1172: ['finalMalus', 1, '% dommages finaux réduits'], 1171: ['finalMalus', -1, '% dommages finaux'],
  2813: ['spellPct', -1, '% dommages aux sorts'], 2814: ['spellResist', -1, '% résistance aux sorts'], 2815: ['spellResist', 1, '% résistance aux sorts'],
  1054: ['spellPower', 1, 'puissance (sorts)'], 410: ['apAttack', 1, 'retrait PA'], 411: ['apAttack', -1, 'retrait PA'], 412: ['mpAttack', 1, 'retrait PM'], 413: ['mpAttack', -1, 'retrait PM'] }

// ------------------------------------------------------------------ états
// 6 Enraciné, 7 Pesanteur, 97 Indéplaçable, 157 Inébranlable : ne peuvent être ni poussés ni attirés
// client : isMovableEntity et isTeleportableEntity. L'état 7 (Pesanteur) empêche la téléportation, pas la poussée
const UNMOVABLE = [6, 97, 157]
const UNTELEPORTABLE = [6, 7, 97]
const hasState = (f, st) => !!(f.buffs || []).some(b => b.kind === 'state' && b.state === Number(st))
function addState(fight, caster, target, e, spellId) {
  const st = Number(e.value) || Number(e.diceSide) || Number(e.diceNum)
  if (!st) return
  target.buffs = target.buffs || []
  const turns = e.duration > 0 ? e.duration : e.duration < 0 ? 999 : 1
  // état permanent reposé par le même sort (déclencheur « début de tour » de Démonstration de force) : déjà là, rien à faire
  if (turns >= 999 && target.buffs.some(x => x.kind === 'state' && x.state === st && x.turns > 500 && x.sourceId === caster.id)) return
  const b = { uid: nextBuffUid++, sourceId: caster.id, targetId: target.id, turns, spellId, effectId: 950, kind: 'state', state: st, e }
  b.msg = { actionId: 950, sourceId: caster.id,
    effect: G.T('FightTemporaryBoostStateEffect', { uid: b.uid, targetId: target.id, turnDuration: turns >= 999 ? -1 : turns, dispelable: 1, spellId,
      effectId: 950, parentBoostUid: 0, delta: 1, stateId: st }) }
  target.buffs.push(b)
  // état lié à un sort (diceNum) : le sort s'applique tant que l'état dure (combos de bombes, poisons…)
  const linked = Number(e.diceNum) && Number(e.diceNum) !== st && DATA && DATA.spells[e.diceNum] ? Number(e.diceNum) : 0
  if (linked) {
    const inv = hasState(target, 56)
    b.linkedSpell = linked; castSub(fight, target, target.cell, linked, e.diceSide || 1)
    if (inv && !hasState(target, 56) && target.vulnUntil) b.grantsVuln = true // Résonance (Katamashii) : vulnérable tant que l'état dure
  }
  fireTriggers(fight, target, new RegExp(`EO${st}(?!\\d)`)) // déclencheurs « quand l'état est obtenu »
  const name = DATA && DATA.states[st] ? String(DATA.states[st].nameId).replace(/<[^>]+>/g, '') : `état ${st}`
  journal(fight, `  ${nameOf(target)} : état ${name} (${turns >= 999 ? 'permanent' : turns + ' tour' + (turns > 1 ? 's' : '')})`)
  fight.session.send('GameActionFightDispellableEffectMessage', b.msg)
}
// un état qui avait levé l'invulnérabilité (Résonance du Sanctuaire) la rend en partant : vu en jeu réel (« Écho … sort de l'état
// Résonance, entre dans l'état Invulnérable »)
function endStateVuln(fight, f, b) {
  if (!b.grantsVuln || !f.vulnUntil || !f.alive) return
  f.vulnUntil = null
  setInvulnerable(fight, f); journal(fight, `  ★ ${nameOf(f)} redevient invulnérable`)
}
function removeState(fight, caster, target, st) {
  for (const b of (target.buffs || []).filter(b => b.kind === 'state' && b.state === Number(st))) {
    target.buffs = target.buffs.filter(x => x !== b)
    if (b.linkedSpell) for (const x of (target.buffs || []).filter(x => x.spellId === b.linkedSpell)) removeBuff(target, x, fight)
    endStateVuln(fight, target, b)
    fireTriggers(fight, target, new RegExp(`Eo${st}(?!\\d)`)) // « quand l'état est perdu »
    fight.session.send('GameActionFightDispelBoostMessage', { actionId: 951, sourceId: caster.id, targetId: target.id, boostUID: b.uid }) // par uid (DispellEffect cherche l'identifiant d'effet, pas le buff)
  }
}

// ------------------------------------------------------------------ sorts lancés par des effets (792, 1160…) et déclencheurs
const CAST_EFFECTS = new Set([792, 793, 1017, 1018, 1019, 1160, 2160, 2792, 2794])
function castSub(fight, caster, cell, spellId, grade) {
  if ((fight._depth || 0) > 14 || !DATA) return
  const sp = DATA.spells[spellId]
  const lvl = sp && DATA.levels[sp.spellLevels[Math.max(0, Math.min(sp.spellLevels.length, grade) - 1)]]
  if (!lvl) return note(spellId, 'sort lancé par un effet introuvable')
  fight._depth = (fight._depth || 0) + 1
  try {
    const uids = effectUids(lvl.id, false)
    const pre = lvl.effects.map(e => lateTargets(e) ? null : targetsFor(fight, caster, zoneCells(fight, caster, cell, e.rawZone), e.targetMask))
    const skip = new Set([...randomSkip(lvl.effects), ...auraLayoutSkip(lvl.effects)])
    clearMovedIllusions(fight, caster, cell, lvl.effects, pre, skip)
    lvl.effects.forEach((e, i) => skip.has(i) || applyEffect(fight, caster, cell, { ...e, _uid: uids[i], _grade: grade, ...(pre[i] ? { _targets: pre[i] } : {}) }, false, spellId))
  } finally { fight._depth-- }
}
// déclencheurs d'effets, mêmes codes que le client (verifyEffectTrigger) ; ev décrit ce qui vient d'arriver à la cible.
// Une chaîne se lit « a&b|c » : (a et b) ou c. DT n'est pas un déclencheur : l'effet est direct (voir applyEffect).
const ELEMENT_CODES = { neutral: 0, earth: 1, fire: 2, water: 3, air: 4 }
function trigToken(tok, ev) {
  const k = tok.slice(0, 3), dmg = ev.kind === 'damage', heal = ev.kind === 'heal'
  switch (k) {
    case 'D': return dmg
    case 'DA': return dmg && ev.el === 'air'
    case 'DE': return dmg && ev.el === 'earth'
    case 'DF': return dmg && ev.el === 'fire'
    case 'DW': return dmg && ev.el === 'water'
    case 'DN': return dmg && ev.el === 'neutral'
    case 'DBA': case 'DBE': {
      const n = parseInt(tok.slice(3, 4), 10)
      return dmg && (k === 'DBA') === !!ev.ally && (!n || ELEMENT_CODES[ev.el] === n)
    }
    case 'DC': return dmg && !!ev.weapon
    case 'DS': return dmg && !ev.weapon
    case 'DG': return dmg && !!ev.glyph
    case 'DP': return dmg && !!ev.trap
    case 'DI': return dmg && !!ev.summon
    case 'DM': return dmg && !!ev.melee && !ev.push // dommages de poussée : ni mêlée ni distance (échange de Nileza)
    case 'DR': return dmg && !ev.melee && !ev.push
    case 'DTB': return dmg && ev.phase === 'start'
    case 'DTE': return dmg && ev.phase === 'end'
    case 'H': return heal
    case 'HA': return heal && !!ev.ally
    case 'HE': return heal && !ev.ally
    // suffixe C : c'est le porteur qui fait l'action (sorts « Test trigger : le lanceur effectue… ») ; HCP traité comme HC
    case 'HC': case 'HCP': return ev.kind === 'healDone'
    case 'HAC': return ev.kind === 'healDone' && !!ev.ally
    case 'HEC': return ev.kind === 'healDone' && !ev.ally
    case 'MC': return ev.kind === 'moveDone'
    case 'MPC': return ev.kind === 'moveDone' && ev.how === 'push'
    case 'MLC': return ev.kind === 'moveDone' && ev.how === 'pull'
    case 'MDC': return ev.kind === 'pushDamageDone'
    case 'MD': case 'MDM': return ev.kind === 'pushDamage'
    case 'MDP': return ev.kind === 'pushed'
    case 'M': return ev.kind === 'moved' || ev.kind === 'teleport' // déplacé, téléportation comprise (Croisement fait monter le combo ; Spectrâme)
    case 'ML': return ev.kind === 'moved'
    case 'VE': return dmg || heal // sa vie a changé
    case 'mA': return ev.kind === 'mpTry' // tentative de retrait de PM, même esquivée
    case 'ME': return ev.kind === 'moved' && !!ev.enemy
    case 'R': return ev.kind === 'range' // retrait de portée
    case 'K': return ev.kind === 'kill'
    case 'KE': return ev.kind === 'kill' && !ev.ally
    case 'KA': return ev.kind === 'kill' && !!ev.ally
    case 'AD': return dmg
    case 'DD': return dmg && !ev.phase && !ev.glyph && !ev.trap
    case 'MP': return ev.kind === 'moved' && !!ev.direct // pas de poussée en chaîne : seulement au premier niveau
    case 'm': case 'mS': return ev.kind === 'mp'
    case 'A': return ev.kind === 'ap'
    case 'X': return ev.kind === 'death'
    case 'TP': return ev.kind === 'teleport'
    case 'CC': return ev.kind === 'crit'
    case 'Y': return ev.kind === 'telefrag'
    default: return false
  }
}
const trigMatches = (trig, ev) => String(trig).split('|').some(alt => alt.split('&').every(tok => trigToken(tok, ev)))
// contexte du coup en cours : arme, glyphe, piège, début ou fin de tour
function damageEvent(fight, source, target, effectId) {
  const c = fight._ctx || {}
  // mur de bombes, glyphe, piège : corps à corps ou distance d'après la case de l'auteur (Nileza attirée dans un mur,
  // le Roublard à son contact : pas d'échange, qui ne part qu'à distance ; confirmé par l'utilisateur le 20 décembre 2026)
  return { kind: 'damage', el: (ELEMENT[effectId] || [])[0], ally: source.team === target.team, melee: G.dist(source.cell, target.cell) <= 1,
    weapon: !!fight._weaponHit, glyph: !!c.glyph, trap: !!c.trap, phase: c.phase, summon: !!source.summoner, push: effectId === 80 }
}
function withCtx(fight, ctx, fn) {
  const before = fight._ctx
  fight._ctx = ctx
  try { fn() } finally { fight._ctx = before }
}
function fireTriggers(fight, f, re, source) {
  if (!f.alive || (fight._depth || 0) > 4) return
  const hit = b => re instanceof RegExp ? re.test(b.trig) : trigMatches(b.trig, re)
  const list = [...(f.buffs || [])].filter(b => b.kind === 'trigger' && hit(b))
  if (!list.length) return
  // le client ne joue les marques et les animations qu'à l'intérieur d'une séquence
  if (!fight.session._seqDepth) return sequence(fight.session, f.id, 1, 0, () => runTriggers(fight, f, list, source))
  runTriggers(fight, f, list, source)
}
function runTriggers(fight, f, list, source) {
  for (const b of list) {
    const src = byId(fight, b.sourceId) || f
    fight._depth = (fight._depth || 0) + 1
    const trigBy = fight._trigBy
    if (source) fight._trigBy = source.id // masque O : celui qui a provoqué le déclenchement
    try {
      fight.session.send('GameActionFightTriggerEffectMessage', { actionId: b.effectId, sourceId: src.id, targetId: f.id, effectId: b.effectId })
      // sort lancé par un déclencheur (Glace de pic de Missiz Frizz…) : nommé dans le journal, sinon on ne voyait que ses effets
      const subName = [792, 793, 1017].includes(b.e.effectId) && DATA && DATA.spells[b.e.diceNum] && DATA.spells[b.e.diceNum].nameId
      if (subName) journal(fight, `  ${nameOf(f)} : ${subName} se déclenche`)
      // effet posé sur toute la carte : à chaque déclenchement, il ne vise que celui à qui c'est arrivé
      if (b.e.effectId === 1017 && source) { castSub(fight, f, source.cell, b.e.diceNum, b.e.diceSide || 1); continue }
      const wide = /^(A|a|C63)/.test(b.e.rawZone || '')
      if (b.e._retarget) { const e2 = { ...b.e, triggers: 'I' }; delete e2._retarget; applyEffect(fight, src, f.cell, e2, false, b.spellId); continue }
      // caractéristique déclenchée à durée −1 (durée du déclencheur, pas de l'effet) : 1 tour, non cumulable (passif de Missiz Frizz :
      // « +100 dommages pendant 1 tour s'ils sont touchés (non cumulable) », Papycha ; avant, permanent et cumulé à chaque coup)
      const once = b.e.duration === -1 && STAT[b.e.effectId] ? { duration: 1, _noStack: true } : {}
      applyEffect(fight, src, f.cell, { ...b.e, triggers: 'I', ...once, ...(wide ? { _targets: [f] } : {}) }, false, b.spellId)
    } finally { fight._depth--; fight._trigBy = trigBy }
    if (!f.alive) break
  }
}

function removeBuff(f, b, fight) {
  f.buffs = f.buffs.filter(x => x !== b)
  if (b.kind === 'stat') applyStat(f, b.stat, b.delta, -1)
  if (b.kind === 'state' && b.linkedSpell) for (const x of (f.buffs || []).filter(x => x.spellId === b.linkedSpell)) removeBuff(f, x, fight)
  if (b.kind === 'state') endStateVuln(fight, f, b)
  if (b.kind === 'invisible' && fight && !f.buffs.some(x => x.kind === 'invisible')) {
    fight.session.send('GameActionFightInvisibilityMessage', { actionId: 150, sourceId: f.id, targetId: f.id, state: 3 })
    journal(fight, `  ${nameOf(f)} redevient visible`)
    delete f.invis
  }
}

// au début du tour de `who` : les buffs qu'il a lancés perdent un tour (ou ceux de lanceurs morts, sur lui)
function tickBuffs(fight, who) {
  for (const f of fight.fighters) for (const b of [...(f.buffs || [])]) {
    if (b.kind === 'skipTurn') continue // retiré quand le tour est sauté (sinon décompté avant)
    const src = byId(fight, b.sourceId)
    if (b.tickTarget ? f === who : (b.sourceId === who.id || ((!src || !src.alive) && f === who))) {
      b.turns--
      if (b.turns <= 0) removeBuff(f, b, fight)
    }
  }
}

// effets à retardement : décomptés au début des tours de leur lanceur
function delayedEffects(fight, who) {
  for (const f of fight.fighters) for (const b of [...(f.buffs || [])].filter(b => b.kind === 'delayed' && b.sourceId === who.id)) {
    if (--b.left > 0) continue
    f.buffs = f.buffs.filter(x => x !== b)
    if (f.alive) sequence(fight.session, who.id, 1, 0, () => applyEffect(fight, who, f.cell, { ...b.e, _targets: [f] }, b.crit, b.spellId))
  }
}
const triggerTurnStart = (fight, f) => { delayedEffects(fight, f); triggerPoisons(fight, f, 'start'); fireTriggers(fight, f, /TB/) }
function triggerPoisons(fight, f, at) {
  for (const b of [...(f.buffs || [])].filter(b => b.kind === 'poison' && b.at === at)) {
    if (!f.alive) break
    const src = byId(fight, b.sourceId) || f
    journal(fight, `  ${nameOf(f)} subit un poison de ${nameOf(src)}`)
    sequence(fight.session, src.id, 1, 0, () => {
      fight.session.send('GameActionFightTriggerEffectMessage', { actionId: b.effectId, sourceId: src.id, targetId: f.id, effectId: b.effectId })
      withCtx(fight, { phase: at }, () => loseLife(fight, src, f, computeDamage(src, f, b.e, false), b.effectId))
    })
  }
}

function armorReduce(fight, source, target, amount) {
  const melee = G.dist(source.cell, target.cell) <= 1
  for (const b of (target.buffs || []).filter(b => b.kind === 'armor' && (!b.only || (b.only === 'melee') === melee))) {
    if (amount <= 0) break
    const r = Math.min(amount, b.value)
    amount -= r
    fight.session.send('GameActionFightReduceDamagesMessage', { actionId: 105, sourceId: b.sourceId, targetId: target.id, amount: r })
  }
  return amount
}

// =================================================================== DONNÉES COMMUNES
// les données survivent au rechargement à chaud : un mur ou un glyphe peut se déclencher sans passer par loadData
let DATA = global.__laboData || null
async function loadData() {
  if (DATA) { if (!DATA.playable) DATA.playable = playableSummons(DATA); return DATA }
  const [monsters, spells, levels, spellEffects, states, bombs] = await Promise.all(['Monsters', 'Spells', 'SpellLevels', 'SpellEffects', 'SpellStates', 'SpellBombs']
    .map(c => G.getClass(c).catch(e => { G.log(`données ${c} indisponibles : ${e.message}`); return {} })))
  // SpellEffects : identifiants des effets par niveau de sort (dans l'ordre), utilisés par le client pour dessiner les glyphes
  const byLevel = {}
  for (const se of Object.values(spellEffects || {})) {
    const k = `${se.spellLevelId}:${se.criticalHit ? 1 : 0}`
    ;(byLevel[k] = byLevel[k] || []).push(se.id)
  }
  for (const k in byLevel) byLevel[k].sort((a, b) => a - b)
  DATA = global.__laboData = { monsters, spells, levels, byLevel, spellEffects: spellEffects || {}, states: states || {}, bombs: bombs || {} }
  DATA.playable = playableSummons(DATA)
  return DATA
}
// Monstres qu'un sort décrit comme « contrôlable » ou « maîtrisable » (Roublabot, Chaton, Arbre de vie, Épée Volante, Masque Grimaçant…) :
// aucune donnée ne le dit, seule la description du sort d'invocation. On suit les sous-sorts sur 2 niveaux.
function playableSummons(D) {
  const out = new Set()
  const walk = (id, depth) => {
    const sp = D.spells[id]
    for (const lid of (sp && sp.spellLevels) || []) for (const e of (D.levels[lid] || {}).effects || []) {
      if ([181, 1011, 180].includes(e.effectId) && D.monsters[e.diceNum] && D.monsters[e.diceNum].canPlay) out.add(e.diceNum)
      else if (depth < 2 && [1160, 792, 793, 1017, 1018, 1019, 2160, 2794].includes(e.effectId)) walk(e.diceNum, depth + 1)
    }
  }
  for (const sp of Object.values(D.spells)) if (/contr[ôo]lable|ma[îi]trisable/i.test(String(sp.descriptionId || ''))) walk(sp.id, 0)
  return out
}
const effectUids = (levelId, crit) => (DATA && DATA.byLevel[`${levelId}:${crit ? 1 : 0}`]) || []

// =================================================================== INVOCATIONS
const SUMMON_EFFECTS = new Set([181, 1011, 1008, 180])
const MAX_SUMMONS_MONSTER = 4

// zone « ;356 » : une case précise de la carte ; si elle est prise ou impraticable sur la carte choisie, la plus proche
function nearestFree(fight, cell) {
  if (cell >= 0 && cell < 560 && !occupied(fight, cell) && fightWalkable(fight.map, cell)) return cell
  let best = -1, bestD = Infinity
  for (let c = 0; c < 560; c++) {
    if (occupied(fight, c) || !fightWalkable(fight.map, c)) continue
    const d = G.dist(c, cell)
    if (d < bestD) { best = c; bestD = d }
  }
  return best
}

// créature sans tour de jeu (canPlay faux dans les données : bombes, Cawotte, Balise Tactique, Arbre, Bellœuf…)
// prend une place d'invocation (useSummonSlot des données) : pas la Cawotte, les tourelles du Steamer ni les bombes ; l'Arbre et la
// Balise Tactique, eux, en prennent une
const isStatic = f => { const m = !f.isPlayer && !f.controllable && f.monster && DATA && DATA.monsters && DATA.monsters[f.monster.id]; return !!m && m.canPlay === false }
const usesSlot = f => { const m = f.monster && DATA && DATA.monsters && DATA.monsters[f.monster.id]; return !!f.summoner && !(f.monster && DATA && DATA.bombs && DATA.bombs[f.monster.id]) && !(m && m.useSummonSlot === false) }
function summon(fight, caster, cell, e) {
  if (!DATA || occupied(fight, cell) || !fightWalkable(fight.map, cell)) return
  const data = DATA.monsters[e.diceNum]
  if (!data) return note(e.effectId, `invocation ${e.diceNum} inconnue`)
  const mine = fight.fighters.filter(f => f.alive && f.summoner === caster.id && (caster.isPlayer ? usesSlot(f) : !(f.monster && DATA.bombs && DATA.bombs[f.monster.id]))).length
  const isBomb = !!(DATA.bombs && DATA.bombs[e.diceNum])
  const mineBombs = fight.fighters.filter(f => f.alive && f.summoner === caster.id && f.monster && DATA.bombs && DATA.bombs[f.monster.id]).length
  const maxBombs = 3 + ((caster.carac && caster.carac.bombLimit) || 0)
  if (isBomb && mineBombs >= maxBombs) return caster.isPlayer && G.info(fight.session, `Tu ne peux pas poser plus de ${maxBombs} bombes.`)
  // boss : pas de limite (Ul'Khan : 3 Shushus puis 3 Shushbouls de Shulshok, vidéos réelles)
  const limit = isBomb || (caster.isPlayer && data.useSummonSlot === false) ? 99 : caster.isPlayer ? 1 + Math.max(0, (caster.carac.summons || 0)) : bossKind(caster) ? 99 : MAX_SUMMONS_MONSTER
  if (mine >= limit) return caster.isPlayer && G.info(fight.session, "Tu ne peux pas invoquer plus de créatures.")
  const g = data.grades[Math.max(0, Math.min(data.grades.length, e.diceSide || 1) - 1)] || {}
  const lvl = levelOf(caster)
  const boost = 1 + lvl / 100 // les invocations profitent du niveau de l'invocateur
  fight.summonCount = (fight.summonCount || 0) + 1
  // bombes du Roublard : % des PV max du lanceur en début de combat (startLifeOf), au-delà d'un seuil (≈ ses PV de base, donc % de sa vitalité) + PV du grade.
  // Calé sur deux relevés en jeu (Touch, 6 décembre 2026) : Roublard à 3609 PV -> Feu niv. 6 : 718, Air niv. 1 : 701, Eau niv. 6 : 923 ;
  // à 2718 PV -> 478, 461, 611 ; à 1153 PV -> 55, 38, 64 (formule vérifiée sur les trois). La Bombe à Eau, « résistante », a plus de PV (particularité confirmée par l'utilisateur).
  const water = isBomb && /eau/i.test(data.nameId)
  const life = isBomb ? Math.max(1, Math.max(0, Math.round((water ? 0.35 : 0.27) * (startLifeOf(caster) - (water ? 1023 : 1015)))) + (g.lifePoints || 0))
    : Math.max(1, Math.floor((g.lifePoints || 10) * boost))
  const f = { id: -(fight.id * 100 + 50 + fight.summonCount), team: caster.team, isPlayer: false, summoner: caster.id,
    look: G.parseLook(data.look), cell, dir: caster.dir, alive: true,
    life, maxLife: life, ap: g.actionPoints || 0, maxAp: g.actionPoints || 0, mp: g.movementPoints || 0, maxMp: g.movementPoints || 0,
    initiative: 0, dodgeAp: g.paDodge, dodgeMp: g.pmDodge,
    res: { neutral: g.neutralResistance || 0, earth: g.earthResistance || 0, water: g.waterResistance || 0, air: g.airResistance || 0, fire: g.fireResistance || 0 },
    fixedRes: { neutral: 0, earth: 0, water: 0, air: 0, fire: 0 },
    carac: { ...monsterStats(g, data, boost), wisdom: Math.floor((g.wisdom || 0) * boost), heal: 0, crit: 0, range: 0 },
    monster: { id: data.id, grade: g.grade || 1, level: g.level || 1, xp: 0, name: data.nameId,
      staticInfos: { _type: 'MonsterStaticInfos', mainCreatureLightInfos: { _type: 'MonsterInGroupLightInformations', creatureGenericId: data.id, grade: g.grade || 1 } },
      spells: data.spells || [] } }
  if (isBomb) {
    f.posed = {}
    for (const k of BOMB_STATS) f.carac[k] = f.posed[k] = caster.carac[k] || 0
    f.carac.elemDamages = { ...(caster.carac.elemDamages || {}) }
  }
  fight.fighters.push(f)
  // joue juste après son invocateur
  const at = fight.timeline.indexOf(caster)
  fight.timeline.splice(at + 1, 0, f)
  if (fight.turn > at) fight.turn++
  const s = fight.session
  s.send('GameActionFightSummonMessage', { actionId: e.effectId, sourceId: caster.id, summon: fighterInfos(f) })
  s.send('GameFightTurnListMessage', turnList(fight))
  // invocation jouable : le joueur la contrôle à son tour
  if ((caster.isPlayer || caster.controllable) && DATA.playable && DATA.playable.has(data.id)) makeControllable(fight, caster, f)
}

// =================================================================== GLYPHES ET PIÈGES
let nextMarkId = RELOADS * 10000
function addMark(fight, caster, cell, e, castSpellId) {
  const spell = DATA && DATA.spells[e.diceNum]
  if (!spell) return note(e.effectId, `glyphe/piège : sort ${e.diceNum} inconnu`)
  // les identifiants d'effet du client sont triés par numéro, pas dans l'ordre du sort : on prend celui qui a la bonne zone
  let se = DATA.spellEffects[e._uid]
  if (se && e.rawZone && se.rawZone !== e.rawZone) {
    const twin = (DATA.byLevel[`${se.spellLevelId}:${se.criticalHit ? 1 : 0}`] || []).map(id => DATA.spellEffects[id]).find(x => x && x.rawZone === e.rawZone)
    if (twin) se = twin
  }
  const raw = e.rawZone || (se && se.rawZone)
  const trap = e.effectId === 400
  const m = { id: nextMarkId++, author: caster.id, team: caster.team, spellId: e.diceNum, grade: e.diceSide || 1, castSpellId,
    trap, endTurn: e.effectId === 402, aura: e.effectId === 1091, mask: String(e.targetMask || 'A'), center: cell, cells: zoneCells(fight, caster, cell, raw), turns: trap ? 999 : (e.duration > 0 ? e.duration : 1) }
  fight.marks = fight.marks || []
  fight.marks.push(m)
  const size = parseInt(String(raw).slice(1), 10) || 0
  if (!se) note(e.effectId, 'glyphe sans identifiant d\'affichage (invisible)')
  else fight.session.send('GameActionFightMarkCellsMessage', { actionId: e.effectId, sourceId: caster.id,
    mark: m.msg = G.T('GameActionMark', { markAuthorId: caster.id, markTeamId: caster.team, markSpellId: castSpellId, markSpellLevel: e._grade || 1,
      markId: m.id, markType: trap ? 2 : 1, markimpactCell: cell, targetedCell: cell, active: true, effectId: se.id,
      cells: [G.T('GameActionMarkedCell', { cellId: cell, zoneSize: size, cellColor: e.value || 0, cellsType: 0 })] }) })
}

function removeMark(fight, m) {
  fight.marks = (fight.marks || []).filter(x => x !== m)
  for (const id of m.cellMarks ? Object.values(m.cellMarks) : [m.id])
    fight.session.send('GameActionFightUnmarkCellsMessage', { actionId: 310, sourceId: m.author, markId: id })
}

// le masque de l'effet de pose dit qui le glyphe/piège concerne (A : ennemis, a : alliés)
const concerns = (m, f) => { const k = m.mask.split(','); return f.team === m.team ? k.includes('a') : k.includes('A') }
const wallKey = m => m.author + ':' + m.spellId
// déjà touché par ce mur hors de son propre tour (voir wallSpent)
const wallDone = (fight, m, f) => (fight.timeline[fight.turn] !== f || isStatic(f)) && (f.wallHits || []).includes(wallKey(m))
// pièges et murs qui se déclenchent si ce combattant arrive sur cette case : pas le mur que ses propres bombes forment, ni un
// mur qui l'a déjà touché ce cycle (il le traverse sans s'arrêter : retour de l'utilisateur du 28 décembre 2026)
const marksAt = (fight, cell, f) => (fight.marks || []).filter(m => (m.trap || m.wall) && m.cells.includes(cell) && concerns(m, f) &&
  !(m.wall && (isWallBomb(fight, m, f) || wallDone(fight, m, f))))
function isWallBomb(fight, m, f) {
  const bomb = byId(fight, Number(m.key.split(':')[0]))
  return !!(bomb && f.monster && f.monster.id === bomb.monster.id && f.summoner === bomb.summoner)
}
// la marque qui arrête une poussée sur cette case : un mur ignore qui s'y trouve déjà
const markStopsPush = (fight, f, cell) => marksAt(fight, cell, f).find(m => m.trap || !m.cells.includes(f.cell)) || null

// Murs de bombes : hors de son propre tour, un combattant ne subit un mur (même Roublard, même élément) qu'une fois, jusqu'à
// son tour ou au prochain tour du Roublard (retour de l'utilisateur du 28 décembre 2026 : poussé dedans par le Roublard puis par
// son Roublabot). Pendant son tour, chaque passage compte (vidéo du Comte : Nocturlabe repris trois fois dans le même tour)
function wallSpent(fight, m, f) {
  if (fight.timeline[fight.turn] === f && !isStatic(f)) return false
  if (wallDone(fight, m, f)) return true
  f.wallHits = [...(f.wallHits || []), wallKey(m)]
  return false
}
function fireMark(fight, m, f, unmark) {
  if (m.wall && f.illusion) return // un mur de bombes ne touche pas une illusion : elle reste, sans rien signaler (même vidéo)
  const author = byId(fight, m.author)
  if (!author) return
  const sp = DATA.spells[m.spellId]
  const lvl = sp && DATA.levels[sp.spellLevels[Math.max(0, Math.min(sp.spellLevels.length, m.grade) - 1)]]
  if (!lvl) { if (unmark) fight.session.send('GameActionFightUnmarkCellsMessage', { actionId: 310, sourceId: m.author, markId: m.id }); return }
  const s = fight.session
  const combo = m.wall ? wallCombo(fight, m) : 0
  if (m.wall && wallSpent(fight, m, f)) { journal(fight, `  ${nameOf(f)} : déjà touché par ${sp.nameId}, pas de nouveaux dégâts avant son tour`); return }
  if (m.wall) journal(fight, `  ${nameOf(f)} déclenche ${sp.nameId}${combo ? ` (combo +${combo} %)` : ''}`)
  sequence(s, author.id, 1, 0, () => {
    s.send('GameActionFightTriggerGlyphTrapMessage', { actionId: m.trap ? 306 : 307, sourceId: author.id, markId: (m.cellMarks && m.cellMarks[f.cell]) || m.id,
      triggeringCharacterId: f.id, triggeredSpellId: m.spellId })
    // retrait du dessin dans la séquence : hors séquence, le client gardait le piège affiché (pièges de Frizz)
    if (unmark) s.send('GameActionFightUnmarkCellsMessage', { actionId: 310, sourceId: m.author, markId: m.id })
    const uids = effectUids(lvl.id, false)
    const before = m.endTurn && new Set(f.buffs || []), skip = randomSkip(lvl.effects)
    withCtx(fight, m.trap ? { trap: true } : m.wall ? { wall: true } : { glyph: true }, () =>
      lvl.effects.forEach((e, i) => skip.has(i) || applyEffect(fight, author, m.trap ? m.center : f.cell, { ...e, _uid: uids[i], _grade: m.grade, _combo: combo, ...(m.trap || m.wall ? {} : { _pushRef: m.center, _targets: targetsFor(fight, author, [f.cell], e.targetMask) }) }, false, m.spellId)))
    // glyphe de fin de tour (Klime) : ce qu'il donne dure jusqu'au prochain tour de celui qui a fini dessus,
    // pas jusqu'au tour de l'auteur du glyphe (sinon l'état protecteur tombait avant la vague de mort)
    if (before) for (const b of (f.buffs || []).filter(b => !before.has(b))) b.tickTarget = true
  })
}

function triggerTrap(fight, f, m) {
  if (!m) return
  const cell = f.cell
  fireTrap(fight, f, m)
  // autres marques de la même case (murs de deux éléments qui se croisent, piège dans un mur)
  const seen = new Set(m.wall ? [wallKey(m)] : [])
  for (const o of marksAt(fight, cell, f)) {
    if (!f.alive || f.cell !== cell) break
    if (o === m || !fight.marks.includes(o) || (o.wall && seen.has(wallKey(o)))) continue
    if (o.wall) seen.add(wallKey(o))
    fireTrap(fight, f, o)
  }
}
function fireTrap(fight, f, m) {
  if (m.wall) return fireMark(fight, m, f) // un mur reste en place
  fight.marks = (fight.marks || []).filter(x => x !== m)
  if (byId(fight, m.author)) fireMark(fight, m, f, true)
  else fight.session.send('GameActionFightUnmarkCellsMessage', { actionId: 310, sourceId: m.author, markId: m.id })
}

// glyphes : au début du tour de chaque combattant qui s'y trouve ; durée décomptée au tour de leur auteur
// décompte avant les déclencheurs du tour : une marque posée à ce début de tour ne perd pas déjà un tour
function tickMarks(fight, f) {
  for (const m of [...(fight.marks || [])]) if (m.author === f.id && !m.trap && --m.turns <= 0) removeMark(fight, m)
}
function glyphsAtTurnStart(fight, f) {
  for (const m of [...(fight.marks || [])].filter(m => !m.trap && !m.endTurn && !m.aura && m.cells.includes(f.cell) && concerns(m, f))) {
    if (!f.alive) break
    fireMark(fight, m, f)
  }
}

// Téléglyphe (1026) : déclenche les glyphes du lanceur sur la case visée, pour ceux qui s'y trouvent
function forceGlyphs(fight, caster, cell) {
  for (const m of [...(fight.marks || [])].filter(m => !m.trap && !m.wall && !m.aura && m.author === caster.id && m.cells.includes(cell)))
    for (const f of fight.fighters.filter(f => f.alive && m.cells.includes(f.cell) && concerns(m, f))) fireMark(fight, m, f)
}

// glyphe-aura (1091, Glyphe d'Escapade…) : ses effets valent tant qu'on est dedans, retirés dès qu'on en sort
function updateAuras(fight) {
  auraEntries(fight)
  const marks = (fight.marks || []).filter(m => m.aura)
  for (const f of fight.fighters) {
    for (const b of [...(f.buffs || [])].filter(b => b.aura)) {
      const m = marks.find(m => m.id === b.aura)
      if (m && f.alive && m.cells.includes(f.cell) && concerns(m, f)) continue
      removeBuff(f, b, fight)
      fight.session.send('GameActionFightDispelBoostMessage', { actionId: 951, sourceId: b.sourceId, targetId: f.id, boostUID: b.uid })
    }
    if (!f.alive) continue
    for (const m of marks) {
      if (!m.cells.includes(f.cell) || !concerns(m, f) || (f.buffs || []).some(b => b.aura === m.id)) continue
      const author = byId(fight, m.author), sp = DATA.spells[m.spellId]
      const lvl = author && sp && DATA.levels[sp.spellLevels[Math.max(0, Math.min(sp.spellLevels.length, m.grade) - 1)]]
      if (!lvl) continue
      const before = new Set(f.buffs || []), uids = effectUids(lvl.id, false)
      withCtx(fight, { glyph: true }, () => lvl.effects.forEach((e, i) => applyEffect(fight, author, f.cell, { ...e, _uid: uids[i], _grade: m.grade, _targets: [f] }, false, m.spellId)))
      for (const b of (f.buffs || []).filter(b => !before.has(b))) { b.aura = m.id; b.turns = 999 }
    }
  }
}

// fin de tour : les murs (description des bombes) et les glyphes de fin de tour (effet 402)
function wallsAtTurnEnd(fight, f) {
  for (const m of (fight.marks || []).filter(m => (m.wall || m.endTurn) && m.cells.includes(f.cell) && concerns(m, f))) {
    if (!f.alive) break
    fireMark(fight, m, f)
  }
}

// =================================================================== MÉCANIQUES DE BOSS
// Les boss de Frigost 3 commencent invulnérables (état 56) ; chacun a sa façon de perdre l'invulnérabilité.
// La vulnérabilité dure jusqu'au début du prochain tour du joueur qui l'a déclenchée.
// D'après les guides Dofus Touch (dofustouchatlas.com) ; les « Répliques » suivent les mêmes règles.
const BOSSES = {
  klime: [3384, 4835], frizz: [3391, 4751], nileza: [3397, 4837], sylargh: [3409], harebourg: [3416],
  glourseleste: [2864, 4347, 4745], coeur: [4062, 4090, 4106, 4116], dojo: [3924, 3932],
  damadrya: [3972], belladone: [4247], mucane: [3652, 3685, 3699], vlad: [4631], ulkhan: [3647],
  cratere: [3142, 3143], // Grozilla et Grasmera, version normale seulement (les autres versions n'ont pas la mécanique)
  zabelle: [5377], // Temple de Bakara (1.75)
  katamashii: [4411], // Sanctuaire des Âmes Égarées
}
const bossKind = f => f && f.monster && Object.keys(BOSSES).find(k => BOSSES[k].includes(f.monster.id))
const controllerOf = (fight, f) => (f.summoner && byId(fight, f.summoner)) || f
function setInvulnerable(fight, f) {
  if (!f.alive || hasState(f, 56)) return
  addState(fight, f, f, { value: 56, duration: -1 }, 0)
  const b = (f.buffs || []).find(b => b.kind === 'state' && b.state === 56)
  if (b) b.boss = true
}
// late : la vulnérabilité dure encore pendant tout le prochain tour du joueur (Gousset déclenché par sa bombe)
function makeVulnerable(fight, f, by, why, turns = 1, late = false) {
  if (!f.alive || !hasState(f, 56)) return false
  removeState(fight, f, f, 56)
  f.vulnUntil = controllerOf(fight, by).id
  f.vulnTurns = turns
  f.vulnLate = late ? 'wait' : null
  journal(fight, `  ★ ${nameOf(f)} devient vulnérable (${why}) jusqu'${late ? 'à la fin du' : 'au'} prochain tour de ${nameOf(controllerOf(fight, by))}`)
  G.info(fight.session, `★ ${nameOf(f)} devient vulnérable (${why})`) // signalé aussi dans le chat du jeu
  return true
}
// sorts passifs des boss : ils sont dans les données mais n'appartiennent à aucun monstre (comme ceux de Harebourg)
const BOSS_PASSIVES = { klime: [3485], frizz: [3517], nileza: [3545], sylargh: [3606],
  coeur: [6140], damadrya: [6112], dojo: [4721], belladone: [10833], mucane: [4208], vlad: [9219], ulkhan: [4254],
  cratere: [2982],
  katamashii: [8963], // Rumeurs lancinantes : invulnérabilité de toute l'équipe, Spectrâme (Résonance / Dissonance), échos à la mort
  zabelle: [13537] } // Présence dévorante : Aura de feu (3055) de taille 2, que ses sorts agrandissent ou réduisent (états 1328 à 1332) // Lien Fusionnel : à la mort de l'un, Division (état 104) débloque Fission chez l'autre
// Tactique du Tic Tac (Nocturlabe) : frappé au corps à corps, il lance Eclaconique (éclaboussure 100 % sur ses ennemis, 50 % sur ses alliés,
// cercle de 6) ; « Nocturlabe lance Tactique du Tic Tac » au début du combat dans une vidéo d’un combat réel (7 décembre 2026)
const MONSTER_PASSIVES = { 3415: 3639, 3443: 3639,
  3550: 4007, 3552: 4007, 3557: 4007, 4815: 4007, // Goulala (Marche des goules) des goules du Goulden Palace, vu dans une vidéo réelle
  4401: 8831, 4405: 8831, 4407: 8831 } // Spectrâme (Intangible) des esprits du Sanctuaire, lancé au début du combat dans une vidéo réelle
const ALLY_OPENERS = { 4251: 'ulkhan' } // Raidboul des Shushbouls, lancé sur Ul'Khan
const BOSS_OPENERS = { ulkhan: [4253], cratere: [2990] } // Atomes Crochus : Masse Critique puis Réaction en Chaîne (Apocalypse si Grasmera est à plus de 4 cases)
// Glourséleste : un passif par version du boss, chacun visant son propre identifiant
const GLOURS_PASSIVES = { 2864: 2511, 4347: 8285, 4745: 9617 }
const passivesOf = f => { const k = bossKind(f); return k === 'glourseleste' ? [GLOURS_PASSIVES[f.monster.id]] : BOSS_PASSIVES[k] || null }
// passif de chaque cœur élémentaire, lancé quand il apparaît : attire l'âme s'il est frappé dans son élément,
// échange sa place à des tours précis, lève l'invulnérabilité de l'âme à 2 cases à son tour
const ROGUE_BOMBS = new Set([3112, 3113, 3114]) // Explobombe, Tornabombe, Bombe à eau
const SUMMON_PASSIVES = { 4072: 6146, 4074: 6142, 4076: 6148, 4078: 6150,
  3656: 4228, 3659: 4228, 3660: 4228, // Shushbouls d'Ul'Khan (Démon Doline : Offrande dans leur élément, au début de leur tour)
  3551: 4007, // Groulme Serviss, invoqué par le Délégoule : Goulala comme les autres goules
  5379: 13535 } // Embryon d'Asalar (Zabelle) : Éclosion à la fin de son tour, remplacé par un rejeton d'Asalar tiré au sort
function bossStart(fight) {
  for (const f of fight.fighters) f.startCell = f.cell // effet 784 : retour à la position de début de combat
  const kinds = new Set(fight.fighters.map(bossKind).filter(Boolean))
  for (const f of fight.fighters.filter(f => f.alive && f.monster)) {
    const k = bossKind(f)
    if (k && !passivesOf(f)) setInvulnerable(fight, f)
    if (k === 'harebourg') {
      // Carillon : à chaque début de tour, Bon vieux temps pose une croix de 3 sans son centre, qui tue au début du tour
      addBuff(fight, f, f, { effectId: 793, diceNum: 3644, diceSide: 1, value: 0, duration: -1, triggers: 'TB', targetMask: 'c', rawZone: 'P' }, 3642)
    }
  }
  // Ul'Khan : Démonstration de force invoque tout de suite (puis aux deux tours suivants) : lancée à son premier tour
  for (const f of fight.fighters.filter(f => f.alive && passivesOf(f) && bossKind(f) !== 'ulkhan')) castPassives(fight, f)
  // jauges Wukin et Wukang des élèves du Dojo : Souffle du Wukang 4663 (coup reçu : Wukang +1, Wukin −1) pour Fangshu, Ino-Naru et
  // Lichangoro, Souffle du Wukin 4561 (l'inverse) pour Kurookin et Uchiwang (Papycha ; vidéo d'un combat réel : « Fangshu lance Souffle du Wukang »)
  const KOZARU = { 3922: 4663, 3926: 4663, 3930: 4663, 3928: 4561, 3934: 4561 }
  if (kinds.has('dojo')) for (const f of fight.fighters.filter(f => f.alive && f.monster && KOZARU[f.monster.id])) castSub(fight, f, f.cell, KOZARU[f.monster.id], 1)
  // Végétation indomptable : le passif de chaque monstre de la salle de Belladone
  if (kinds.has('belladone')) for (const f of fight.fighters.filter(f => f.alive && f.monster && f.team === TEAM_DEFENDER && bossKind(f) !== 'belladone')) castSub(fight, f, f.cell, 10561, 1)
  // passifs de monstres ordinaires (sorts sans propriétaire, vus lancés au début du combat en jeu réel)
  for (const f of fight.fighters.filter(f => f.alive && f.monster && MONSTER_PASSIVES[f.monster.id])) castSub(fight, f, f.cell, MONSTER_PASSIVES[f.monster.id], 1)
  for (const f of fight.fighters) for (const b of (f.buffs || []).filter(b => b.kind === 'state' && b.state === 56)) b.boss = true
  if (kinds.size) journal(fight, `Mécaniques de boss actives : ${[...kinds].join(', ')}`)
}
// le sort est posé avant le début du tour (combat ou tour du boss) : le retardement ne compte pas ce tour-là
function castPassives(fight, f) {
  f.passivesCast = true
  for (const id of passivesOf(f)) castSub(fight, f, f.cell, id, 1)
  for (const x of fight.fighters) for (const b of (x.buffs || []).filter(b => b.kind === 'delayed' && b.sourceId === f.id)) b.left++
}
function bossTurnStart(fight, f, pctBefore) {
  if (bossKind(f) === 'ulkhan' && !f.passivesCast) castPassives(fight, f)
  hareTurnStart(fight, f, pctBefore)
  // Dark Vlad : les 10 coups doivent tomber dans le même tour
  const vlad = fight.fighters.find(x => x.alive && bossKind(x) === 'vlad')
  if (vlad && f.team !== vlad.team) for (let st = 1037; st <= 1046; st++) removeState(fight, vlad, vlad, st)
  for (const x of fight.fighters.filter(x => x.vulnUntil && (x.vulnLate === 'on' ? x.vulnUntil !== f.id : x.vulnUntil === f.id))) {
    if (x.vulnLate === 'wait') { x.vulnLate = 'on'; continue }
    x.vulnLate = null
    if (--x.vulnTurns > 0) continue
    x.vulnUntil = null
    if (x.alive && !(bossKind(x) === 'mucane' && !hasState(x, 200))) { setInvulnerable(fight, x); journal(fight, `  ★ ${nameOf(x)} redevient invulnérable`); G.info(fight.session, `★ ${nameOf(x)} redevient invulnérable`) }
  }
}
// Klime : un allié poussé contre lui. Nileza : elle subit des dommages de poussée. Missiz Frizz : l'onde secondaire.
function bossOnPush(fight, source, target, hit, left, sx, sy) {
  // Klime : pas avant le tour 3 (retardement de 2 dans Galuchat) ; pousser Klime lui-même ne compte pas
  if (left > 0 && fight.round >= 3 && hit && bossKind(hit) === 'klime' && target.team !== hit.team) makeVulnerable(fight, hit, source, `${nameOf(target)} poussé contre lui`)
}
// Harebourg : frappé un tour pair, il échange sa place avec l'attaquant et devient vulnérable
// Comte Harebourg (données du jeu : sorts passifs Confusion, Mi-temps / Alternance, Gousset, Fuseau, Dérèglement)
// - chaque coup reçu d'un ennemi déclenche une rotation de 180° (π) :
//   tour impair (Fuseau) : l'attaquant est téléporté symétriquement par rapport au Comte ;
//   tour pair (Gousset) : le Comte est téléporté symétriquement par rapport à l'attaquant.
// - si la case d'arrivée est occupée, les deux entités échangent leur place (téléfrag) :
//   Gousset : le Comte perd son invulnérabilité, +100 dommages pour lui et l'autre entité ; si c'est une invocation alliée,
//   les alliés à 3 cases ou moins de la case de départ du Comte meurent. Fuseau : les deux entités prennent 81-100 Feu.
// - rotation impossible (hors carte, obstacle) : toute l'équipe meurt.
// - au début du tour de chaque ennemi : confusion horaire (π/2, π ou π/4, une chance sur trois) : ses sorts visent la case tournée.
const symCell = (center, pos) => { const c = P(center), p = P(pos); return cellAt(2 * c.x - p.x, 2 * c.y - p.y) }
function rotateCell(origin, cell, eighths) {
  const o = P(origin), p = P(cell), a = -eighths * Math.PI / 4 // sens horaire
  const dx = p.x - o.x, dy = p.y - o.y
  return cellAt(o.x + Math.round(dx * Math.cos(a) - dy * Math.sin(a)), o.y + Math.round(dx * Math.sin(a) + dy * Math.cos(a)))
}
function confusedFail(fight, p, spellId) {
  const sp = DATA.spells[spellId], lvl = sp && DATA.levels[sp.spellLevels[Math.max(0, Math.min(sp.spellLevels.length, (p.spells || {})[spellId] || 1) - 1)]]
  const cost = spellId === 0 ? (p.weapon && p.weapon.ap) || 4 : (lvl && lvl.apCost) || 0
  if (p.ap >= cost) { p.ap -= cost; fight.session.send('GameActionFightPointsVariationMessage', { actionId: 102, sourceId: p.id, targetId: p.id, delta: -cost }) }
  fight.session.send('GameActionFightNoSpellCastMessage', { spellLevelId: lvl ? lvl.id : 0 })
  journal(fight, `${nameOf(p)} est confus : la case tournée est hors d'atteinte, échec critique (−${cost} PA)`)
  refreshAlly(fight, p).catch(() => {})
}
function wipeTeam(fight, team, by, why) {
  journal(fight, `  ★ ${why} : toute l'équipe meurt`)
  for (const f of fight.fighters.filter(f => f.alive && f.team === team)) kill(fight, by, f)
  checkEnd(fight)
}
function hareMove(fight, count, mover, center, kind) {
  const s = fight.session
  const start = mover.cell, to = symCell(center.cell, start)
  if (to < 0 || !fightWalkable(fight.map, to)) return wipeTeam(fight, count.team === mover.team ? center.team : mover.team, count, `${kind} : rotation impossible`)
  const other = fight.fighters.find(f => f.alive && f.cell === to && f !== mover)
  if (!other) {
    s.send('GameActionFightTeleportOnSameMapMessage', { actionId: 1105, sourceId: count.id, targetId: mover.id, cellId: to })
    leaveCells(mover, start); mover.cell = to
    journal(fight, `  ${kind} : ${nameOf(mover)} tourne de π autour de ${nameOf(center)} (case ${start} → ${to})`)
    return null
  }
  s.send('GameActionFightExchangePositionsMessage', { actionId: 1105, sourceId: mover.id, targetId: other.id, casterCellId: to, targetCellId: start })
  leaveCells(mover, start); leaveCells(other, to); mover.cell = to; other.cell = start
  journal(fight, `  ${kind} : ${nameOf(mover)} tourne de π et échange sa place avec ${nameOf(other)} (téléfrag)`)
  return other
}
// le Comte du combat, même mort : Carillon pose ses déclencheurs pour tout le combat (durée −1), la confusion reste après sa mort
// (retour de l'utilisateur du 28 décembre 2026 ; vidéo : Comtoise lancée à chaque tour après sa mort au tour 9)
const comteOf = fight => { const l = fight.fighters.filter(x => !x.illusion && bossKind(x) === 'harebourg'); return l.find(x => x.alive) || l[0] }
// Pendultimatum (dans Carillon) : frapper un monstre du Comte au corps à corps ajoute π/2 à la confusion, 10 fois par tour et par monstre
function pendultimatum(fight, source, target) {
  const count = comteOf(fight)
  if (!count || target.team !== count.team || source.team === count.team || G.dist(source.cell, target.cell) > 1) return
  const conf = (source.buffs || []).find(b => b.kind === 'confusion')
  if (!conf || (target._pendultimatum || 0) >= 10) return
  target._pendultimatum = (target._pendultimatum || 0) + 1
  conf.eighths += 2
  journal(fight, `  ${nameOf(source)} : confusion +π/2 (Pendultimatum)`)
}
function bossOnHit(fight, source, target) {
  pendultimatum(fight, source, target)
  if (bossKind(target) !== 'harebourg' || source.team === target.team || fight._hare || !source.alive) return
  fight._hare = true
  try {
    if (fight.round % 2 === 0) { // Gousset : le Comte tourne autour de l'attaquant
      const from = target.cell
      const other = hareMove(fight, target, target, source, 'Gousset')
      if (other) {
        // lancé par une bombe hors du tour de son maître : l'effet (1 tour) se décompte au tour de la bombe, après celui du joueur.
        // Vidéo, tours 8 et 9 : la Tornabombe rend le Comte vulnérable pendant son propre tour, il l'est encore pendant tout le
        // tour 9 du joueur (3 443 dans le mur de Feu, puis 3 022)
        const late = !!source.summoner && fight.timeline[fight.turn] !== controllerOf(fight, source)
        makeVulnerable(fight, target, source, 'téléfrag un tour pair', 1, late)
        for (const f of [target, other]) addBuff(fight, target, f, { effectId: 112, diceNum: 100, diceSide: 0, value: 0, duration: 1, targetMask: 'a,A' }, 3657)
        if (other.summoner && other.team !== target.team) {
          journal(fight, `  ${nameOf(other)} est une invocation : Heure locale`)
          // Heure locale 3651, lancée par l'invocation sur sa nouvelle case (C3) : 701 à 800 Terre fixes (1063) à ses ennemis
          // sauf le Comte (A,f3416), puis mort de ses alliés, elle comprise (141, a)
          for (const f of fight.fighters.filter(f => f.alive && f.team !== other.team && f !== target && G.dist(f.cell, from) <= 3))
            loseLife(fight, other, f, 701 + Math.floor(Math.random() * 100), 97)
          for (const f of fight.fighters.filter(f => f.alive && f.team === other.team && G.dist(f.cell, from) <= 3)) kill(fight, target, f)
        }
      }
    } else { // Fuseau : l'attaquant tourne autour du Comte
      if (UNMOVABLE.some(st => hasState(source, st)) || !can(source, 'canSwitchPos')) return
      const other = hareMove(fight, target, source, target, 'Fuseau')
      if (other) for (const f of [source, other]) if (f.alive) loseLife(fight, target, f, 81 + Math.floor(Math.random() * 20), 99)
    }
  } finally { fight._hare = false }
}
// Pas d'Indéplaçable ni de Rapprochement (attirance des alignés) : ils viennent du sort Confusion 4338, rattaché à aucun monstre,
// absent de Papycha et démenti en jeu par l'utilisateur (5 décembre 2026). Le passif du Comte classique est Carillon 3642.
function hareTurnStart(fight, f, pctBefore) {
  const count = comteOf(fight)
  if (!count) return
  if (f === count) journal(fight, `  ${nameOf(count)} : ${fight.round % 2 === 0 ? 'tour pair — frappé, c\'est lui qui tourne autour de l\'attaquant (Gousset)' : 'tour impair — frappé, c\'est l\'attaquant qui tourne autour de lui (Fuseau)'}`)
  if (f.team === count.team) return
  for (const x of fight.fighters) x._pendultimatum = 0
  // Carillon pose Comtoise (déclencheur TB) au début du combat sur les ennemis présents : une invocation apparue ensuite
  // (Roublabot et autres invocations contrôlables, bombes) n'est jamais confuse (retour de l'utilisateur du 20 décembre 2026)
  if (f.summoner) { if ((f.buffs || []).some(b => b.kind === 'confusion')) for (const b of f.buffs.filter(b => b.kind === 'confusion')) removeBuff(f, b, fight); return }
  // Comtoise : confusion selon le % de vie, comptée en huitièmes de tour (positif : sens horaire)
  f.buffs = (f.buffs || []).filter(b => b.kind !== 'confusion')
  // au tout début du tour : l'effet qui se termine ce tour-ci compte encore (retour de l'utilisateur du 26 décembre 2026)
  const pct = pctBefore != null ? pctBefore : f.life / f.maxLife * 100
  const pick = pct >= 90 ? { e: 771, n: 1, eighths: 2, txt: 'π/2' } : pct >= 75 ? { e: 774, n: 1, eighths: -2, txt: 'π/2 contre horaire' }
    : pct >= 60 ? { e: 771, n: 2, eighths: 4, txt: 'π' } : pct >= 45 ? { e: 774, n: 2, eighths: -4, txt: 'π contre horaire' }
    : pct >= 30 ? { e: 771, n: 3, eighths: 6, txt: '3π/2' } : { e: 774, n: 3, eighths: -6, txt: '3π/2 contre horaire' }
  const b = { uid: nextBuffUid++, sourceId: count.id, targetId: f.id, turns: 1, spellId: 4337, effectId: pick.e, kind: 'confusion', eighths: pick.eighths, e: { effectId: pick.e, diceNum: pick.n, duration: 1 } }
  f.buffs.push(b)
  // Comte mort : le client ne décompte plus ses effets (il n'a plus de tour), on retire l'ancienne confusion de l'affichage
  if (!count.alive && f.confUid) fight.session.send('GameActionFightDispelBoostMessage', { actionId: 951, sourceId: f.id, targetId: f.id, boostUID: f.confUid })
  f.confUid = b.uid
  fight.session.send('GameActionFightDispellableEffectMessage', b.msg = { actionId: pick.e, sourceId: count.id,
    effect: G.T('FightTemporaryBoostEffect', { uid: b.uid, targetId: f.id, turnDuration: 1, dispelable: 1, spellId: 4337, effectId: pick.e, parentBoostUid: 0, delta: pick.n }) })
  journal(fight, `  ${nameOf(f)} : confusion horaire ${pick.txt} (ses sorts visent la case tournée de ${pick.txt} autour de lui)`)
}
// Sylargh : tuer une de ses résurrections à 5 à 10 cases de lui
function bossOnKill(fight, source, target) {}

// ------------------------------------------------------------------ prise de contrôle (2027)
// L'invocation ciblée devient jouable par l'utilisateur (barre de sorts de l'invocation à son tour)
function makeControllable(fight, caster, t) {
  if (t.controllable || t.isPlayer || !t.monster) return
  // monstre ennemi (Shushboul d'Ul'Khan via Shushubversion) : il passe dans le camp de celui qui en prend le contrôle
  const me = playerOf(fight)
  if (t.team !== me.team) {
    if (!caster.isPlayer && !caster.controllable) return
    t.team = caster.team; t.summoner = caster.id
    fight.session.send('GameFightRefreshFighterMessage', { informations: fighterInfos(t) })
  }
  const grades = {}
  for (const id of t.monster.spells || []) {
    const sp = DATA.spells[id]
    if (sp && sp.spellLevels.length) grades[id] = Math.min(t.monster.grade || 1, sp.spellLevels.length)
  }
  t.controllable = true
  t.spells = grades
  journal(fight, `  ${nameOf(t)} est contrôlé par ${nameOf(caster)}`)
  if (fight.timeline[fight.turn] === t) { slaveSwitch(fight, t).then(() => playTurn(fight, t)).catch(() => {}) }
}

// ------------------------------------------------------------------ murs de bombes (Roublard)
// Deux bombes du même type et du même lanceur, alignées et séparées de 1 à 6 cases, forment un mur entre elles.
// Le mur frappe qui commence son tour dedans ou y entre (le déplacement s'y arrête).
const BOMB_WALLS = { 3112: 2825, 3113: 2829, 3114: 2833, 3688: 4353, 5087: 11611, 5089: 11609, 5091: 11629, 5093: 11629,
  5311: 12803, 5329: 12803, 5331: 12815, 5333: 12815 }
const WALL_COLORS = { 2825: 0xE0401E, 11609: 0xE0401E, 11611: 0xE0401E, 2829: 0x3CB43C, 12815: 0x3CB43C, 2833: 0x2D7DDC, 11629: 0x2D7DDC,
  12803: 0x8C5A28, 4353: 0xF0C81E }
// le client dessine une marque d'après la zone de son effet : il faut un effet à zone « cases listées » (Z, ;, D, V)
let wallFxUid
const wallEffect = () => wallFxUid !== undefined ? wallFxUid : (wallFxUid = Number(Object.keys(DATA.spellEffects || {})
  .find(k => /^[Z;]/.test(DATA.spellEffects[k].rawZone || '') && DATA.spellEffects[k].visibleOnTerrain !== false)) || 0)
// bombes de la réaction en chaîne (client : getChainReactionBomb) : même lanceur, à 2 cases ou moins, ou reliées par un mur
function bombChain(fight, bomb) {
  const mine = fight.fighters.filter(f => f.alive && f.monster && DATA.bombs && DATA.bombs[f.monster.id] && f.summoner === bomb.summoner)
  const links = (fight.marks || []).filter(m => m.wall).map(m => m.key.split(':').map(Number))
  const linked = (a, b) => G.dist(a.cell, b.cell) <= 2 || links.some(([x, y]) => (x === a.id && y === b.id) || (x === b.id && y === a.id))
  const seen = new Set([bomb]), todo = [bomb]
  while (todo.length) {
    const b = todo.pop()
    for (const o of mine) if (!seen.has(o) && linked(b, o)) { seen.add(o); todo.push(o) }
  }
  return [...seen]
}
// combo d'un mur (client : getComboCoeffBomb) : somme du combo des bombes de son type dans la chaîne
function wallCombo(fight, m) {
  const bomb = byId(fight, Number(m.key.split(':')[0]))
  if (!bomb || !bomb.alive) return 0
  return bombChain(fight, bomb).filter(b => b.monster.id === bomb.monster.id).reduce((n, b) => n + (b.carac.spellPct || 0), 0)
}

function updateWalls(fight) {
  if (!DATA) return
  const want = new Map()
  const bombs = fight.fighters.filter(f => f.alive && f.monster && BOMB_WALLS[f.monster.id] && !f.carriedBy)
  for (const a of bombs) {
    const pa = P(a.cell)
    for (const [sx, sy] of [[1, 0], [0, 1]]) { // chaque paire n'est vue qu'une fois (vers +x ou +y)
      const between = []
      for (let i = 1; i <= 7; i++) {
        const c = cellAt(pa.x + sx * i, pa.y + sy * i)
        if (c < 0) break
        // une bombe d'un autre type ne coupe pas le mur : elle est dedans et le subit comme un allié (retour de l'utilisateur du 28 décembre 2026)
        const o = bombs.find(f => f.cell === c && f.monster.id === a.monster.id && f.summoner === a.summoner)
        if (o) {
          if (between.length) want.set(`${a.id}:${o.id}`, { a, cells: between, spellId: BOMB_WALLS[a.monster.id] })
          break
        }
        between.push(c)
      }
    }
  }
  // cases déjà couvertes par un mur du même sort qui disparaît (bombe du même élément posée au milieu : le mur est coupé en deux)
  const covered = new Set()
  for (const m of [...(fight.marks || [])].filter(m => m.wall)) {
    const w = want.get(m.key)
    if (w && w.cells.join() === m.cells.join()) want.delete(m.key)
    else { for (const c of m.cells) covered.add(m.author + ':' + m.spellId + ':' + c); removeMark(fight, m) }
  }
  const born = []
  for (const [key, w] of want) {
    const owner = byId(fight, w.a.summoner) || w.a
    const m = { id: nextMarkId++, wall: true, key, author: owner.id, team: owner.team, spellId: w.spellId, grade: w.a.monster.grade || 1,
      castSpellId: w.spellId, trap: false, mask: 'a,A', center: w.cells[0], cells: w.cells, turns: 9999 }
    ;(fight.marks = fight.marks || []).push(m)
    // comme le vrai jeu (vidéo du Comte) : une marque par case, chacune avec son cadre et le symbole du mur
    // (glyphGfxId du sort : 1568 feu, 1569 air, 1567 eau ; le client ne dessine ce symbole qu'au centre d'une marque)
    if (wallEffect()) {
      const gfx = Number((/glyphGfxId:(\d+)/.exec((DATA.spells[w.spellId] || {}).scriptParams || '') || [])[1]) || 0
      m.cellMarks = {}; m.msgs = []
      for (const c of w.cells) {
        const id = m.cellMarks[c] = c === w.cells[0] ? m.id : nextMarkId++
        const msg = G.T('GameActionMark', { markAuthorId: owner.id, markTeamId: owner.team, markSpellId: w.spellId, markSpellLevel: m.grade,
          markId: id, markType: 3, markimpactCell: c, targetedCell: c, active: true, effectId: wallEffect(),
          cells: [G.T('GameActionMarkedCell', { cellId: c, zoneSize: 0, cellColor: WALL_COLORS[w.spellId] || 0xE0401E, cellsType: 0 })] })
        if (gfx) msg._glyphGfxId = gfx
        m.msgs.push(msg)
        fight.session.send('GameActionFightMarkCellsMessage', { actionId: 401, sourceId: owner.id, mark: msg })
      }
    }
    journal(fight, `  mur ${DATA.spells[w.spellId] ? DATA.spells[w.spellId].nameId : ''} : ${w.cells.length} case${w.cells.length > 1 ? 's' : ''}`)
    born.push(m)
  }
  // qui se trouve sur les cases d'un mur qui apparaît le subit tout de suite, sauf s'il était déjà dans un mur du même sort
  // (un mur recoupé par une bombe du même élément ne frappe pas ceux qui y étaient : retour de l'utilisateur du 20 décembre 2026)
  for (const m of born) for (const f of fight.fighters.filter(f => f.alive && m.cells.includes(f.cell) && concerns(m, f) && !isWallBomb(fight, m, f) && !covered.has(m.author + ':' + m.spellId + ':' + f.cell)))
    if (f.alive) fireMark(fight, m, f)
  if (born.length) checkEnd(fight)
}

// Commande de test : invoque un monstre (id) à côté du joueur
exports.debugSummon = async function (s, monsterId) {
  await loadData()
  const fight = s.fight
  if (!fight || fight.phase !== 'fighting') return
  const p = playerOf(fight)
  const pp = P(p.cell)
  for (const [dx, dy] of MOVE_DIRS) {
    const c = cellAt(pp.x + dx, pp.y + dy)
    if (c >= 0 && fightWalkable(fight.map, c) && !occupied(fight, c)) {
      sequence(s, p.id, 1, 0, () => summon(fight, p, c, { effectId: 181, diceNum: monsterId, diceSide: 1 }))
      return
    }
  }
}

// ------------------------------------------------------------------ journal du combat (affiché dans la page du labo)
function journal(fight, text) {
  if (!fight.log) return
  fight.log.push({ r: fight.round, t: text, n: (fight.logSeq = (fight.logSeq || 0) + 1) }) // n : numéro, pour les tests par script
  const cap = fight.session && fight.session.labAudit ? 6000 : 400 // batterie de tests : journal complet
  if (fight.log.length > cap) fight.log.splice(0, fight.log.length - cap)
}

// ------------------------------------------------------------------ modification d'un combattant en plein combat (labo)
exports.labEdit = async function (s, b) {
  const fight = s.fight
  if (!fight || fight.phase !== 'fighting') return 'Aucun combat en cours.'
  const f = byId(fight, Number(b.id))
  if (!f || !f.alive) return 'Combattant introuvable.'
  const changes = []
  if (b.dispel) {
    for (const x of [...(f.buffs || [])]) removeBuff(f, x, fight)
    s.send('GameActionFightDispellMessage', { actionId: 132, sourceId: f.id, targetId: f.id })
    changes.push('effets retirés')
  }
  if (b.maxLife != null && Number(b.maxLife) > 0) {
    // les bombes gardent les PV max du début du combat, même après cette retouche (retour de l'utilisateur, 27 décembre 2026)
    if (f.isPlayer) f.startMaxLife = startLifeOf(f)
    f.maxLife = Math.floor(Number(b.maxLife)); changes.push(`PV max ${f.maxLife}`) }
  if (b.life != null) {
    const v = Math.max(1, Math.min(f.maxLife, Math.floor(Number(b.life) || 1)))
    const d = v - f.life
    f.life = v
    if (d < 0) s.send('GameActionFightLifePointsLostMessage', { actionId: 0, effectId: 0, sourceId: f.id, targetId: f.id, loss: -d, permanentDamages: 0, elementId: 0 })
    if (d > 0) s.send('GameActionFightLifePointsGainMessage', { actionId: 0, effectId: 0, sourceId: f.id, targetId: f.id, delta: d })
    if (d) changes.push(`${v} PV`)
  }
  for (const [k, lostId, winId] of [['ap', 101, 120], ['mp', 127, 78]]) {
    if (b[k] == null) continue
    const v = Math.max(0, Math.min(99, Math.floor(Number(b[k]) || 0)))
    const d = v - f[k]
    f[k] = v
    if (d) { s.send('GameActionFightPointsVariationMessage', { actionId: d < 0 ? lostId : winId, sourceId: f.id, targetId: f.id, delta: d }); changes.push(`${v} ${k === 'ap' ? 'PA' : 'PM'}`) }
  }
  if (b.cell != null && Number(b.cell) !== f.cell) {
    const c = Number(b.cell)
    if (c < 0 || c >= 560 || !fightWalkable(fight.map, c) || occupied(fight, c, f)) return 'Case invalide ou occupée.'
    // dans une séquence : sinon le client attend la fin de la téléportation et bloque tous les messages suivants (fin de combat comprise)
    sequence(s, f.id, 1, 0, () => s.send('GameActionFightTeleportOnSameMapMessage', { actionId: 4, sourceId: f.id, targetId: f.id, cellId: c }))
    f.cell = c
    changes.push(`case ${c}`)
  }
  if (b.cooldowns) { // relances et lancers du tour remis à zéro
    // relance initiale et relances imposées par un autre sort (f.cd, effet 1045) comprises
    const ids = new Set([...Object.keys(f.lastCast || {}), ...Object.keys(f.cd || {}), ...(Array.isArray(f.spells) ? f.spells.map(x => x && (x.id || x.spellId || x)) : Object.keys(f.spells || {}))].map(Number).filter(n => n > 0))
    f.initialCut = f.initialCut || {}
    for (const sp of ids) {
      const spell = DATA.spells[sp], lvl = spell && DATA.levels[spell.spellLevels[Math.max(0, Math.min(spell.spellLevels.length, (f.spells || {})[sp] || 1) - 1)]]
      const had = (f.lastCast || {})[sp] !== undefined || (f.cd || {})[sp] > fight.round || (lvl && cooldownLeft(fight, f, sp, lvl) > 0)
      if (lvl && lvl.initialCooldown) f.initialCut[sp] = lvl.initialCooldown + fight.round
      if (had) s.send('GameActionFightSpellCooldownVariationMessage', { actionId: 1036, sourceId: f.id, targetId: f.id, spellId: sp, value: 0 })
    }
    f.lastCast = {}; f.casts = {}; f.castsOn = {}; f.cd = {}
    changes.push('relances remises à zéro')
  }
  if (b.kill) { kill(fight, f, f); changes.push('tué') }
  s.send('GameFightSynchronizeMessage', { fighters: fight.fighters.map(fighterInfos) })
  // le personnage contrôlé : ses PA/PM/PV affichés
  const p = playerOf(fight)
  if (f === p) {
    const stats = (await G.statsMessage(s.character)).stats
    s.send('CharacterStatsListMessage', { stats: { ...stats, lifePoints: p.life, maxLifePoints: p.maxLife, effectiveMaxLifePoints: p.maxLife,
      actionPointsCurrent: p.ap, movementPointsCurrent: p.mp } })
  } else if (f.ally && fight.timeline[fight.turn] === f) await refreshAlly(fight, f)
  if (!changes.length) return null // rien n'a changé : ni journal ni sauvegarde d'état
  journal(fight, `✎ ${nameOf(f)} modifié : ${changes.join(', ')}`)
  checkEnd(fight)
  if (fight.phase === 'fighting') snapshot(fight, `Tour ${fight.round} : ${nameOf(f)} modifié (${changes.join(', ')})`, 'manuel')
  if (f.isPlayer || f.controllable) endIfDead(fight, f)
  return null
}
// ------------------------------------------------------------------ mode test (bouton « Mode test » du panneau de combat)
// L'équipe (personnage et alliés, pas les invocations) a 50 000 PV, 50 PA et 50 PM, remis au début de chacun de ses tours.
// Réglage de la session (s.labGod) : il reste actif d'un combat à l'autre jusqu'à ce qu'on le coupe.
const GOD = { life: 50000, ap: 50, mp: 50 }
const godTeam = (fight, f) => fight.session.labGod && f.alive && f.team === TEAM_CHALLENGER && !f.summoner && (f.isPlayer || f.ally)
function godRefill(fight, f) {
  if (!godTeam(fight, f)) return false
  if (!f._godSave) f._godSave = { maxLife: f.maxLife }
  f.maxLife = GOD.life; f.life = GOD.life; f.ap = GOD.ap; f.mp = GOD.mp
  return true
}
async function godShow(fight, f) {
  const s = fight.session
  s.send('GameFightSynchronizeMessage', { fighters: fight.fighters.map(fighterInfos) })
  const p = playerOf(fight)
  if (f === p) {
    const stats = (await G.statsMessage(s.character)).stats
    s.send('CharacterStatsListMessage', { stats: { ...stats, lifePoints: p.life, maxLifePoints: p.maxLife, effectiveMaxLifePoints: p.maxLife,
      actionPointsCurrent: p.ap, movementPointsCurrent: p.mp } })
  } else await refreshAlly(fight, f)
}
exports.labGod = async function (s, on) {
  s.labGod = !!on
  const fight = s.fight
  if (!fight || fight.phase !== 'fighting') return null
  for (const f of fight.fighters.filter(f => f.alive && f.team === TEAM_CHALLENGER && !f.summoner && (f.isPlayer || f.ally))) {
    if (on) { godRefill(fight, f); if (f === fight.timeline[fight.turn] || f === playerOf(fight)) await godShow(fight, f) }
    else if (f._godSave) { f.maxLife = f._godSave.maxLife; f.life = Math.min(f.life, f.maxLife); f.ap = Math.min(f.ap, f.maxAp); f.mp = Math.min(f.mp, f.maxMp); delete f._godSave; await godShow(fight, f) }
  }
  journal(fight, on ? '✎ Mode test : 50 000 PV, 50 PA et 50 PM pour l’équipe à chacun de ses tours' : '✎ Mode test coupé')
  return null
}
// Aide π du Comte (bouton π du jeu) : pour le combattant joué, la case réellement touchée par chaque case visée
// (confusion de Comtoise et Pendultimatum, même calcul que exports.cast). -1 : hors d'atteinte, échec critique.
exports.piMap = s => {
  const fight = s.fight
  if (!fight || fight.phase !== 'fighting') return { comte: false }
  // illusions (Multicomte, Roublardise) : le client affiche sur chacune les états de son lanceur (pastilles de client/fixes.js),
  // sinon seules les pastilles du vrai trahissent le lanceur
  const mirror = {}
  for (const x of fight.fighters) if (x.alive && x.illusion) mirror[x.id] = x.summoner
  if (!comteOf(fight)) return { comte: false, mirror }
  const p = controlled(fight), conf = p && (p.buffs || []).find(b => b.kind === 'confusion')
  if (!p || !conf || fight.timeline[fight.turn] !== p) return { comte: true, active: false, mirror }
  const map = []
  for (let c = 0; c < 560; c++) {
    if (c === p.cell) { map.push(c); continue }
    const to = rotateCell(p.cell, c, conf.eighths)
    map.push(to >= 0 && fightWalkable(fight.map, to) ? to : -1)
  }
  const n = ((conf.eighths % 8) + 8) % 8
  const txt = { 0: 'aucune rotation', 2: 'π/2 horaire', 4: 'π', 6: 'π/2 contre horaire', 1: 'π/4 horaire', 3: '3π/4 horaire', 5: '3π/4 contre horaire', 7: 'π/4 contre horaire' }[n]
  return { comte: true, active: true, fighter: p.id, cell: p.cell, eighths: conf.eighths, label: txt, map, mirror }
}
exports.fighters = s => {
  const fight = s.fight
  if (!fight || fight.phase !== 'fighting') return []
  const cur = fight.timeline[fight.turn]
  return fight.timeline.filter(f => f.alive).map(f => ({ id: f.id, name: nameOf(f), monsterId: f.monster ? f.monster.id : null, team: f.team === TEAM_CHALLENGER ? 'allies' : 'enemies',
    life: f.life, maxLife: f.maxLife, ap: f.ap, mp: f.mp, maxAp: f.maxAp, maxMp: f.maxMp, cell: f.cell, current: f === cur,
    summon: !!f.summoner, states: [...(f.vulnUntil ? [`★ Vulnérable (${f.vulnTurns || 1} tour${(f.vulnTurns || 1) > 1 ? 's' : ''})`] : []),
      ...(f.buffs || []).filter(b => b.kind === 'state').map(b => DATA && DATA.states[b.state] ? String(DATA.states[b.state].nameId).replace(/<[^>]+>/g, '') : b.state)],
    buffs: (f.buffs || []).length,
    stateBuffs: (f.buffs || []).filter(b => b.kind === 'state').map(b => ({ state: b.state, source: b.sourceId, turns: b.turns, spell: b.spellId })) }))
}


// =================================================================== DÉFIS
// Défis vérifiés par le labo (identifiants de Challenge.json). Échec dès qu'une règle est enfreinte, réussite à la victoire.
const CHALLENGES = {
  1: 'Zombie', 2: 'Statue', 3: 'Désigné volontaire', 4: 'Sursis', 5: 'Économe', 6: 'Versatile', 8: 'Nomade', 9: 'Barbare',
  10: 'Cruel', 11: 'Mystique', 17: 'Intouchable', 18: 'Incurable', 19: 'Mains propres', 20: 'Elémentaire', 21: 'Circulez !',
  22: 'Le temps qui court', 23: 'Perdu de vue', 25: 'Ordonné', 31: 'Focus', 33: 'Survivant', 36: 'Hardi', 37: 'Collant',
  38: 'Blitzkrieg', 39: 'Anachorète', 40: 'Pusillanime', 41: 'Pétulant', 43: 'Abnégation', 44: 'Partage', 45: 'Duel',
  30: "Les petits d'abord", 34: 'Imprévisible', 42: "Deux pour le prix d'un", 47: 'Contamination', 366: 'Rapide et furieux',
  368: 'Prévoyant', 369: 'Sans se presser', 370: 'Statique', 373: 'Insaisissable', 422: 'Chrono 5 tours', 423: 'Planté dans le sol',
  // défis de l'Ascension sans équivalent classique (catégorie 9)
  348: 'Chrono (10 tours)', 389: 'Instable', 393: 'Frontal', 346: 'Fossoyeur',
  // défi de classe (1.75) : Bellaphone
  479: 'Acapella',
}
// tours maximum des défis Chrono (terminer en moins de N tours) ; icônes des défis de l'Ascension sans icône propre
const CH_CHRONO = { 422: 5, 348: 10 }
const CH_GFX = { 348: 388, 389: 20, 393: 19 }
// effets qui téléportent ou échangent (Planté dans le sol) et qui poussent ou attirent (Statique)
const CH_TP = new Set([4, 8, 784, 1099, 1100, 1104, 1105, 1106])
const CH_PUSH = new Set([5, 6, 1021, 1022, 1041, 1042, 1103])
exports.CHALLENGES = CHALLENGES

// Succès de donjon : défis de la catégorie 3 de Challenge.json (« Comte Harebourg (Duo) ») ; le critère du succès (EH>263)
// renvoie à ce défi. Le mot entre parenthèses donne la règle : un défi classique, Duo, Chrono, Premier, Dernier…
const ACH_BASE = { 'Zombie': 1, 'Statue': 2, 'Économe': 5, 'Versatile': 6, 'Nomade': 8, 'Barbare': 9, 'Mystique': 11, 'Intouchable': 17,
  'Mains propres': 19, 'Circulez': 21, 'Le temps qui court': 22, 'Temps qui court': 22, 'Perdu de vue': 23, 'Focus': 31, 'Survivant': 33,
  'Hardi': 36, 'Collant': 37, 'Blitzkrieg': 38, 'Anachorète': 39, 'Pusillanime': 40, 'Pétulant': 41, 'Duel': 45,
  'Insaisissable': 373, 'Statique': 370, 'Rapide et furieux': 366, 'Contamination': 47, 'Planté dans le sol': 423 }
const plain = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
function achievementRule(c) {
  const name = String(c.nameId || ''), desc = String(c.descriptionId || '')
  const m = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(name)
  const subject = m ? m[1] : name, kind = m ? m[2] : ''
  const turns = Number((/(\d+)\s*tours/.exec(desc) || [])[1]) || 0
  if (!kind) return { type: 'win', text: 'vaincre ces boss dans le même combat' }
  if (kind === 'Duo') return { type: 'duo', turns: turns || 40, text: `2 personnages au plus, ${turns || 40} tours au plus` }
  if (/^Chrono/.test(kind) && turns) return { type: 'chrono', turns, text: `finir en moins de ${turns} tours` }
  if (kind === 'Premier' || kind === 'Dernier') return { type: kind === 'Premier' ? 'first' : 'last', monster: subject, text: `achever ${subject} en ${kind.toLowerCase()}` }
  if (kind === 'Sans se presser') return { type: 'keepmp', text: 'garder au moins 1 PM à la fin de chaque tour' }
  if (kind === 'Liberté') return { type: 'liberte', text: 'ne retirer ni PM ni PO aux adversaires' }
  // Kabahal : les Bras démoniaques (5285, 5287, 5307) ne doivent toucher personne de l'équipe
  if (plain(kind) === plain('A bras le corps')) return { type: 'bras', text: 'ne jamais être touché par un bras démoniaque' }
  const base = Object.entries(ACH_BASE).find(([k]) => plain(k) === plain(kind))
  if (base) return { type: 'challenge', track: base[1], text: `règle du défi ${CHALLENGES[base[1]]}` }
  return null // règle pas encore gérée par le moteur
}
exports.achievementRule = achievementRule
const chName = c => c.name || CHALLENGES[c.id] || 'Défi'
const chKey = c => c.track != null ? c.track : c.ach ? -1 : c.id
function achFail(fight, c, why) {
  if (c.ok !== null) return
  c.ok = false
  fight.session.send('ChallengeResultMessage', { challengeId: c.id, success: false })
  journal(fight, `✗ Succès ${chName(c)} échoué : ${why}`)
}
const achOn = (fight, type) => (fight.ch || []).filter(c => c.ach && c.ok === null && c.rule && c.rule.type === type)
const isTeam = f => f && f.team === TEAM_CHALLENGER && !f.summoner // personnages de l'équipe (invocations exclues)
const isFoe = f => f && f.team === TEAM_DEFENDER
const foesAlive = fight => fight.fighters.filter(x => isFoe(x) && x.alive && !x.summoner)

// Le client affiche nom, description et icône d'un défi d'après des champs ajoutés par le proxy d'Ankama (_name, _gfxId…) :
// sans eux, l'icône était « undefined.png » (carrés orange). On les tire de Challenge.json.
function sendChallenge(s, c, withResult) {
  G.getClass('Challenge').catch(() => ({})).then(all => {
    const d = all[c.id] || {}
    s.send('ChallengeInfoMessage', { challengeId: c.id, targetId: c.target || 0, xpBonus: 0, dropBonus: 0,
      _name: d.nameId || c.name || CHALLENGES[c.id] || '', _description: d.descriptionId || '', _gfxId: d.gfxId || CH_GFX[c.id] || c.id, _categoryId: d.categoryId || 1, _points: d.points || 0 })
    if (withResult && c.ok !== null) s.send('ChallengeResultMessage', { challengeId: c.id, success: c.ok })
  })
}
function chStart(fight, ids, achs) {
  fight.ch = (ids || []).filter(id => CHALLENGES[id]).map(id => ({ id, ok: null }))
  for (const a of achs || []) if (a && a.rule) fight.ch.push({ id: a.id, ok: null, ach: true, name: a.name, rule: a.rule, track: a.rule.track != null ? a.rule.track : null })
  if (!fight.ch.length) return
  const foes = foesAlive(fight)
  for (const c of fight.ch) {
    if (c.id === 3 || c.id === 4) c.target = foes[Math.floor(Math.random() * foes.length)]?.id || 0
    sendChallenge(fight.session, c)
    journal(fight, c.ach ? `★ Succès : ${chName(c)} (${c.rule.text})` : `⚑ Défi : ${CHALLENGES[c.id]}${c.target ? ' (cible : ' + nameOf(byId(fight, c.target)) + ')' : ''}`)
  }
  fight.chs = { usedFight: {}, usedTurn: {}, element: null, attacked: null, attackedBy: {}, blitz: {}, killers: {},
    hitRound: {}, lastEl: {}, turnKills: {}, contam: {} }
  for (const c of achOn(fight, 'duo')) {
    const n = fight.fighters.filter(isTeam).length
    if (n > 2) achFail(fight, c, `${n} personnages dans l'équipe`)
  }
}
function chFail(fight, id, why) {
  // un défi classique, et les succès qui suivent sa règle
  for (const c of (fight.ch || []).filter(x => chKey(x) === id && x.ok === null)) {
    if (c.ach) { achFail(fight, c, why); continue }
    c.ok = false
    fight.session.send('ChallengeResultMessage', { challengeId: c.id, success: false })
    journal(fight, `✗ Défi ${CHALLENGES[id]} échoué : ${why}`)
  }
}
const chOn = (fight, id) => (fight.ch || []).some(c => chKey(c) === id && c.ok === null)
function chWin(fight) {
  for (const c of fight.ch || []) if (c.ok === null) {
    if (c.id === 44 && fight.fighters.filter(isTeam).some(p => !fight.chs.killers[p.id])) { chFail(fight, 44, 'un personnage n\'a rien achevé'); continue }
    if (c.id === 42 && Object.values(fight.chs.turnKills || {}).some(n => n === 1)) { chFail(fight, 42, 'le dernier adversaire a été achevé seul'); continue }
    if (c.ach && c.rule.type === 'duo' && fight.round > c.rule.turns) { achFail(fight, c, `${fight.round} tours`); continue }
    if (c.ach && c.rule.type === 'chrono' && fight.round >= c.rule.turns) { achFail(fight, c, `${fight.round} tours`); continue }
    c.ok = true
    fight.session.send('ChallengeResultMessage', { challengeId: c.id, success: true })
    journal(fight, c.ach ? `✓ Succès ${chName(c)} réussi` : `✓ Défi ${CHALLENGES[c.id]} réussi`)
  }
}
// Ascension, comme le client (calculateMaxStageScore, getSelectedMalusScore) : 75 points, +100 par étage en Classique ou
// +150 en Cauchemar, +200 / +300 aux étages 50 et 100, points des défis réussis, -20 par mort dans l'équipe
const ASC_BASE = 75, ASC_DEATH = 20
function ascScore(fight) {
  const a = fight.ascension
  if (!a || !a.floor) return
  const floor = a.floor > 50 ? 150 : 100, end = a.floor === 50 ? 200 : a.floor === 100 ? 300 : 0
  const done = (a.challenges || []).filter(c => c.id && (fight.ch || []).some(x => x.id === c.id && x.ok === true))
  const open = (a.challenges || []).filter(c => !c.id).map(c => c.name)
  const pts = done.reduce((t, c) => t + (c.points || 0), 0), deaths = fight.teamDeaths || 0
  const max = ASC_BASE + floor + end + (a.challenges || []).reduce((t, c) => t + (c.points || 0), 0)
  const total = Math.max(0, ASC_BASE + floor + end + pts - ASC_DEATH * deaths)
  journal(fight, `★ Ascension, étage ${a.floor} : ${total} / ${max} points (base ${ASC_BASE}, étage ${floor}${end ? `, fin du mode ${end}` : ''}, défis ${pts}${deaths ? `, ${deaths} mort(s) -${ASC_DEATH * deaths}` : ''})`)
  if (open.length) journal(fight, `  à ajouter toi-même (défis non suivis) : ${open.join(', ')}`)
  return total
}
// début / fin de tour d'un personnage
function chTurnStart(fight, f) {
  if (!fight.ch || !fight.ch.length) return
  if (isFoe(f) && chOn(fight, 38) && fight.chs.blitz[f.id]) chFail(fight, 38, `${nameOf(f)} a joué après avoir été attaqué`)
  for (const c of achOn(fight, 'duo')) if (fight.round > c.rule.turns) achFail(fight, c, `plus de ${c.rule.turns} tours`)
  for (const c of achOn(fight, 'chrono')) if (fight.round >= c.rule.turns) achFail(fight, c, `${c.rule.turns} tours atteints`)
  for (const [id, n] of Object.entries(CH_CHRONO)) if (chOn(fight, Number(id)) && fight.round >= n) chFail(fight, Number(id), `${n} tours atteints`)
  const chs = fight.chs
  if (chOn(fight, 366)) for (const x of foesAlive(fight)) {
    const r = chs.hitRound[x.id]
    if (r && fight.round > r + 2) { chFail(fight, 366, `${nameOf(x)} attaqué au tour ${r} et encore en vie`); break }
  }
  if (!isTeam(f)) return
  f._chStart = f.cell; f._chMp = 0; chs.usedTurn = {}
  chs.turnKills = {}
  // Contamination : l'allié touché a 5 tours de jeu pour mourir
  if (chOn(fight, 47) && chs.contam[f.id] != null && ++chs.contam[f.id] > 5) chFail(fight, 47, `${nameOf(f)} est touché depuis 5 tours et toujours en vie`)
  if (chOn(fight, 34)) chPickTarget(fight)
  // Fossoyeur : Invocation de Chaferfu (373) disponible au début du tour = à lancer pendant ce tour
  // (relance de 11 - grade tours : 10 au grade 1, 5 au grade 6 ; pas de relance initiale)
  if (chOn(fight, 346) && (f.isPlayer || f.ally) && f.spells && f.spells[373]) {
    const last = (f.lastCast || {})[373]
    f._fossAvail = last === undefined || fight.round - last >= 11 - f.spells[373]
  } else f._fossAvail = false
  // Acapella (1.75) : Vocalises (13841) lancé chaque fois qu'il est disponible (relance du sort, f.cd compris)
  f._acapAvail = false
  if (chOn(fight, 479) && (f.isPlayer || f.ally) && f.spells && f.spells[13841]) {
    const spell = DATA.spells[13841], lvl = spell && DATA.levels[spell.spellLevels[Math.max(0, Math.min(spell.spellLevels.length, f.spells[13841]) - 1)]]
    f._acapAvail = !!lvl && !cooldownLeft(fight, f, 13841, lvl) && !((f.cd || {})[13841] > fight.round)
  }
}
// Imprévisible : une nouvelle cible à chaque tour d'un personnage (et quand la cible meurt)
function chPickTarget(fight) {
  const c = (fight.ch || []).find(c => c.id === 34 && c.ok === null)
  const foes = foesAlive(fight)
  if (!c || !foes.length) return
  c.target = foes[Math.floor(Math.random() * foes.length)].id
  sendChallenge(fight.session, c)
  journal(fight, `  Imprévisible : cible ${nameOf(byId(fight, c.target))}`)
}
function chTurnEnd(fight, f) {
  if (!fight.ch || !fight.ch.length || !isTeam(f) || !f.alive) return
  const near = team => fight.fighters.some(x => x.alive && x !== f && (team ? x.team === f.team : x.team !== f.team) && G.dist(x.cell, f.cell) === 1)
  if (chOn(fight, 1) && f._chMp !== 1) chFail(fight, 1, `${nameOf(f)} a utilisé ${f._chMp || 0} PM`)
  if (chOn(fight, 2) && f.cell !== f._chStart) chFail(fight, 2, `${nameOf(f)} n'a pas fini sur sa case de départ`)
  if (chOn(fight, 8) && f.mp > 0) chFail(fight, 8, `${nameOf(f)} n'a pas utilisé tous ses PM`)
  if (chOn(fight, 41) && f.ap > 0) chFail(fight, 41, `${nameOf(f)} n'a pas utilisé tous ses PA`)
  if (chOn(fight, 36) && !near(false)) chFail(fight, 36, `${nameOf(f)} n'est pas au contact d'un adversaire`)
  if (chOn(fight, 40) && near(false)) chFail(fight, 40, `${nameOf(f)} est au contact d'un adversaire`)
  if (chOn(fight, 37) && !near(true)) chFail(fight, 37, `${nameOf(f)} n'est pas à côté d'un allié`)
  if (chOn(fight, 39) && near(true)) chFail(fight, 39, `${nameOf(f)} est à côté d'un allié`)
  for (const c of achOn(fight, 'keepmp')) if (f.mp < 1) achFail(fight, c, `${nameOf(f)} a fini son tour sans PM`)
  if (chOn(fight, 368) && f.ap <= 0) chFail(fight, 368, `${nameOf(f)} a utilisé tous ses PA`)
  if (chOn(fight, 369) && f.mp < 1) chFail(fight, 369, `${nameOf(f)} a fini son tour sans PM`)
  if (chOn(fight, 42) && fight.chs.turnKills[f.id] === 1) chFail(fight, 42, `${nameOf(f)} n'a achevé qu'un adversaire ce tour`)
  if (chOn(fight, 479) && f._acapAvail && !fight.chs.usedTurn[`${f.id}:13841`]) chFail(fight, 479, `${nameOf(f)} n'a pas lancé Vocalises alors que le sort était disponible`)
  if (chOn(fight, 346) && f._fossAvail && !fight.chs.usedTurn[`${f.id}:373`]) chFail(fight, 346, `${nameOf(f)} n'a pas invoqué de Chaferfu alors que le sort était disponible`)
}
// effet lancé : tentative de téléportation (Planté dans le sol) ou de poussée (Statique), invocations comprises
const isArm = f => !!(f && f.monster && /^bras d[ée]moniaque/i.test(f.monster.name || ''))
function chEffect(fight, caster, id, targets) {
  if (!fight.ch || !fight.ch.length || !caster) return
  if (isArm(caster)) { const hit = targets.find(isTeam); if (hit) for (const c of achOn(fight, 'bras')) achFail(fight, c, `${nameOf(hit)} touché par ${nameOf(caster)}`) }
  const author = caster.summoner ? byId(fight, caster.summoner) || caster : caster
  if (!author || author.team !== TEAM_CHALLENGER) return
  if (CH_TP.has(id) && chOn(fight, 423)) chFail(fight, 423, `${nameOf(caster)} a tenté une téléportation`)
  if (CH_PUSH.has(id) && chOn(fight, 370) && targets.some(t => t !== caster)) chFail(fight, 370, `${nameOf(caster)} a tenté de pousser ou d'attirer`)
}
// tacle subi (Insaisissable)
function chTackled(fight, f) { if (fight.ch && isTeam(f) && chOn(fight, 373)) chFail(fight, 373, `${nameOf(f)} a été taclé`) }
// PV ou bouclier perdus par un personnage (Contamination)
function chHurt(fight, target) { if (fight.ch && isTeam(target) && chOn(fight, 47) && fight.chs.contam[target.id] == null) { fight.chs.contam[target.id] = 0; journal(fight, `  Contamination : ${nameOf(target)} est touché`) } }
function chMove(fight, f, cost) { if (fight.ch && isTeam(f)) f._chMp = (f._chMp || 0) + cost }
function chCast(fight, f, spellId) {
  if (!fight.ch || !fight.ch.length || !isTeam(f)) return
  const k = `${f.id}:${spellId}`
  if (chOn(fight, 5) && fight.chs.usedFight[k]) chFail(fight, 5, `${nameOf(f)} a relancé la même action`)
  if (chOn(fight, 6) && fight.chs.usedTurn[k]) chFail(fight, 6, `${nameOf(f)} a relancé la même action ce tour`)
  if (chOn(fight, 11) && spellId === 0) chFail(fight, 11, `${nameOf(f)} a utilisé son arme`)
  fight.chs.usedFight[k] = fight.chs.usedTurn[k] = true
}
function chDamage(fight, source, target, loss, effectId) {
  if (!fight.ch || !fight.ch.length || loss <= 0) return
  const author = source && source.summoner ? byId(fight, source.summoner) || source : source
  if (isTeam(target) && isFoe(source) && G.dist(source.cell, target.cell) <= 1 && chOn(fight, 17)) chFail(fight, 17, `${nameOf(target)} a perdu des PV en mêlée`)
  if (isTeam(target) && isArm(source)) for (const c of achOn(fight, 'bras')) achFail(fight, c, `${nameOf(target)} touché par ${nameOf(source)}`)
  if (!(author && author.team === TEAM_CHALLENGER && isFoe(target))) return
  if (chOn(fight, 19) && ELEMENT[effectId]) chFail(fight, 19, `${nameOf(target)} a subi des dégâts directs`)
  const ctx = fight._ctx || {}
  if (chOn(fight, 393)) {
    const why = source.summoner ? `attaque de ${nameOf(source)}` : ctx.trap ? 'piège' : ctx.glyph ? 'glyphe' : ctx.phase ? 'dommages de début ou de fin de tour' :
      effectId === 80 ? 'dommages de collision' : fight._reflecting ? 'renvoi de dommages' : null
    if (why) chFail(fight, 393, `${nameOf(target)} a subi des dégâts indirects (${why})`)
  }
  if (chOn(fight, 389) && ELEMENT[effectId]) {
    const el = ELEMENT[effectId][0]
    if (fight.chs.lastEl[author.id] === el) chFail(fight, 389, `${nameOf(author)} a frappé deux fois de suite en ${el}`)
    fight.chs.lastEl[author.id] = el
  }
  if (chOn(fight, 34)) {
    const c = (fight.ch || []).find(c => c.id === 34)
    if (c && c.target && c.target !== target.id) chFail(fight, 34, `${nameOf(target)} attaqué au lieu de ${nameOf(byId(fight, c.target))}`)
  }
  if (!fight.chs.hitRound[target.id]) fight.chs.hitRound[target.id] = fight.round
  if (chOn(fight, 20) && ELEMENT[effectId]) {
    const el = ELEMENT[effectId][0]
    if (fight.chs.element && fight.chs.element !== el) chFail(fight, 20, 'un autre élément a été utilisé')
    fight.chs.element = fight.chs.element || el
  }
  if (chOn(fight, 31)) {
    const a = fight.chs.attacked && byId(fight, fight.chs.attacked)
    if (a && a.alive && a !== target) chFail(fight, 31, `${nameOf(target)} attaqué avant d'avoir achevé ${nameOf(a)}`)
    fight.chs.attacked = target.id
  }
  if (chOn(fight, 45)) {
    const first = fight.chs.attackedBy[target.id]
    if (first && first !== author.id) chFail(fight, 45, `${nameOf(target)} attaqué par deux personnages`)
    fight.chs.attackedBy[target.id] = first || author.id
  }
  fight.chs.blitz[target.id] = 1
}
function chHeal(fight, source, target, gain) {
  if (!fight.ch || !fight.ch.length || gain <= 0) return
  if (chOn(fight, 18) && source && source.team === TEAM_CHALLENGER) chFail(fight, 18, `${nameOf(source)} a soigné`)
  if (chOn(fight, 43) && isTeam(target) && fight.timeline[fight.turn] === target) chFail(fight, 43, `${nameOf(target)} a été soigné pendant son tour`)
}
function chRemoval(fight, caster, t, k) {
  if (!fight.ch || !fight.ch.length || !caster || caster.team !== TEAM_CHALLENGER || !isFoe(t)) return
  if (k === 'mp' && chOn(fight, 21)) chFail(fight, 21, 'des PM ont été retirés')
  if (k === 'ap' && chOn(fight, 22)) chFail(fight, 22, 'des PA ont été retirés')
  if (k === 'range' && chOn(fight, 23)) chFail(fight, 23, 'de la portée a été retirée')
  if (k !== 'ap') for (const c of achOn(fight, 'liberte')) achFail(fight, c, k === 'mp' ? 'des PM ont été retirés' : 'de la portée a été retirée')
}
function chKill(fight, source, target) {
  if (!fight.ch || !fight.ch.length) return
  if (isTeam(target) && chOn(fight, 33)) chFail(fight, 33, `${nameOf(target)} est mort`)
  if (!isFoe(target) || target.summoner) return
  const author = source && source.summoner ? byId(fight, source.summoner) || source : source
  if (author && author.team === TEAM_CHALLENGER) fight.chs.killers[author.id] = 1
  if (chOn(fight, 34) && (fight.ch.find(c => c.id === 34) || {}).target === target.id) chPickTarget(fight)
  if (chOn(fight, 30) && author && author.team === TEAM_CHALLENGER) {
    const min = Math.min(...fight.fighters.filter(isTeam).map(levelOf))
    if (levelOf(author) > min) chFail(fight, 30, `${nameOf(target)} achevé par ${nameOf(author)}, qui n'est pas le plus petit niveau`)
  }
  if (chOn(fight, 42) && author && isTeam(author)) {
    const cur = fight.timeline[fight.turn], playing = cur && (cur === author || cur.summoner === author.id)
    if (playing) {
      const n = fight.chs.turnKills[author.id] = (fight.chs.turnKills[author.id] || 0) + 1
      if (n > 2) chFail(fight, 42, `${nameOf(author)} a achevé plus de deux adversaires ce tour`)
    }
  }
  const others = foesAlive(fight).filter(x => x !== target)
  const lvl = x => x.monster ? x.monster.level : 0
  if (chOn(fight, 10) && others.some(x => lvl(x) < lvl(target))) chFail(fight, 10, `${nameOf(target)} achevé avant un adversaire de plus petit niveau`)
  if (chOn(fight, 25) && others.some(x => lvl(x) > lvl(target))) chFail(fight, 25, `${nameOf(target)} achevé avant un adversaire de plus haut niveau`)
  if (chOn(fight, 9) && !fight._weaponHit) chFail(fight, 9, `${nameOf(target)} n'a pas été achevé à l'arme`)
  const named = c => plain(nameOf(target)) === plain(c.rule.monster)
  for (const c of achOn(fight, 'first')) {
    if (named(c) && fight.chs.foeKills) achFail(fight, c, `${nameOf(target)} n'est pas tombé en premier`)
    else if (!named(c) && foesAlive(fight).some(x => x !== target && plain(nameOf(x)) === plain(c.rule.monster))) achFail(fight, c, `${nameOf(target)} achevé avant ${c.rule.monster}`)
  }
  for (const c of achOn(fight, 'last')) if (named(c) && others.length) achFail(fight, c, `${nameOf(target)} achevé avant les autres`)
  fight.chs.foeKills = (fight.chs.foeKills || 0) + 1
  const c3 = (fight.ch || []).find(c => c.id === 3), c4 = (fight.ch || []).find(c => c.id === 4)
  if (c3 && chOn(fight, 3) && target.id !== c3.target && byId(fight, c3.target)?.alive) chFail(fight, 3, `${nameOf(target)} tué avant la cible désignée`)
  if (c4 && chOn(fight, 4) && target.id === c4.target && others.length) chFail(fight, 4, 'la cible désignée est morte trop tôt')
}

// =================================================================== SAUVEGARDES D'ÉTAT (façon TAS)
// Un instantané contient tout l'état du combat ; il est pris au début de chaque tour et après chaque action du joueur,
// et peut être rechargé à tout moment (même après la fin du combat) pour rejouer la suite autrement.
const MAX_STATES = 400
let nextStateId = 1
const nameOf = f => f.isPlayer ? f.character.name : (f.monster && f.monster.name) || 'Monstre'

function stateOf(fight) {
  return {
    mapId: fight.mapId, terrain: fight.labTerrain || {}, turnTime: fight.turnTime, group: fight.group, cells: fight.cells,
    round: fight.round, turn: fight.turn, elapsed: Date.now() - fight.started, summonCount: fight.summonCount || 0, log: (fight.log || []).slice(-150),
    ch: fight.ch || [], chs: fight.chs || null, deaths: fight.deaths || [], teamDeaths: fight.teamDeaths || 0, ascension: fight.ascension || null,
    marks: fight.marks || [], auras: fight.auras || {}, timeline: fight.timeline.map(f => f.id),
    fighters: fight.fighters.map(f => ({ ...f, _spells: undefined, character: f.ally ? f.character : undefined, charId: f.isPlayer && !f.ally ? f.character.id : undefined })),
  }
}
function snapshot(fight, label, kind = 'manuel') {
  const s = fight.session
  const state = stateOf(fight)
  const cur = fight.timeline[fight.turn]
  s.labStates = s.labStates || []
  s.labStateSeq = Math.max(s.labStateSeq || 0, nextStateId++, ...(s.labStates.length ? [s.labStates[s.labStates.length - 1].id] : [])) + 1
  const snap = { id: s.labStateSeq, parent: s.labHead || null, label, kind, at: Date.now(), round: fight.round, scenario: fight.labName || '',
    current: cur ? nameOf(cur) : '', state: JSON.parse(JSON.stringify(state)),
    life: fight.fighters.filter(f => f.alive && !f.summoner).map(f => ({ name: nameOf(f), team: f.team, life: f.life, maxLife: f.maxLife })) }
  s.labStates = s.labStates || []
  s.labStates.push(snap)
  s.labHead = snap.id
  trimStates(s.labStates, MAX_STATES)
  return snap
}
// au-delà de la limite, on retire les plus anciens états non épinglés (les épinglés : sauvegardes et déroulés gardés)
function trimStates(list, max) {
  let extra = list.length - max
  for (let i = 0; i < list.length && extra > 0;) { if (!list[i].pinned) { list.splice(i, 1); extra-- } else i++ }
}
exports.trimStates = trimStates

// Banc d'essai de l'IA (comparaison avec des vidéos réelles) : rejoue n fois le tour d'un monstre depuis l'état du combat
// en cours (ou d'un état sauvegardé), dans une copie sans client ; place = {id: case}, life = {id: PV} ajustent la copie.
// Renvoie, par essai, la case d'arrivée et les lignes du journal du tour, puis le décompte des issues.
exports.labAiTry = async function (s, { id, n = 10, place = {}, life = {}, state } = {}) {
  await loadData()
  const snap = state ? (s.labStates || []).find(x => x.id === Number(state)) : null
  const src = snap ? snap.state : s.fight && stateOf(s.fight)
  if (!src) return { error: 'Aucun combat ni état.' }
  const json = JSON.stringify(src), base = await G.getMap(src.mapId), runs = []
  for (let i = 0; i < Math.min(50, n); i++) {
    const st = JSON.parse(json)
    const stub = { send() {}, character: JSON.parse(JSON.stringify(s.character || {})), labStates: [] }
    const fight = { id: -1 - i, sandbox: true, mapId: st.mapId, map: G.applyTerrain(base, st.terrain), group: st.group, session: stub,
      phase: 'fighting', lab: true, labTerrain: st.terrain, turnTime: 0, started: Date.now() - st.elapsed, round: st.round, turn: st.turn,
      marks: st.marks, cells: st.cells, summonCount: st.summonCount, log: [], ch: st.ch || [], deaths: st.deaths || [],
      chs: st.chs ? { hitRound: {}, lastEl: {}, turnKills: {}, contam: {}, ...st.chs } : null, teamDeaths: st.teamDeaths || 0, ascension: st.ascension || null, auras: st.auras || {} }
    fight.fighters = st.fighters.map(f => f.charId !== undefined ? { ...f, character: stub.character } : f)
    fight.timeline = st.timeline.map(x => fight.fighters.find(f => f.id === x))
    stub.fight = fight
    for (const [k, c] of Object.entries(place)) { const x = byId(fight, Number(k)); if (x) x.cell = Number(c) }
    for (const [k, v] of Object.entries(life)) { const x = byId(fight, Number(k)); if (x) x.life = Math.min(x.maxLife, Number(v)) }
    const m = byId(fight, Number(id))
    if (!m || !m.alive) return { error: 'Combattant introuvable ou mort.' }
    fight.turn = fight.timeline.indexOf(m)
    const from = m.cell
    FAST++
    try {
      await startTurn(fight, m)
      if (fight.phase === 'fighting' && m.alive && !m.isPlayer && !m.controllable && fight.timeline[fight.turn] === m) await monsterTurn(fight, m)
    } catch (e) { runs.push({ error: String(e.stack || e).slice(0, 300) }); continue } finally { FAST-- }
    runs.push({ from, to: m.cell, life: m.life, log: fight.log.map(l => l.t).filter(t => !/^— Tour/.test(t)),
      others: fight.fighters.filter(x => x !== m).map(x => [x.id, x.alive ? x.cell : 'mort', x.life]) })
  }
  const tally = {}
  for (const r of runs) if (!r.error) { const k = r.to + ' | ' + r.log.filter(t => / lance /.test(t)).map(t => t.replace(/^.* lance /, '')).join(', '); tally[k] = (tally[k] || 0) + 1 }
  return { tally, runs }
}
exports.snapshot = (s, label) => s.fight && s.fight.phase === 'fighting' ? snapshot(s.fight, label || `Tour ${s.fight.round} : sauvegarde manuelle`, 'manuel') : null

// Recharge un instantané : le combat en cours est abandonné sans écran de fin, puis le client est remis dans le combat
// reprise : le client reçoit les tours restants, pas la durée d'origine (sinon il garde l'effet trop longtemps :
// Dernier Souffle lancé au tour 3, état du tour 4 rechargé, PV max encore réduits au tour 5)
const leftMsg = b => b.msg.effect && b.msg.effect.turnDuration > 0 && b.turns > 0 && b.turns < 500
  ? { ...b.msg, effect: { ...b.msg.effect, turnDuration: b.turns } } : b.msg
exports._leftMsg = leftMsg
exports.restore = async function (s, snap) {
  s.labHead = snap.id // la suite du combat repart de cet état (les essais abandonnés deviennent des branches mortes)
  const old = s.fight
  if (old) { old.phase = 'ended'; clearTimeout(old.timer); clearTimeout(old.readyTimer) }
  await loadData()
  const st = JSON.parse(JSON.stringify(snap.state))
  const base = await G.getMap(st.mapId)
  const fight = { id: nextFightId++, mapId: st.mapId, map: G.applyTerrain(base, st.terrain), group: st.group, session: s,
    phase: 'fighting', lab: true, labTerrain: st.terrain, labName: snap.scenario, turnTime: st.turnTime, started: Date.now() - st.elapsed,
    round: st.round, turn: st.turn, timer: null, waitingReady: false, marks: st.marks, cells: st.cells, summonCount: st.summonCount }
  fight.fighters = st.fighters.map(f => f.charId !== undefined ? { ...f, character: s.character } : f)
  fight.log = (st.log || []).slice()
  fight.ch = st.ch || []; fight.chs = st.chs ? { hitRound: {}, lastEl: {}, turnKills: {}, contam: {}, ...st.chs } : null; fight.deaths = st.deaths || []
  fight.teamDeaths = st.teamDeaths || 0; fight.ascension = st.ascension || null
  fight.auras = st.auras || {}
  s.labLog = fight.log
  journal(fight, `— Rechargement : ${snap.label} —`)
  // état ancien : les sorts ajoutés depuis (sorts communs…) rejoignent la barre du personnage
  { const me = fight.fighters.find(f => f.isPlayer && !f.ally); if (me && s.character.spells) me.spells = { ...s.character.spells, ...(me.spells || {}) } }
  // état ancien : bonus d'invocations de l'équipement, pas encore retenu
  for (const f of fight.fighters) if (f.isPlayer && f.character && f.carac && f.carac.summons === undefined) f.carac.summons = (await characterFighter(f.character, f.cell)).carac.summons
  fight.timeline = st.timeline.map(id => fight.fighters.find(f => f.id === id))
  s.fight = fight
  // état d'avant Allumage : les bombes vivantes le reçoivent (palier de combo au début de leur tour)
  // (messages retenus : le client reçoit le buff avec les autres effets de la reprise)
  for (const b of fight.fighters) if (b.alive && b.monster && ROGUE_BOMBS.has(b.monster.id) && !(b.buffs || []).some(x => x.spellId === 8403)) {
    const send = s.send; s.send = () => {}
    try { castSub(fight, b, b.cell, 8403, 1) } finally { s.send = send } }
  const p = playerOf(fight)
  // le client remet PA et PM au maximum à la fin d'un tour, le serveur au début du suivant : un état pris pendant le tour d'un
  // autre gardait les PA déjà dépensés, et le personnage commençait son tour à 0 PA à l'écran
  for (const f of fight.fighters) if (f !== fight.timeline[fight.turn]) { f.ap = Math.max(0, f.maxAp); f.mp = Math.max(0, f.maxMp) }

  // le client repart d'un contexte de combat neuf, reçoit tous les combattants puis l'état (buffs, glyphes, tour)
  s.send('GameContextDestroyMessage')
  s.send('GameContextCreateMessage', { context: 2 })
  s.send('GameFightStartingMessage', { fightType: FIGHT_TYPE_PVM, attackerId: p.id, defenderId: fight.group.id, containsBoss: false })
  s.send('GameFightJoinMessage', { isTeamPhase: false, canBeCancelled: false, canSayReady: false, isFightStarted: true,
    timeMaxBeforeFightStart: 0, timeLeftBeforeFight: 0, waitTimeForPlacement: 0, fightStartTime: fight.started,
    fightType: FIGHT_TYPE_PVM, isSpectator: false })
  for (const f of fight.fighters) s.send('GameFightShowFighterMessage', { informations: fighterInfos(f) })
  const effects = fight.fighters.flatMap(f => (f.buffs || []).filter(b => b.msg).map(b => G.T('FightDispellableEffectExtendedInformations', leftMsg(b))))
  const cooldowns = []
  for (const [spellId, last] of Object.entries(p.lastCast || {})) {
    const sp = DATA.spells[spellId], lvl = sp && DATA.levels[sp.spellLevels[Math.max(0, Math.min(sp.spellLevels.length, p.spells[spellId] || 1) - 1)]]
    const left = lvl && lvl.minCastInterval ? lvl.minCastInterval - (fight.round - last) : 0
    if (left > 0) cooldowns.push(G.T('GameFightSpellCooldown', { spellId: Number(spellId), cooldown: left }))
  }
  s.send('GameFightResumeMessage', { effects, marks: [...fight.marks.flatMap(m => m.msgs || (m.msg ? [m.msg] : [])), ...Object.values(fight.auras || {}).map(a => auraMsg(fight, a))], gameTurn: fight.round,
    fightStart: Math.floor(fight.started / 1000), idols: [], spellCooldowns: cooldowns, spellCasts: [], slavesInfo: [],
    summonCount: fight.fighters.filter(f => f.alive && f.summoner === p.id && usesSlot(f)).length,
    bombCount: fight.fighters.filter(f => f.alive && f.summoner === p.id && f.monster && DATA.bombs[f.monster.id]).length })
  s.send('GameFightTurnListMessage', turnList(fight))
  s.send('GameFightSynchronizeMessage', { fighters: fight.fighters.map(fighterInfos) })
  // caractéristiques du personnage à l'instant sauvegardé (PV, PA/PM restants)
  for (const c of fight.ch || []) {
    sendChallenge(s, c, true)
  }
  for (const f of fight.fighters.filter(f => f.alive && (f.buffs || []).some(b => b.kind === 'invisible')))
    s.send('GameActionFightInvisibilityMessage', { actionId: 150, sourceId: f.id, targetId: f.id, state: 1 })
  const cur0 = fight.timeline[fight.turn]
  for (const a of fight.fighters.filter(f => (f.ally || f.controllable) && f.alive && f !== cur0)) await slaveSwitch(fight, a)
  if (cur0 && (cur0.ally || cur0.controllable) && cur0.alive) await slaveSwitch(fight, cur0)
  const stats = (await G.statsMessage(s.character)).stats
  // le rechargement passe par le mode hors combat, où le client lance sa régénération de PV (cœur) : on l'arrête
  s.send('LifePointsRegenEndMessage', { characterId: p.id, lifePoints: p.life, maxLifePoints: p.maxLife, effectiveMaxLifePoints: p.maxLife, lifePointsGained: 0 })
  s.send('CharacterStatsListMessage', { stats: { ...stats, lifePoints: p.life, maxLifePoints: p.maxLife, effectiveMaxLifePoints: p.maxLife,
    actionPointsCurrent: p.ap, movementPointsCurrent: p.mp } })
  const cur = fight.timeline[fight.turn]
  if (!cur || !cur.alive || isStatic(cur)) return nextTurn(fight) // état d'avant le 28 décembre 2026 : début du tour d'une bombe
  // le client doit d'abord finir de monter la scène de combat, sinon il ignore la reprise du tour
  await new Promise(r => setTimeout(r, 1500))
  if (s.fight !== fight || fight.phase !== 'fighting') return
  s.send('GameFightTurnResumeMessage', { id: cur.id, ...turnClock(fight), remainingTime: fight.turnTime > 0 ? fight.turnTime / 100 : 0 })
  if (cur === p) await mainBar(fight) // les bascules sur les alliés ont laissé la barre d'un allié
  playTurn(fight, cur)
  G.log(`état rechargé : ${snap.label}`)
}
exports._monsterTurn = monsterTurn // tests
exports._aiProfile = (fight, f) => monsterSpells(f).then(sp => aiProfile(fight, f, sp)) // tests
exports._startLifeOf = startLifeOf
exports._zoneCells = zoneCells
exports._updateWalls = updateWalls
exports._glyphsAtTurnStart = glyphsAtTurnStart
exports._moveFighter = moveFighter
exports._endTurn = endTurn
exports._pushTarget = pushTarget
exports._applyEffect = applyEffect
exports._explodeBomb = explodeBomb
exports._trigMatches = trigMatches
exports._mirrorImages = mirrorImages
exports._tickMarks = tickMarks
exports._scriptParams = scriptParams
exports._turnList = turnList
exports._monsterStats = monsterStats
exports._castSub = castSub
exports._zoneEfficiency = zoneEfficiency
exports._fireTriggers = fireTriggers
exports._nextTurn = nextTurn
exports._startTurn = startTurn
exports._startOfTurn = (fight, f) => triggerTurnStart(fight, f)
exports._canCast = canCast
exports._delayedEffects = delayedEffects
exports._gainLife = gainLife
exports._loseLife = loseLife
exports._removePoints = removePoints
exports._teleport = teleport
exports._targetsFor = targetsFor
exports._spellPushDir = spellPushDir
exports._updateAuras = (...a) => updateAuras(...a)
exports._boss = { bossStart, bossTurnStart, bossOnHit, pushTarget, kill, loseLife, hasState, removeState, rotateCell }
exports._ch = { chStart, chTurnStart, chTurnEnd, chWin, chKill, chRemoval, tackle, ascScore, walkPath }
exports._auraTurnStart = (fight, f) => auraTurnStart(fight, f)
exports._castInitialSpells = fight => castInitialSpells(fight)
