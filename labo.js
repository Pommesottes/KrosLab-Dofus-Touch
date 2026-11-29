// Labo de combat — API utilisée par la page /labo
// Cartes, monstres, scénarios (sauvegardés dans save/labo/) et lancement d'un combat dans le client ouvert.
'use strict'
const fs = require('fs')
const path = require('path')

let X = null // { getGame, sessions, getClass, loadMapFile, log, ROOT, assetsVersion }
exports.init = x => { X = x }

const DIR = () => path.join(X.ROOT, 'save', 'labo')
const ACTIVE = () => path.join(DIR(), '_terrain_actif.json')

const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const slug = s => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'scenario'
const fail = (error, status = 400) => ({ error, status })

// ------------------------------------------------------------------ terrain actif (carte servie retouchée au client)
let active = null
function loadActive() {
  if (active) return active
  try { active = JSON.parse(fs.readFileSync(ACTIVE(), 'utf8')) } catch { active = { mapId: 0, terrain: {} } }
  return active
}
function setActive(mapId, terrain) {
  active = { mapId, terrain: terrain || {} }
  fs.mkdirSync(DIR(), { recursive: true })
  fs.writeFileSync(ACTIVE(), JSON.stringify(active))
}
exports.patchMap = function (mapId, buf) {
  const a = loadActive()
  if (a.mapId !== mapId || !Object.keys(a.terrain).length) return null
  try { return Buffer.from(JSON.stringify(X.getGame().applyTerrain(JSON.parse(buf), a.terrain))) } catch { return null }
}

// ------------------------------------------------------------------ données
async function mapLabel(id) {
  const [pos, subs, areas] = await Promise.all([X.getClass('MapPositions'), X.getClass('SubAreas'), X.getClass('Areas')])
  const p = pos[id]
  if (!p) return null
  const sa = subs[p.subAreaId] || {}
  return { id: Number(id), x: p.posX, y: p.posY, outdoor: !!p.outdoor, subArea: sa.nameId || '', area: (areas[sa.areaId] || {}).nameId || '' }
}

// Recherche : « 5,-18 » (coordonnées), un identifiant de carte, ou un nom de zone
async function searchMaps(q, offset) {
  const pos = await X.getClass('MapPositions')
  const subs = await X.getClass('SubAreas')
  q = String(q || '').trim()
  let ids = []
  const xy = /^(-?\d+)\s*[,; ]\s*(-?\d+)$/.exec(q)
  const best = (a, b) => (b.outdoor - a.outdoor) || (b.hasPriorityOnWorldmap - a.hasPriorityOnWorldmap) || ((a.worldMap === 1 ? 0 : 1) - (b.worldMap === 1 ? 0 : 1))
  if (xy) ids = Object.values(pos).filter(p => p.posX === +xy[1] && p.posY === +xy[2]).sort(best).map(p => p.id)
  else if (/^\d{4,}$/.test(q)) ids = pos[q] ? [Number(q)] : []
  else if (q.length >= 2) {
    const n = norm(q)
    const hit = new Set(Object.values(subs).filter(s => norm(s.nameId).includes(n)).map(s => s.id))
    ids = Object.values(pos).filter(p => hit.has(p.subAreaId)).sort(best).map(p => p.id)
  } else {
    // sans recherche : quelques terrains d'entraînement connus autour d'Astrub, puis toutes les cartes par zone
    const first = [148376581, 149946372, 149946883, 149947909, 148374531, 88082704, 68552706]
    const zone = p => (subs[p.subAreaId] || {}).nameId || ''
    const rest = Object.values(pos).filter(p => !first.includes(p.id) && zone(p)).sort((a, b) => zone(a).localeCompare(zone(b)) || a.posX - b.posX || a.posY - b.posY || best(a, b))
    ids = [...first, ...rest.map(p => p.id)]
  }
  const out = []
  const v = await X.assetsVersion()
  const off = Math.max(0, Number(offset) || 0)
  for (const id of ids.slice(off, off + 60)) { const l = await mapLabel(id); if (l) out.push({ ...l, background: `/assets/${v}/backgrounds/${id}.jpg` }) }
  return out
}

async function mapDetail(id) {
  const label = await mapLabel(id)
  if (!label) return fail('Carte inconnue.', 404)
  let map
  try { map = await X.loadMapFile(id) } catch (e) { return fail(`Carte ${id} indisponible (${e.message}).`, 404) }
  const v = await X.assetsVersion()
  return {
    ...label,
    background: `/assets/${v}/backgrounds/${id}.jpg`,
    // m : marchable en combat ; v : laisse passer la ligne de vue
    cells: map.cells.map(c => ({ m: (c.l & 5) === 1 ? 1 : 0, v: (c.l & 2) ? 1 : 0 })),
    // cases de placement du jeu : rouges pour l'équipe du joueur, bleues pour les monstres (bits 8 et 16 de la case)
    red: map.cells.map((c, i) => c.l & 8 ? i : -1).filter(i => i >= 0),
    blue: map.cells.map((c, i) => c.l & 16 ? i : -1).filter(i => i >= 0),
  }
}

// monstres hors du jeu classique, d'après leur super-race ; le Comte Harebourg 4468 est un monstre de quête du Dédale (race 269)
const ORIGIN_SUPER = { 27: 'ascension', 45: 'raid', 51: 'dedale', 53: 'dedale', 55: 'test', 57: 'dedale' }
const originOf = (m, races) => m.race === 269 ? 'dedale' : m.race === 148 ? 'ascension' : ORIGIN_SUPER[(races[m.race] || {}).superRaceId] || null

// d'où viennent les caractéristiques d'un monstre : exact, nom, niveau (DofusDB) ; sinon estimées
let statRows = null
const statSource = id => {
  if (!statRows) {
    try { statRows = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'donnees', 'stats_monstres.json'), 'utf8')).monstres } catch (e) { statRows = {} }
    try { // recalage Papycha (fight.js, statTable) : seulement là où DofusDB n'est pas exact
      const pap = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'donnees', 'stats_papycha.json'), 'utf8')).monstres
      for (const id of Object.keys(pap)) if ((statRows[id] || {}).s !== 'exact') statRows[id] = { s: 'papycha' }
    } catch (e) {}
  }
  return (statRows[id] || {}).s || 'estimee'
}

async function searchMonsters(q) {
  const all = await X.getClass('Monsters')
  const races = await X.getClass('MonsterRaces').catch(() => ({}))
  const n = norm(q)
  const list = Object.values(all).filter(m => (m.grades || []).length && m.nameId && (!n || norm(m.nameId).includes(n)))
  // les noms qui commencent par la recherche d'abord, puis les classiques, puis les monstres « normaux »
  list.sort((a, b) => (norm(b.nameId).startsWith(n) - norm(a.nameId).startsWith(n)) ||
    (!originOf(b, races) - !originOf(a, races)) ||
    ((b.isVisibleInBestiary !== false) - (a.isVisibleInBestiary !== false)) || a.grades[0].level - b.grades[0].level)
  const v = await X.assetsVersion()
  return list.slice(0, 40).map(m => ({
    id: m.id, name: m.nameId, race: (races[m.race] || {}).nameId || '', boss: !!m.isBoss, origin: originOf(m, races), stats: statSource(m.id),
    grades: m.grades.map(g => ({ grade: g.grade, level: g.level, life: g.lifePoints, ap: g.actionPoints, mp: g.movementPoints })),
    image: `/assets/${v}/gfx/monsters/${m.id}.png`,
  }))
}

// préconfigurations de donjon : salle du boss et monstres présents (donnees/presets_donjons.json, d'après Papycha)
let presetRows = null
async function listPresets(q) {
  if (!presetRows) { try { presetRows = JSON.parse(fs.readFileSync(path.join(__dirname, 'donnees', 'presets_donjons.json'), 'utf8')).presets } catch { presetRows = [] } }
  const all = await X.getClass('Monsters')
  const races = await X.getClass('MonsterRaces').catch(() => ({}))
  const v = await X.assetsVersion()
  const dungeons = await X.getClass('Dungeons').catch(() => ({}))
  const n = norm(q)
  // catégorie : type de donjon des données (1 donjon, 4 tanière, 2 raid, 5 Dédale), sinon origine du boss, sinon donjon classique
  const kindOf = p => {
    if (p.kind) return p.kind // fixée par 4_corrections.js (salles sans donjon dans les données)
    const t = (dungeons[p.dungeon] || {}).dungeonType
    if (t === 4) return 'taniere'
    if (t === 2) return 'raid'
    if (t === 5) return 'dedale'
    // donjon ordinaire (type 1), même si ses monstres viennent de l'île de l'Ascension (Pyramide du Roi Skaille)
    if (t === 1) return 'donjon'
    const o = p.monsters.map(id => all[id]).filter(m => m && m.isBoss).map(m => originOf(m, races)).find(Boolean)
    return o && o !== 'test' ? o : 'donjon'
  }
  return presetRows.filter(p => !n || norm(p.name).includes(n) || p.monsters.some(id => all[id] && norm(all[id].nameId).includes(n))).map(p => ({
    id: p.id, name: p.name, level: p.level, mapId: p.mapId, kind: kindOf(p), source: p.source === 'données' ? 'données' : p.source === 'vérifié en jeu' ? 'vérifié' : 'papycha',
    monsters: p.monsters.map(id => all[id]).filter(m => m && (m.grades || []).length).map(m => ({
      id: m.id, name: m.nameId, boss: !!m.isBoss, origin: originOf(m, races), stats: statSource(m.id),
      grades: m.grades.map(g => ({ grade: g.grade, level: g.level, life: g.lifePoints, ap: g.actionPoints, mp: g.movementPoints })),
      image: `/assets/${v}/gfx/monsters/${m.id}.png` })),
  }))
}

// succès de donjon possibles pour ces monstres : défis de la catégorie 3 dont le nom cite l'un d'eux
async function listAchievements(ids) {
  const want = String(ids || '').split(',').map(Number).filter(Boolean)
  if (!want.length) return []
  const [all, mons] = await Promise.all([X.getClass('Challenge').catch(() => ({})), X.getClass('Monsters')])
  const names = [...new Set(want.map(id => mons[id] && norm(mons[id].nameId)).filter(n => n && n.length > 3))]
  const rule = require('./fight').achievementRule
  // « Harebourg et Klime » : chaque boss cité doit être dans le scénario ; sinon le nom avant la parenthèse
  const has = part => names.some(n => n.includes(norm(part)))
  const fits = c => { const name = String(c.nameId).replace(/\s*\([^)]*\)\s*$/, ''); return / et /.test(name) ? name.split(' et ').every(has) : has(name) }
  return Object.values(all).filter(c => c.categoryId === 3 && fits(c))
    .map(c => { const r = rule(c); return { id: c.id, name: c.nameId, desc: String(c.descriptionId || ''), rule: r ? r.text : null } })
    .sort((a, b) => a.name.localeCompare(b.name))
}

async function listBreeds() {
  const breeds = await X.getClass('Breeds')
  return Object.values(breeds).filter(b => b.id > 0 && b.id < 50 && b.shortNameId).sort((a, b) => a.sortIndex - b.sortIndex || a.id - b.id)
    .map(b => ({ id: b.id, name: b.shortNameId }))
}

// ------------------------------------------------------------------ session de jeu
function currentSession() {
  return [...X.sessions].filter(s => s.character && s.mode === 'game').sort((a, b) => b.openedAt - a.openedAt)[0] || null
}
async function status() {
  const s = currentSession()
  if (!s) return { connected: false }
  const c = s.character
  const breeds = await X.getClass('Breeds')
  return { connected: true, character: { name: c.name, level: c.level, breed: (breeds[c.breed] || {}).shortNameId || '' },
    inFight: !!s.fight, last: s.labLast || null }
}

// ------------------------------------------------------------------ scénarios
function listScenarios() {
  fs.mkdirSync(DIR(), { recursive: true })
  return fs.readdirSync(DIR()).filter(f => f.endsWith('.json') && !f.startsWith('_')).map(f => {
    try { const s = JSON.parse(fs.readFileSync(path.join(DIR(), f), 'utf8')); return { id: f.slice(0, -5), name: s.name, mapId: s.mapId, monsters: s.monsters.length, savedAt: s.savedAt } } catch { return null }
  }).filter(Boolean).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
}
function validate(sc) {
  if (!sc || !sc.mapId) return 'Choisis une carte.'
  if (!Array.isArray(sc.playerCells) || !sc.playerCells.length) return 'Place ton personnage sur la carte.'
  if (!Array.isArray(sc.monsters) || !sc.monsters.length) return 'Ajoute au moins un monstre.'
  const unplaced = sc.monsters.filter(m => m.cell == null).length
  if (unplaced) return `${unplaced} monstre(s) à placer sur la carte.`
  const allies = sc.allies || []
  const unplacedAllies = allies.filter(a => a.cell == null).length
  if (unplacedAllies) return `${unplacedAllies} allié(s) à placer sur la carte.`
  const cells = [sc.playerCells[0], ...allies.map(a => a.cell), ...sc.monsters.map(m => m.cell)]
  if (new Set(cells).size !== cells.length) return 'Deux combattants sont sur la même case.'
  return null
}
// caractéristiques et équipement d'un membre : { level?, base: {force…}, scroll: {…}, items: { position: gid } }
const CARACS = ['vitality', 'wisdom', 'strength', 'intelligence', 'chance', 'agility']
function build(m) {
  const num = (v, max) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)))
  const out = { base: {}, scroll: {}, items: {} }
  for (const k of CARACS) { if (num((m.base || {})[k], 5000)) out.base[k] = num(m.base[k], 5000); if (num((m.scroll || {})[k], 150)) out.scroll[k] = num(m.scroll[k], 150) }
  for (const [pos, x] of Object.entries(m.items || {})) {
    if (!SLOTS.some(s => s.pos === Number(pos))) continue
    const gid = Number(typeof x === 'object' && x ? x.gid : x)
    if (!(gid > 0)) continue
    if (typeof x !== 'object' || (!x.fx && !x.dmg && !x.zone)) { out.items[Number(pos)] = gid; continue }
    const it = { gid }
    if (/^(P|L1|L2|T1|X1|C1)$/.test(x.zone || '')) it.zone = x.zone
    if (Array.isArray(x.fx)) it.fx = x.fx.filter(l => l && STAT_NAMES[l.k]).slice(0, 30).map(l => ({ k: l.k, v: Math.max(-9999, Math.min(9999, Math.round(Number(l.v) || 0))) }))
    if (Array.isArray(x.dmg)) it.dmg = x.dmg.filter(l => l && l.e >= 91 && l.e <= 101).slice(0, 8).map(l => {
      const min = Math.max(0, Math.min(9999, Math.round(Number(l.min) || 0)))
      return { e: Number(l.e), min, max: Math.max(min, Math.min(9999, Math.round(Number(l.max) || 0))) }
    })
    out.items[Number(pos)] = it
  }
  if (m.level) out.level = Math.max(1, Math.min(200, Number(m.level) || 1))
  return out
}

// ------------------------------------------------------------------ équipement
// emplacements (positions du jeu) et types d'objets acceptés (sur-types : 1 amulette, 2 arme, 3 anneau, 4 ceinture,
// 5 bottes, 7 bouclier, 10 chapeau, 11 cape, 12 familier, 13 dofus/trophée)
const SLOTS = [
  { pos: 6, key: 'hat', name: 'Chapeau', st: [10] }, { pos: 7, key: 'cape', name: 'Cape', st: [11] },
  { pos: 0, key: 'amulet', name: 'Amulette', st: [1] }, { pos: 2, key: 'ring', name: 'Anneau', st: [3] },
  { pos: 4, key: 'ring', name: 'Anneau', st: [3] }, { pos: 3, key: 'belt', name: 'Ceinture', st: [4] },
  { pos: 5, key: 'boots', name: 'Bottes', st: [5] }, { pos: 1, key: 'weapon', name: 'Arme', st: [2] },
  { pos: 15, key: 'shield', name: 'Bouclier', st: [7] }, { pos: 8, key: 'pet', name: 'Familier', st: [12] },
  ...[9, 10, 11, 12, 13, 14].map((pos, i) => ({ pos, key: 'dofus', name: `Dofus ${i + 1}`, st: [13] })),
  // arme légendaire (sur-type 23) : emplacement propre au labo (30), pas affiché par ce client
  { pos: 30, key: 'legendary', name: 'Arme légendaire', st: [23] },
  // emblèmes de maîtrise (sur-type 51) : deux emplacements dédiés (31, 32), propres au labo comme l'arme légendaire
  { pos: 31, key: 'emblem', name: 'Emblème 1', st: [51] }, { pos: 32, key: 'emblem', name: 'Emblème 2', st: [51] },
]
const NO_TOOLS = new Set([8, 20, 21, 99]) // pelle, outil, pioche, filet : pas des armes de combat
const STAT_NAMES = { vitality: 'Vitalité', wisdom: 'Sagesse', strength: 'Force', intelligence: 'Intelligence', chance: 'Chance', agility: 'Agilité',
  actionPoints: 'PA', movementPoints: 'PM', range: 'Portée', summonableCreaturesBoost: 'Invocation', initiative: 'Initiative', prospecting: 'Prospection',
  criticalHit: 'Critique', allDamagesBonus: 'Dommages', damagesBonusPercent: 'Puissance', healBonus: 'Soins',
  earthElementResistPercent: '% Rés. Terre', fireElementResistPercent: '% Rés. Feu', waterElementResistPercent: '% Rés. Eau',
  airElementResistPercent: '% Rés. Air', neutralElementResistPercent: '% Rés. Neutre', earthElementReduction: 'Rés. Terre',
  fireElementReduction: 'Rés. Feu', waterElementReduction: 'Rés. Eau', airElementReduction: 'Rés. Air', neutralElementReduction: 'Rés. Neutre',
  tackleEvade: 'Fuite', tackleBlock: 'Tacle', earthDamageBonus: 'Dommages Terre', fireDamageBonus: 'Dommages Feu', waterDamageBonus: 'Dommages Eau',
  airDamageBonus: 'Dommages Air', neutralDamageBonus: 'Dommages Neutre', criticalDamageBonus: 'Dommages Critiques',
  dealtDamageMultiplierIndirect: '% Dommages indirects', receivedDamageMultiplierIndirect: '% Dommages indirects subis',
  dodgePALostProbability: 'Esquive PA', dodgePMLostProbability: 'Esquive PM', PAAttack: 'Retrait PA', PMAttack: 'Retrait PM',
  pushDamageBonus: 'Dommages Poussée', pushDamageReduction: 'Rés. Poussée', criticalDamageReduction: 'Rés. Critiques',
  reflect: 'Renvoi de dommages', trapBonus: 'Dommages Pièges', trapBonusPercent: 'Puissance (pièges)' }

const DMG_NAMES = { 91: 'vol Eau', 92: 'vol Terre', 93: 'vol Air', 94: 'vol Feu', 95: 'vol Neutre', 96: 'dommages Eau', 97: 'dommages Terre',
  98: 'dommages Air', 99: 'dommages Feu', 100: 'dommages Neutre', 101: 'PA retirés' }
async function itemInfo(it, types, sets, v) {
  const bonus = await X.getGame().labEquipBonus([it.id])
  return { id: it.id, name: it.nameId, level: it.level, type: (types[it.typeId] || {}).nameId || '',
    set: sets[X.getGame().setOf(it)] ? sets[X.getGame().setOf(it)].nameId : '',
    image: `/assets/${v}/gfx/items/${it.iconId}.png`,
    bonus: [...((await X.getGame().weaponLines(it.id)) || []).map(d => `${d.min}${d.max > d.min ? ' à ' + d.max : ''} ${DMG_NAMES[d.e] || ''}`),
      ...bonus.map(b => `${b.value > 0 ? '+' : ''}${b.value} ${STAT_NAMES[b.key] || b.key}`)] }
}
async function searchItems(q, pos, ids, offset) {
  const [items, types] = await Promise.all([X.getClass('Items'), X.getClass('ItemTypes')])
  const sets = await X.getClass('ItemSets').catch(() => ({}))
  const v = await X.assetsVersion()
  if (ids) return Promise.all(String(ids).split(',').map(Number).filter(id => items[id]).map(id => itemInfo(items[id], types, sets, v)))
  const slot = SLOTS.find(s => s.pos === Number(pos))
  if (!slot) return fail('Emplacement inconnu.')
  const n = norm(q)
  const list = Object.values(items).filter(it => {
    const t = types[it.typeId]
    return t && slot.st.includes(t.superTypeId) && !NO_TOOLS.has(it.typeId) && it.nameId && (!n || norm(it.nameId).includes(n))
  })
  list.sort((a, b) => (n ? (norm(b.nameId).startsWith(n) - norm(a.nameId).startsWith(n)) : 0) || b.level - a.level)
  // par pages de 40 : la page suivante est demandée quand on fait défiler la liste jusqu'en bas
  const off = Math.max(0, Number(offset) || 0)
  return Promise.all(list.slice(off, off + 40).map(it => itemInfo(it, types, sets, v)))
}

// Détail d'un objet pour l'éditeur : lignes de stats (jet min/max) et dégâts d'arme
async function itemDetail(gid) {
  const items = await X.getClass('Items')
  const it = items[gid]
  if (!it) return fail('Objet inconnu.', 404)
  const g = X.getGame()
  const lines = (await g.itemLines(gid)).map(l => ({ k: l.key, name: STAT_NAMES[l.key] || l.key, v: l.value, min: l.min, max: l.max }))
  const dmg = await g.weaponLines(gid)
  const byType = { 8: 'L1', 4: 'T1', 7: 'X1' }
  const variants = g.petVariants && await g.petVariants(gid)
  return { id: gid, name: it.nameId, level: it.level, lines, dmg,
    variants: variants && variants.map(v => v.map(l => ({ k: l.key, name: STAT_NAMES[l.key] || l.key, v: l.value }))), zone: dmg ? (byType[it.typeId] || 'P') : null,
    weapon: dmg ? { ap: it.apCost, minRange: it.minRange, range: it.range, crit: it.criticalHitProbability, critBonus: it.criticalHitBonus } : null }
}

// points de caractéristiques dépensés selon les paliers de la classe
function pointsCost(breed, k, value) {
  const field = { vitality: 'statsPointsForVitality', wisdom: 'statsPointsForWisdom', strength: 'statsPointsForStrength',
    intelligence: 'statsPointsForIntelligence', chance: 'statsPointsForChance', agility: 'statsPointsForAgility' }[k]
  const steps = (breed && breed[field]) || [[0, k === 'wisdom' ? 3 : 1]]
  let cost = 0
  for (let v = 0; v < value; v++) {
    let c = 1
    for (const [from, cst] of steps) if (v >= from) c = cst
    cost += c
  }
  return cost
}
async function preview(body) {
  const s = currentSession()
  const self = body.who === 'self'
  if (self && !s) return fail("Le jeu n'est pas ouvert.", 409)
  const def = { ...build(body), breed: Number(body.breed) || 1, sex: !!body.sex }
  if (!def.level) def.level = self ? s.character.level : Number(body.level) || 1
  const { stats, breed: breedId, level, problems } = await X.getGame().labPreview(s, def, self)
  const breed = (await X.getClass('Breeds'))[breedId]
  const t = k => stats[k] ? stats[k].base + stats[k].additionnal + stats[k].objectsAndMountBonus : 0
  const caracs = {}
  let used = 0
  for (const k of CARACS) {
    caracs[k] = { base: stats[k].base, scroll: stats[k].additionnal, items: stats[k].objectsAndMountBonus, total: t(k) }
    used += pointsCost(breed, k, stats[k].base)
  }
  const el = ['neutral', 'earth', 'fire', 'water', 'air']
  return { level, points: { used, total: 5 * (level - 1) }, caracs, problems: problems || [],
    life: stats.maxLifePoints, ap: t('actionPoints'), mp: t('movementPoints'), range: t('range'), summons: t('summonableCreaturesBoost'),
    initiative: t('initiative') + t('strength') + t('intelligence') + t('chance') + t('agility'), prospecting: t('prospecting'),
    power: t('damagesBonusPercent'), damages: t('allDamagesBonus'), heal: t('healBonus'), crit: t('criticalHit'),
    tackle: t('tackleBlock'), evade: t('tackleEvade'),
    res: Object.fromEntries(el.map(e => [e, { pct: t(`${e}ElementResistPercent`), fixed: t(`${e}ElementReduction`) }])) }
}

function clean(sc) {
  return { name: String(sc.name || 'Sans nom').slice(0, 60), mapId: Number(sc.mapId), terrain: sc.terrain || {},
    // durée d'un tour en secondes (0 = pas de chrono)
    turnTime: Number(sc.turnTime) === 0 ? 0 : Math.max(5, Math.min(300, Number(sc.turnTime) || 30)),
    playerCells: sc.playerCells.map(Number),
    self: build(sc.self || {}),
    challenges: (sc.challenges || []).map(Number).filter(id => require('./fight').CHALLENGES[id]).slice(0, 6),
    achievements: [...new Set((sc.achievements || []).map(Number).filter(id => id > 0))].slice(0, 4),
    allies: (sc.allies || []).slice(0, 7).map(a => ({ name: String(a.name || '').slice(0, 30), breed: Number(a.breed) || 1, sex: !!a.sex,
      level: Math.max(1, Math.min(200, Number(a.level) || 1)), cell: a.cell == null ? null : Number(a.cell), ...build(a) })),
    monsters: sc.monsters.map(m => ({ id: Number(m.id), grade: Number(m.grade) || 1, cell: Number(m.cell),
      ai: ['aggressive', 'tactical', 'support', 'runaway', 'blocking', 'fixed'].includes(m.ai) ? m.ai : null })) }
}

// ------------------------------------------------------------------ sauvegardes d'état (TAS)
async function states(method, id, action, body) {
  const s = currentSession()
  if (!s) return method === 'GET' ? { list: [], inFight: false } : fail("Le jeu n'est pas ouvert.", 409)
  const list = s.labStates || []
  const fight = s.fight && s.fight.phase === 'fighting' ? s.fight : null
  const F0 = require('./fight')
  if (method === 'GET') return {
    inFight: !!fight, phase: s.fight ? s.fight.phase : null, round: fight ? fight.round : 0, turnTime: fight ? fight.turnTime : null,
    log: (s.labLog || []).slice(-120), fighters: F0.fighters(s),
    head: s.labHead || null,
    list: list.map(x => ({ id: x.id, label: x.label, kind: x.kind, round: x.round, at: x.at, current: x.current, life: x.life, scenario: x.scenario, pinned: !!x.pinned, parent: x.parent || null, replays: x.replays || [] })).reverse(),
  }
  const F = require('./fight')
  if (id === 'save') {
    const snap = F.snapshot(s, body && body.label)
    if (!snap) return fail("Aucun combat en cours à sauvegarder.")
    snap.pinned = true
    return { ok: true, id: snap.id }
  }
  // déroulé retenu : la chaîne des états depuis le dernier (ou celui rechargé) jusqu'au début du combat ; « keep » le garde sous un nom
  if (id === 'keep') {
    const name = String((body && body.name) || '').trim().slice(0, 60)
    if (!name) return fail('Donne un nom au déroulé.')
    const byId = new Map(list.map(x => [x.id, x]))
    let cur = byId.get(s.labHead), n = 0
    if (!cur) return fail('Aucun déroulé à garder : joue ou recharge d\'abord un combat.')
    while (cur && n < 1000) { cur.pinned = true; cur.replays = [...new Set([...(cur.replays || []), name])]; n++; cur = byId.get(cur.parent) }
    return { ok: true, steps: n }
  }
  if (id === 'clear') { const keep = list.filter(x => x.pinned); list.splice(0, list.length, ...keep); return { ok: true } }
  if (id === 'edit') { const err = await F.labEdit(s, body || {}); return err ? fail(err) : { ok: true } }
  const snap = list.find(x => x.id === Number(id))
  if (!snap) return fail('État introuvable.', 404)
  if (action === 'load') {
    setActive(snap.state.mapId, snap.state.terrain)
    await X.getGame().labRestore(s, snap)
    X.log(`labo : rechargement de « ${snap.label} »`)
    return { ok: true }
  }
  return fail('Action inconnue.', 404)
}

// ------------------------------------------------------------------ routeur
exports.api = async function (method, route, q, body) {
  const [head, arg] = route.split('/')
  if (head === 'status') return status()
  // journal du serveur (labo.log) pour les tests par script : lignes après « since », filtrées par « grep » (expression régulière)
  if (head === 'log') {
    let lines = []
    try { lines = require('fs').readFileSync(require('path').join(__dirname, 'labo.log'), 'utf8').split(/\r?\n/).filter(Boolean) } catch (e) {}
    const since = Number(q.since) || 0, re = q.grep ? new RegExp(q.grep, 'i') : null
    return { total: lines.length, lines: lines.slice(since).filter(l => !re || re.test(l)).slice(-300) }
  }
  if (head === 'maps') return searchMaps(q.q, q.offset)
  if (head === 'map') return mapDetail(Number(arg))
  if (head === 'monsters') return searchMonsters(q.q)
  if (head === 'breeds') return listBreeds()
  if (head === 'presets') return listPresets(q.q)
  if (head === 'succes') return listAchievements(q.monsters)
  if (head === 'challenges') { const C = require('./fight').CHALLENGES; const all = await X.getClass('Challenge').catch(() => ({}))
    return Object.keys(C).map(Number).map(id => ({ id, name: C[id], desc: String((all[id] || {}).descriptionId || '').replace(/<[^>]+>/g, '').split('\n')[0] })) }
  if (head === 'slots') return SLOTS.map(({ pos, key, name }) => ({ pos, key, name }))
  if (head === 'items') return searchItems(q.q, q.pos, q.ids, q.offset)
  if (head === 'item') return itemDetail(Number(arg))
  if (head === 'statkeys') return Object.entries(STAT_NAMES).map(([k, name]) => ({ k, name }))
  if (head === 'preview' && method === 'POST') return preview(body)
  if (head === 'scenarios') {
    if (method === 'GET' && !arg) return listScenarios()
    const file = path.join(DIR(), `${slug(arg || body.name)}.json`)
    if (method === 'GET') { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fail('Scénario introuvable.', 404) } }
    if (method === 'DELETE') { try { fs.unlinkSync(file) } catch {} return { ok: true } }
    if (method === 'POST') {
      const err = validate(body)
      if (err && !body.draft) return fail(err)
      const sc = { ...clean({ ...body, playerCells: body.playerCells || [], monsters: body.monsters || [] }), savedAt: Date.now() }
      fs.mkdirSync(DIR(), { recursive: true })
      fs.writeFileSync(file, JSON.stringify(sc, null, 1))
      return { ok: true, id: slug(sc.name) }
    }
  }
  if (head === 'states') return states(method, arg, route.split('/')[2], body)
  if (head === 'launch' && method === 'POST') {
    const err = validate(body)
    if (err) return fail(err)
    const s = currentSession()
    if (!s) return fail("Le jeu n'est pas ouvert : ouvre-le et choisis ton personnage, puis relance.", 409)
    const sc = clean(body)
    setActive(sc.mapId, sc.terrain)
    await X.getGame().labStart(s, sc)
    X.log(`labo : lancement « ${sc.name} » (carte ${sc.mapId}, ${sc.monsters.length} monstre(s))`)
    return { ok: true, character: s.character.name }
  }
  return fail('Route inconnue.', 404)
}
