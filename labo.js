// Labo de combat — API utilisée par la page /labo
// Cartes, monstres, scénarios (sauvegardés dans save/labo/) et lancement d'un combat dans le client ouvert.
'use strict'
const fs = require('fs')
const path = require('path')

let X = null // { getGame, sessions, getClass, loadMapFile, log, ROOT, assetsVersion }
exports.init = x => { X = x }

const DIR = () => path.join(X.DATA || X.ROOT, 'save', 'labo')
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
  // catégorie : type de donjon des données (1 donjon, 4 tanière, 2 raid, 5 paliers de l'Ascension), sinon origine du boss, sinon donjon classique
  const kindOf = p => {
    if (p.kind) return p.kind // fixée par 4_corrections.js (salles sans donjon dans les données)
    const t = (dungeons[p.dungeon] || {}).dungeonType
    if (t === 4) return 'taniere'
    if (t === 2) return 'raid'
    if (t === 5) return 'ascension'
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
  return { connected: true, character: { name: c.name, level: c.level, breed: (breeds[c.breed] || {}).shortNameId || '', breedId: c.breed, sex: !!c.sex, lineage: X.getGame().lineageOf(c) },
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
  const e = editOf(m.edit); if (e) out.edit = e
  return out
}
// retouches de Préparer (PV, PA, PM, résistances %, caractéristiques) : valeurs absolues, champ vide = valeur normale
function editOf(e) {
  if (!e || typeof e !== 'object') return null
  const n = (v, lo, hi) => v === '' || v == null || !isFinite(Number(v)) ? null : Math.max(lo, Math.min(hi, Math.round(Number(v))))
  const out = {}
  for (const [k, lo, hi] of [['maxLife', 1, 999999], ['life', 1, 999999], ['ap', 0, 99], ['mp', 0, 99]]) { const v = n(e[k], lo, hi); if (v != null) out[k] = v }
  for (const [g, keys, lo, hi] of [['res', ['neutral', 'earth', 'water', 'air', 'fire'], -100, 100], ['carac', ['strength', 'intelligence', 'chance', 'agility', 'power', 'damages'], -5000, 50000]]) {
    const o = {}; for (const k of keys) { const v = n((e[g] || {})[k], lo, hi); if (v != null) o[k] = v }
    if (Object.keys(o).length) out[g] = o
  }
  return Object.keys(out).length ? out : null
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
  // apparats (sur-types 26, 27, 24) : seulement l'apparence, à la place de la coiffe, de la cape ou du bouclier ; aucune caractéristique
  { pos: 33, key: 'apparat', name: 'Apparat coiffe', st: [26, 10] }, { pos: 34, key: 'apparat', name: 'Apparat cape', st: [27, 11] },
  { pos: 35, key: 'apparat', name: 'Apparat bouclier', st: [24, 7] },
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
  pushDamageBonus: 'Dommages Collision', pushDamageReduction: 'Rés. Collision', criticalDamageReduction: 'Rés. Critiques',
  reflect: 'Renvoi de dommages', trapBonus: 'Dommages Pièges', trapBonusPercent: 'Puissance (pièges)' }

const DMG_NAMES = { 91: 'vol Eau', 92: 'vol Terre', 93: 'vol Air', 94: 'vol Feu', 95: 'vol Neutre', 96: 'dommages Eau', 97: 'dommages Terre',
  98: 'dommages Air', 99: 'dommages Feu', 100: 'dommages Neutre', 101: 'PA retirés' }
// Objet qui lance un sort au début du combat (effet 2822 : emblèmes de Camaraderie, Ire, Dofus Cacao…) : ce que fait le sort,
// lu dans ses effets avec les textes du jeu (Effects), pour savoir quelle caractéristique il donne
const strip = t => String(t || '').replace(/<[^>]*>/g, '')
async function castLines(it) {
  const out = []
  const fx = (it.possibleEffects || []).filter(e => e.effectId === 2822 && e.diceNum)
  if (!fx.length) return out
  const [spells, levels, effects, states] = await Promise.all([X.getClass('Spells'), X.getClass('SpellLevels'), X.getClass('Effects'), X.getClass('SpellStates').catch(() => ({}))])
  for (const e of fx) {
    const sp = spells[e.diceNum], lvl = sp && levels[sp.spellLevels[Math.min(sp.spellLevels.length, e.diceSide || 1) - 1]]
    if (!lvl) continue
    for (const x of lvl.effects.filter(x => !x.isPreview && x.effectId !== 666)) {
      const def = effects[x.effectId]
      if (!def || !def.descriptionId) continue
      let t = String(def.descriptionId)
      t = x.diceSide ? t.replace(/{~1~2([^}]*)}/g, '$1') : t.replace(/{~1~2[^}]*}/g, '')
      t = t.replace(/{[^}]*}/g, '').replace('#1', x.diceNum).replace('#2', x.diceSide || '')
        .replace('#3', x.effectId === 950 || x.effectId === 951 ? strip((states[x.value] || {}).nameId) : x.value)
      const who = /^C$/.test(x.targetMask || '') ? ' (porteur)' : /a/.test(x.targetMask || '') ? ' (porteur et alliés)' : ''
      t = strip(t).trim()
      out.push(`Début du combat : ${/^\d/.test(t) ? '+' : ''}${t}${who}`)
    }
  }
  return out
}
async function itemInfo(it, types, sets, v) {
  const bonus = await X.getGame().labEquipBonus([it.id])
  return { id: it.id, name: it.nameId, level: it.level, type: (types[it.typeId] || {}).nameId || '',
    set: sets[X.getGame().setOf(it)] ? sets[X.getGame().setOf(it)].nameId : '',
    image: `/assets/${v}/gfx/items/${it.iconId}.png`,
    bonus: [...((await X.getGame().weaponLines(it.id)) || []).map(d => `${d.min}${d.max > d.min ? ' à ' + d.max : ''} ${DMG_NAMES[d.e] || ''}`),
      ...bonus.map(b => `${b.value > 0 ? '+' : ''}${b.value} ${STAT_NAMES[b.key] || b.key}`), ...await castLines(it)] }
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
  // apparat : apparence seule, celles dont la peau est connue d'abord
  let skins = null
  if (slot.key === 'apparat') {
    try { skins = JSON.parse(fs.readFileSync(path.join(__dirname, 'donnees', 'apparences.json'), 'utf8')).items || {} } catch { skins = {} }
  }
  const known = it => skins ? (Number(skins[it.id]) > 0 || it.appearanceId > 0 ? 1 : 0) : 0
  list.sort((a, b) => (n ? (norm(b.nameId).startsWith(n) - norm(a.nameId).startsWith(n)) : 0) || known(b) - known(a) || b.level - a.level)
  // par pages de 40 : la page suivante est demandée quand on fait défiler la liste jusqu'en bas
  const off = Math.max(0, Number(offset) || 0)
  return Promise.all(list.slice(off, off + 40).map(async it => {
    const info = await itemInfo(it, types, sets, v)
    if (skins) { info.bonus = [known(it) ? 'Apparence seule (aucune caractéristique)' : 'Apparence inconnue : rien ne s’affichera']; info.noLook = !known(it) }
    return info
  }))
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

// ------------------------------------------------------------------ import DofusBook
// Stuff de touch.dofusbook.net : le JSON de leur API (/api/stuffs/touch/public/<id>), copié depuis le navigateur (le site refuse
// les requêtes du serveur). Objets par identifiant officiel (= gid de Touch), forgemagie ajoutée aux jets max de l'objet,
// caractéristiques de base et parchemins. Un bouclier prend directement les valeurs de DofusBook (ses bonus de niveau).
const DB_SLOTS = { am: 0, ar: 1, a1: 2, ce: 3, a2: 4, bo: 5, ch: 6, ca: 7, fa: 8, d1: 9, d2: 10, d3: 11, d4: 12, d5: 13, d6: 14, br: 15 }
const DB_STATS = { vi: 'vitality', sa: 'wisdom', fo: 'strength', in: 'intelligence', ch: 'chance', ag: 'agility', pa: 'actionPoints',
  pm: 'movementPoints', po: 'range', ic: 'summonableCreaturesBoost', ii: 'initiative', pp: 'prospecting', cc: 'criticalHit',
  dmg: 'allDamagesBonus', pu: 'damagesBonusPercent', so: 'healBonus', ta: 'tackleBlock', fu: 'tackleEvade', rpa: 'PAAttack', rpm: 'PMAttack',
  epa: 'dodgePALostProbability', epm: 'dodgePMLostProbability', dc: 'criticalDamageBonus', rc: 'criticalDamageReduction',
  dp: 'pushDamageBonus', rp: 'pushDamageReduction', pi: 'trapBonus', pip: 'trapBonusPercent', rv: 'reflect',
  dnf: 'neutralDamageBonus', dtf: 'earthDamageBonus', dff: 'fireDamageBonus', def: 'waterDamageBonus', daf: 'airDamageBonus',
  rnp: 'neutralElementResistPercent', rtp: 'earthElementResistPercent', rfp: 'fireElementResistPercent', rep: 'waterElementResistPercent', rap: 'airElementResistPercent',
  rn: 'neutralElementReduction', rt: 'earthElementReduction', rf: 'fireElementReduction', re: 'waterElementReduction', ra: 'airElementReduction' }
const DB_CARACS = { vi: 'vitality', sa: 'wisdom', fo: 'strength', in: 'intelligence', ch: 'chance', ag: 'agility' }
// Import d'un scénario partagé (fichier .labo.json exporté par la page) : enveloppe vérifiée, scénario nettoyé comme
// un enregistrement, monstres et objets inconnus de ce labo signalés puis retirés.
async function shareImport(body) {
  let d = body.text
  if (typeof d === 'string') { try { d = JSON.parse(d) } catch { return fail('Ce fichier n\'est pas un scénario du labo (JSON illisible).') } }
  const raw = d && d.format === 'labo-dt-scenario' ? d.scenario : d
  if (!raw || typeof raw !== 'object' || !raw.mapId || !Array.isArray(raw.monsters)) return fail('Ce fichier n\'est pas un scénario du labo.')
  if (d.version > 1) return fail('Ce scénario vient d\'une version plus récente du labo : mets ton labo à jour.')
  const sc = clean({ ...raw, playerCells: raw.playerCells || [], monsters: raw.monsters || [] })
  const monsters = await X.getClass('Monsters'), items = await X.getClass('Items'), warnings = []
  const unknown = sc.monsters.filter(m => !monsters[m.id])
  if (unknown.length) warnings.push(`${unknown.length} monstre(s) inconnu(s) de ce labo, retiré(s).`)
  sc.monsters = sc.monsters.filter(m => monsters[m.id])
  let lost = 0
  for (const m of [sc.self, ...(sc.allies || [])]) {
    if (!m || !m.items) continue
    for (const [slot, it] of Object.entries(m.items)) { const gid = typeof it === 'object' ? it && it.gid : it; if (!items[gid]) { delete m.items[slot]; lost++ } }
  }
  if (lost) warnings.push(`${lost} objet(s) inconnu(s) de ce labo, retiré(s).`)
  return { scenario: sc, warnings }
}

async function dofusbook(body) {
  let d = body.json
  if (typeof d === 'string') { try { d = JSON.parse(d) } catch { return fail('Ce texte n\'est pas le JSON de DofusBook : ouvre le lien des données, copie toute la page (Ctrl+A, Ctrl+C) et colle-la ici.') } }
  const st = d && d.stuff
  if (!st || !st.stuffItem) return fail('Pas de stuff dans ce texte : il faut le JSON de l\'API DofusBook (lien « données du stuff »).')
  const items = await X.getClass('Items'), g = X.getGame(), warn = []
  const byId = new Map((d.items || []).map(i => [i.id, i]))
  const out = { name: st.name || '', level: Math.max(1, Math.min(200, Number(st.character_level) || 200)), sex: !!st.character_gender,
    breed: (st.allowed_classes || [])[0] || Number(String(st.avatar || '').slice(0, -2)) || null, base: {}, scroll: {}, items: {} }
  const car = st.stuffCarac || d.stuffStats || {}
  for (const [c, k] of Object.entries(DB_CARACS)) {
    if (car['base_' + c]) out.base[k] = Math.max(0, Math.min(5000, Number(car['base_' + c]) || 0))
    if (car['scroll_' + c]) out.scroll[k] = Math.max(0, Math.min(150, Number(car['scroll_' + c]) || 0))
  }
  const fmAll = st.stuffFmItem || d.fmItems || {}
  for (const [slot, dbId] of Object.entries(st.stuffItem)) {
    if (!dbId) continue
    const src = byId.get(dbId), gid = src && src.official, pos = DB_SLOTS[slot]
    const label = (src && src.name) || 'objet ' + dbId
    if (pos == null) { warn.push(`${label} : emplacement « ${slot} » inconnu du labo, ignoré.`); continue }
    if (!gid || !items[gid]) { warn.push(`${label} : absent des données de Touch, ignoré.`); continue }
    const fm = fmAll[slot] || {}
    const add = []
    for (const [c, v] of Object.entries(fm)) {
      const k = DB_STATS[c], n = Math.round(Number(v) || 0)
      if (!n) continue
      if (!k) { warn.push(`${label} : caractéristique « ${c} » (${n}) sans équivalent dans le labo, ignorée.`); continue }
      add.push({ k, v: n })
    }
    if (!add.length) { out.items[pos] = gid; continue }
    // jets max de l'objet + forgemagie ; bouclier : les valeurs de DofusBook remplacent ses bonus de niveau
    const fx = pos === 15 ? [] : (await g.itemLines(gid)).map(l => ({ k: l.key, v: l.value }))
    for (const a of add) { const l = fx.find(x => x.k === a.k); if (l) l.v += a.v; else fx.push({ ...a }) }
    const it = { gid, fx }
    const dmg = await g.weaponLines(gid)
    if (dmg) it.dmg = dmg.map(x => ({ ...x }))
    out.items[pos] = it
  }
  // forgemagie élémentaire de l'arme : « dt-85 » = dommages neutres passés en Terre à 85 % (v = vol de vie)
  const wfm = (st.stuffFm || {}).weapon || d.fmWeapon, wm = /^([dv])([ntfea])-(\d+)$/.exec(String(wfm || ''))
  if (wfm && !wm) warn.push(`Forgemagie de l'arme « ${wfm} » non reconnue : à refaire dans l'éditeur de l'arme.`)
  if (wm && out.items[1] != null) {
    const gid = typeof out.items[1] === 'object' ? out.items[1].gid : out.items[1]
    let it = typeof out.items[1] === 'object' ? out.items[1] : { gid, fx: (await g.itemLines(gid)).map(l => ({ k: l.key, v: l.value })) }
    if (!it.dmg) { const dmg = await g.weaponLines(gid); if (dmg) it.dmg = dmg.map(x => ({ ...x })) }
    const to = { d: { t: 97, f: 99, e: 96, a: 98, n: 100 }, v: { t: 92, f: 94, e: 91, a: 93, n: 95 } }[wm[1]][wm[2]], pct = Number(wm[3]) / 100
    const neutral = (it.dmg || []).filter(x => x.e === 100)
    if (!neutral.length) warn.push(`Forgemagie de l'arme « ${wfm} » : l'arme n'a pas de dommages Neutre à convertir.`)
    for (const x of neutral) { x.e = to; x.min = Math.max(1, Math.floor(x.min * pct)); x.max = Math.max(1, Math.floor(x.max * pct)) }
    out.items[1] = it
  }
  for (const k of ['steal', 'heal']) if ((st.stuffFm || {})[k]) warn.push(`Forgemagie de l'arme (${k === 'steal' ? 'vol' : 'soin'} « ${st.stuffFm[k]} ») non reprise : à refaire dans l'éditeur de l'arme.`)
  // « forgemagie globale » de DofusBook (bonus hors objets) : pas d'emplacement pour elle dans le labo
  const glob = Object.entries((st.stuffFm || {}).fm || {}).filter(([, v]) => Number(v))
  if (glob.length) warn.push(`Bonus hors objets de DofusBook (${glob.map(([c, v]) => `${v} ${STAT_NAMES[DB_STATS[c]] || c}`).join(', ')}) non repris : à ajouter sur un objet si besoin.`)
  out.warnings = warn
  return out
}

// ------------------------------------------------------------------ import DTStuff
// DTStuff (application mobile) partage un stuff par un lien https://dtstuff.app/s/<code>. La page publique ne donne que le
// nom, la classe, le niveau et une image d'aperçu (1080 × 1350) où sont dessinées les icônes des objets portés : ni les
// identifiants des objets, ni la forgemagie, ni les parchemins. Le serveur lit la page et l'image (adresses vérifiées :
// dtstuff.app et le stockage Firebase de DTStuff seulement) ; la page du labo reconnaît ensuite chaque icône parmi celles
// des objets d'équipement (liste `candidates`), puis l'utilisateur vérifie.
const DTS_ST = new Set([1, 2, 3, 4, 5, 7, 10, 11, 12, 13, 23, 51])
function httpsGet(url, max) {
  return new Promise((resolve, reject) => {
    const req = require('https').get(url, { headers: { 'user-agent': 'Mozilla/5.0 (KrosLab)' }, timeout: 15000 }, res => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)) }
      const parts = []; let n = 0
      res.on('data', d => { n += d.length; if (n > max) { req.destroy(); reject(new Error('réponse trop grosse')) } else parts.push(d) })
      res.on('end', () => resolve({ body: Buffer.concat(parts), type: res.headers['content-type'] || '' }))
    })
    req.on('timeout', () => req.destroy(new Error('délai dépassé')))
    req.on('error', reject)
  })
}
async function dtstuff(body) {
  const m = /^\s*(?:https?:\/\/)?(?:www\.)?dtstuff\.app\/s\/([A-Za-z0-9_-]{3,40})\/?\s*$/.exec(String(body.url || ''))
  if (!m) return fail('Colle le lien de partage DTStuff (https://dtstuff.app/s/…).')
  if (process.argv.includes('--offline')) return fail("Labo lancé hors ligne (--offline) : l'import DTStuff a besoin d'internet.")
  let page
  try { page = (await httpsGet('https://dtstuff.app/s/' + m[1], 1 << 20)).body.toString('utf8') } catch (e) { return fail(`Lien DTStuff illisible (${e.message}) : vérifie qu'il existe toujours.`) }
  const meta = k => { const r = new RegExp('<meta[^>]+property="' + k + '"[^>]+content="([^"]*)"').exec(page); return r ? r[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'") : '' }
  const title = meta('og:title'), img = meta('og:image')
  if (!title || !img) return fail('Stuff introuvable sur DTStuff (lien expiré ou privé).')
  if (!/^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/dtstuff-[a-z0-9-]+\.firebasestorage\.app\/o\/stuff_previews%2F[^?#]+\?alt=media[^#\s]*$/.test(img)) return fail('Image d\'aperçu DTStuff inattendue : import impossible.')
  let pic
  try { pic = await httpsGet(img, 8 << 20) } catch (e) { return fail(`Image du stuff illisible (${e.message}).`) }
  // titre : « nom — Classe Niv.200 »
  const tm = /^(.*?)\s+—\s+(.+?)\s+Niv\.?\s*(\d+)\s*$/.exec(title) || [null, title, '', '200']
  const breeds = await X.getClass('Breeds')
  const breed = Object.values(breeds).find(b => norm(b.shortNameId) === norm(tm[2]) || norm(b.longNameId) === norm(tm[2]))
  const level = Math.max(1, Math.min(200, Number(tm[3]) || 200))
  const [items, types] = await Promise.all([X.getClass('Items'), X.getClass('ItemTypes')])
  const candidates = []
  for (const it of Object.values(items)) {
    const ty = types[it.typeId]
    if (!ty || !DTS_ST.has(ty.superTypeId) || !it.iconId || it.level > level) continue
    candidates.push({ gid: it.id, icon: it.iconId, st: ty.superTypeId, level: it.level, name: String(it.nameId || '') })
  }
  return { name: tm[1], breed: breed ? breed.id : null, breedName: tm[2], level, image: `data:${pic.type.split(';')[0] || 'image/jpeg'};base64,${pic.body.toString('base64')}`,
    version: await X.assetsVersion(), candidates }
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
  const def = { ...build(body), breed: Number(body.breed) || 1, sex: !!body.sex, lineage: Number(body.lineage) || 1 }
  if (!def.level) def.level = self ? s.character.level : Number(body.level) || 1
  const { stats, caps, breed: breedId, level, problems } = await X.getGame().labPreview(s, def, self)
  const breed = (await X.getClass('Breeds'))[breedId]
  const t = k => stats[k] ? stats[k].base + stats[k].additionnal + stats[k].objectsAndMountBonus : 0
  const caracs = {}
  let used = 0
  for (const k of CARACS) {
    caracs[k] = { base: stats[k].base, scroll: stats[k].additionnal, items: stats[k].objectsAndMountBonus, total: t(k) }
    used += pointsCost(breed, k, stats[k].base)
  }
  const el = ['neutral', 'earth', 'fire', 'water', 'air']
  return { level, points: { used, total: 5 * (level - 1) }, caracs, problems: problems || [], caps: caps || [],
    life: stats.maxLifePoints, ap: t('actionPoints'), mp: t('movementPoints'), range: t('range'), summons: t('summonableCreaturesBoost'),
    initiative: t('initiative') + t('strength') + t('intelligence') + t('chance') + t('agility'), prospecting: t('prospecting'),
    power: t('damagesBonusPercent'), damages: t('allDamagesBonus'), heal: t('healBonus'), crit: t('criticalHit'),
    tackle: t('tackleBlock'), evade: t('tackleEvade'),
    res: Object.fromEntries(el.map(e => [e, { pct: t(`${e}ElementResistPercent`), fixed: t(`${e}ElementReduction`) }])) }
}

// clés valides de l'ordre de jeu, sans doublon ; les membres oubliés sont ajoutés à la fin
function orderKeys(sc) {
  const all = ['p', ...(sc.allies || []).slice(0, 7).map((_, i) => 'a' + i), ...(sc.monsters || []).map((_, i) => 'm' + i)]
  const out = [...new Set((sc.order || []).map(String).filter(k => all.includes(k)))]
  return [...out, ...all.filter(k => !out.includes(k))]
}
// ordre de jeu estimé d'après l'initiative (même calcul qu'au lancement), pour Préparer
async function initiativePreview(sc) {
  const F = require('./fight'), monsters = await X.getClass('Monsters')
  const list = []
  const add = async (key, who, def, name) => {
    let ini = null // inconnue (jeu pas encore connecté) : la page redemandera
    try { const p = await preview({ ...def, who }); if (!p.error) ini = p.initiative || 0 } catch {}
    list.push({ key, name, team: 0, initiative: ini, isPlayer: true })
  }
  const s = currentSession()
  if (s) await add('p', 'self', sc.self || {}, s.character.name)
  else list.push({ key: 'p', name: 'Ton personnage', team: 0, initiative: null, isPlayer: true })
  for (const [i, a] of (sc.allies || []).slice(0, 7).entries()) await add('a' + i, 'ally', a, a.name || 'Allié ' + (i + 1))
  for (const [i, m] of (sc.monsters || []).entries()) {
    const data = monsters[m.id]; if (!data) continue
    const g = data.grades[(Number(m.grade) || 1) - 1] || data.grades[0] || {}
    const k = Number(m.level) > 0 && g.level && Number(m.level) !== g.level ? Number(m.level) / g.level : 1
    const st = F.monsterStats(g, data, k)
    list.push({ key: 'm' + i, name: data.nameId, team: 1, initiative: st.strength + st.intelligence + st.chance + st.agility })
  }
  return F.initiativeOrder(list).map(x => ({ key: x.key, name: x.name, team: x.team, initiative: x.initiative }))
}

function clean(sc) {
  return { name: String(sc.name || 'Sans nom').slice(0, 60), mapId: Number(sc.mapId), terrain: sc.terrain || {},
    // durée d'un tour en secondes (0 = pas de chrono)
    turnTime: Number(sc.turnTime) === 0 ? 0 : Math.max(5, Math.min(300, Number(sc.turnTime) || 30)),
    playerCells: sc.playerCells.map(Number),
    self: build(sc.self || {}),
    challenges: (sc.challenges || []).map(Number).filter(id => require('./fight').CHALLENGES[id]).slice(0, 6),
    achievements: [...new Set((sc.achievements || []).map(Number).filter(id => id > 0))].slice(0, 4),
    // ordre de jeu choisi dans Préparer : p (ton personnage), a0…a6 (alliés), m0… (monstres) ; absent = initiative
    ...(Array.isArray(sc.order) && sc.order.length ? { order: orderKeys(sc) } : {}),
    // étage de l'Ascension préparé (score estimé en fin de combat)
    ...(sc.ascension && Number(sc.ascension.floor) ? { ascension: { floor: Math.max(1, Math.min(100, Number(sc.ascension.floor))),
      ...(Number(sc.ascension.decor) > 0 ? { decor: Number(sc.ascension.decor) } : {}),
      challenges: (sc.ascension.challenges || []).slice(0, 5).map(c => ({ name: String(c.name || '').slice(0, 40), id: Number(c.id) || 0, points: Number(c.points) || 0 })) } } : {}),
    allies: (sc.allies || []).slice(0, 7).map(a => ({ name: String(a.name || '').slice(0, 30), breed: Number(a.breed) || 1, sex: !!a.sex,
      ...(Number(a.breed) === 21 ? { lineage: Math.max(1, Math.min(6, Number(a.lineage) || 1)) } : {}),
      level: Math.max(1, Math.min(200, Number(a.level) || 1)), cell: a.cell == null ? null : Number(a.cell), ...build(a) })),
    monsters: sc.monsters.map(m => ({ id: Number(m.id), grade: Number(m.grade) || 1, cell: Number(m.cell),
      ...(Number(m.level) > 0 ? { level: Math.min(325, Math.round(Number(m.level))) } : {}),
      ...(editOf(m.edit) ? { edit: editOf(m.edit) } : {}),
      ai: ['aggressive', 'tactical', 'support', 'runaway', 'blocking', 'fixed'].includes(m.ai) ? m.ai : null })) }
}

// ------------------------------------------------------------------ sauvegardes d'état (TAS)
async function states(method, id, action, body) {
  const s = currentSession()
  if (!s) return method === 'GET' ? { list: [], inFight: false } : fail("Le jeu n'est pas ouvert.", 409)
  const list = s.labStates || []
  const fight = s.fight && s.fight.phase === 'fighting' ? s.fight : null
  const F0 = require('./fight')
  // audit de la batterie de tests : POST {on} l'active pour les prochains combats, GET le rend avec les caractéristiques des combattants
  if (id === 'audit') {
    const f = s.fight || s.labLastFight
    const dump = () => {
      const allies = f.fighters.find(x => x.isPlayer && !x.ally) || f.fighters.find(x => x.isPlayer)
      const names = new Map(f.fighters.map(x => [x.id, x.illusion ? 'Illusion' : x.name || (x.monster && x.monster.name) || (x.character && x.character.name) || String(x.id)]))
      try { for (const x of F0.fighters(s)) names.set(x.id, x.name) } catch (e) {}
      return { phase: f.phase, round: f.round, audit: f.audit || [], log: f.log || [], fighters: f.fighters.map(x => ({ id: x.id, name: names.get(x.id), team: allies && x.team === allies.team ? 'allies' : 'enemies',
        monsterId: x.monster ? x.monster.id : null, grade: x.monster ? x.monster.grade : null, level: x.monster ? x.monster.level : x.level, isPlayer: !!x.isPlayer,
        summoner: x.summoner || null, alive: x.alive, life: x.life, maxLife: x.maxLife, carac: x.carac, res: x.res || null, fixedRes: x.fixedRes || null })) }
    }
    // {save: nom} : écrit l'audit du combat en cours dans save/labo/audit/<nom>.json (analysé hors jeu)
    if (method === 'POST' && body && body.save) {
      if (!f) return fail('Aucun combat.')
      const name = String(body.save).toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 60)
      fs.mkdirSync(path.join(DIR(), 'audit'), { recursive: true })
      fs.writeFileSync(path.join(DIR(), 'audit', name + '.json'), JSON.stringify({ name: body.save, at: Date.now(), extra: body.extra || null, ...dump() }))
      return { ok: true, file: name + '.json' }
    }
    if (method === 'POST') { s.labAudit = !!(body && body.on); s.labLastFight = null; return { ok: true, on: s.labAudit } }
    if (!f) return { audit: [], fighters: [] }
    return dump()
  }
  if (method === 'GET') return {
    inFight: !!fight, phase: s.fight ? s.fight.phase : null, round: fight ? fight.round : 0, turnTime: fight ? fight.turnTime : null,
    log: (s.labLog || []).slice(-120), fighters: F0.fighters(s),
    head: s.labHead || null, god: !!s.labGod,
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
  if (id === 'ai') return F.labAiTry(s, body || {})
  if (id === 'god') { await F.labGod(s, !!(body && body.on)); return { ok: true, god: !!s.labGod } }
  if (id === 'order') { const err = F.labOrder(s, (body && body.ids) || []); return err ? fail(err) : { ok: true } }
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

// ------------------------------------------------------------------ Ascension
// 100 étages : Classique 1 à 50, Cauchemar 51 à 100 ; niveau des monstres = 75 + 2,5 × étage (77 à 325, comme le client). Paliers de 3 étages (le 3e est un
// étage de boss), sauf les paliers 9, 18, 27 et 36 : un seul étage de boss spécial (25, 50, 75, 100). Cartes : MapPositions
// « Palier X - étage Y » (sans cases de placement : la disposition change à chaque rotation). La rotation (familles par palier,
// défis et monstres par étage) est saisie en texte (save/labo/_ascension.json), facile à recopier d'un guide ou à partager.
const ASC_FILE = () => path.join(DIR(), '_ascension.json')
// un ami qui n'a pas encore écrit de rotation part de celle du propriétaire du labo
const ascRead = () => { try { return JSON.parse(fs.readFileSync(ASC_FILE(), 'utf8')) } catch { return { text: '', layouts: {} } } }
const ascWrite = d => { fs.mkdirSync(DIR(), { recursive: true }); fs.writeFileSync(ASC_FILE(), JSON.stringify(d, null, 1)) }
// niveau des monstres d'un étage, comme le client (ToaData.getMonsterLevelScaled : BASE_MONSTER_LEVEL 75, MAX 325, 100 paliers)
const ascLevel = e => Math.floor(75 + e * (325 - 75) / 100)
const ASC_EXAMPLE = `# Rotation du … (les accents et les majuscules ne comptent pas)
# P<palier> = famille de monstres (nom de la famille dans le bestiaire, ou d'un de ses monstres) ; P1-3 = plusieurs paliers
# E<étage> = les 5 défis, séparés par des virgules / monstres exacts (facultatif ; « x2 » pour en mettre deux)
[Classique]
P1 = Bouftous
E1 = Mystique, Statue, Zombie, Focus, Hardi
E2 = Versatile, Économe, Nomade, Barbare, Collant
E3 = Duel, Focus, Hardi, Mystique, Survivant / Bouftou Royal, Bouftou x2, Boufton Blanc
[Cauchemar]
P1 = Larves
E51 = Mystique, Statue, Zombie, Focus, Hardi`

async function ascFloors() {
  const pos = await X.getClass('MapPositions')
  const floors = {}
  for (const m of Object.values(pos)) {
    const r = /^Palier (\d+) - étage (\d+)$/.exec(m.nameId || '')
    if (r && !floors[r[2]]) floors[r[2]] = { floor: Number(r[2]), palier: Number(r[1]), mapId: m.id }
  }
  const all = Object.values(floors)
  return all.sort((a, b) => a.floor - b.floor).map(f => {
    const inPal = all.filter(x => x.palier === f.palier).map(x => x.floor).sort((a, b) => a - b)
    return { ...f, mode: f.floor > 50 ? 'cauchemar' : 'classique', level: ascLevel(f.floor),
      boss: inPal.length === 1 ? 'special' : f.floor === inPal[inPal.length - 1] ? 'famille' : null }
  })
}

// arènes de l'Ascension : cartes sans nom de la sous-zone de la tour (805), avec obstacles et cases de placement. Les données
// ne disent pas quelle arène va avec quel étage (c'est le serveur d'Ankama qui la choisit) : on la choisit à l'œil, par étage.
let arenaCache = null
async function ascArenas() {
  if (arenaCache) return arenaCache
  const pos = await X.getClass('MapPositions'), v = await X.assetsVersion(), out = []
  const sub = Object.values(pos).find(p => /^Palier \d+ - étage \d+$/.test(p.nameId || ''))
  for (const p of Object.values(pos)) {
    if (!sub || p.subAreaId !== sub.subAreaId || /^Palier /.test(p.nameId || '')) continue
    let map
    try { map = await X.loadMapFile(p.id) } catch (e) { continue }
    const cells = map.cells || []
    out.push({ id: p.id, x: p.posX, y: p.posY, name: p.nameId || '', background: `/assets/${v}/backgrounds/${p.id}.jpg`,
      free: cells.filter(c => (c.l & 5) === 1).length, red: cells.filter(c => c.l & 8).length, blue: cells.filter(c => c.l & 16).length,
      // plan des cases (le fond de ces cartes est noir) : r rouge, b bleue, . libre, o obstacle (bloque la vue), h trou
      plan: cells.map(c => c.l & 8 ? 'r' : c.l & 16 ? 'b' : (c.l & 5) === 1 ? '.' : c.l & 2 ? 'h' : 'o').join('') })
  }
  // les vraies arènes (avec cases de placement) d'abord, puis par position
  return (arenaCache = out.sort((a, b) => !!b.red - !!a.red || a.x - b.x || a.y - b.y))
}

// défis de l'Ascension (catégorie 9 de Challenge.json) ; points et suivi par le labo d'après le défi classique du même nom
async function ascChallenges() {
  const v = await X.assetsVersion()
  const all = Object.values(await X.getClass('Challenge').catch(() => ({})))
  const C = require('./fight').CHALLENGES, key = s => norm(s).replace(/ /g, '')
  const classic = new Map(all.filter(c => c.categoryId === 1).map(c => [key(c.nameId), c]))
  return all.filter(c => c.categoryId === 9).map(c => {
    const k = classic.get(key(c.nameId))
    const gfx = (k && k.gfxId) || c.gfxId || ASC_GFX[c.id] || 0
    return { name: c.nameId, desc: String(c.descriptionId || '').replace(/<[^>]+>/g, ''), points: k ? k.points : 0, id: k && C[k.id] ? k.id : C[c.id] ? c.id : 0,
      icon: gfx ? `/assets/${v}/gfx/challenges/${gfx}.png` : '' }
  })
}
// icônes des défis de l'Ascension sans équivalent classique (comme CH_GFX de fight.js)
const ASC_GFX = { 348: 388, 389: 20, 393: 19 }

// familles de monstres pour la rotation : races du bestiaire classique (sans archimonstres, quêtes, raids, Dédale, tests)
const FAMILY_SKIP = new Set([1, 20, 34, 45, 51, 53, 55, 57])
// familles qui n'apparaissent jamais dans l'Ascension (liste de l'utilisateur, 30 novembre 2026) : retirées du choix de la rotation
// seulement, le reste du labo les garde
const ASC_EXCLUDED = new Set([162, 49, 2, 136, 201, 79, 30, 319, 178, 182, 184, 186, 197, 194, 196, 21, 317, 44, 53, 54, 156, 26, 116, 7,
  134, 6, 117, 154, 90, 99, 81, 82, 114, 43, 93, 96, 48, 73, 77, 86, 47, 33, 41, 158, 168, 64, 62, 63, 66, 65, 40, 118, 329, 138])
const ascFamilies = () => monsterFamilies(true)
// familles de monstres (races) avec images : rotation de l'Ascension (asc), ou bestiaire complet du préparateur classique
// (toutes les races sauf les invocations de classe, avec l'origine des monstres pour les filtrer)
async function monsterFamilies(asc) {
  const [mons, races, sups] = await Promise.all([X.getClass('Monsters'), X.getClass('MonsterRaces').catch(() => ({})), X.getClass('MonsterSuperRaces').catch(() => ({}))])
  const v = await X.assetsVersion(), by = {}
  for (const m of Object.values(mons)) if ((m.grades || []).length && m.nameId) (by[m.race] = by[m.race] || []).push(m)
  const keep = r => r.nameId && by[r.id] && (asc ? r.id > 1 && !FAMILY_SKIP.has(r.superRaceId) && !ASC_EXCLUDED.has(r.id) && !/^pnj/i.test(r.nameId) : r.id > 0)
  return Object.values(races).filter(keep).map(r => {
    const all = by[r.id].sort((a, b) => !!a.isBoss - !!b.isBoss || a.grades[0].level - b.grades[0].level)
    const common = all.filter(m => !m.isBoss && m.isVisibleInBestiary !== false), list = common.length ? common : all
    const lv = all.map(m => m.grades[m.grades.length - 1].level)
    return { id: r.id, name: r.nameId, zone: (sups[r.superRaceId] || {}).nameId || '', zoneId: r.superRaceId,
      count: common.length, bosses: all.filter(m => m.isBoss).map(m => m.nameId), min: Math.min(...lv), max: Math.max(...lv),
      images: list.slice(0, 3).map(m => `/assets/${v}/gfx/monsters/${m.id}.png`),
      origins: asc ? undefined : [...new Set(all.map(m => originOf(m, races) || 'classique'))],
      monsters: all.map(m => ({ id: m.id, name: m.nameId, boss: !!m.isBoss, level: m.grades[m.grades.length - 1].level, image: `/assets/${v}/gfx/monsters/${m.id}.png` })) }
  }).sort((a, b) => a.name.localeCompare(b.name, 'fr'))
}
// monstres d'une famille, au format de la recherche (grades, origine, fiabilité des caractéristiques) pour les ajouter au scénario
async function familyMonsters(raceId) {
  const [mons, races] = await Promise.all([X.getClass('Monsters'), X.getClass('MonsterRaces').catch(() => ({}))])
  const v = await X.assetsVersion()
  return Object.values(mons).filter(m => m.race === raceId && (m.grades || []).length && m.nameId)
    .sort((a, b) => !!a.isBoss - !!b.isBoss || a.grades[0].level - b.grades[0].level).map(m => ({
      id: m.id, name: m.nameId, race: (races[m.race] || {}).nameId || '', boss: !!m.isBoss, origin: originOf(m, races), stats: statSource(m.id),
      grades: m.grades.map(g => ({ grade: g.grade, level: g.level, life: g.lifePoints, ap: g.actionPoints, mp: g.movementPoints })),
      image: `/assets/${v}/gfx/monsters/${m.id}.png` }))
}

async function ascParse(text) {
  const [floors, pool, mons, races] = await Promise.all([ascFloors(), ascChallenges(), X.getClass('Monsters'), X.getClass('MonsterRaces').catch(() => ({}))])
  const warnings = [], families = {}, perFloor = {}
  let mode = 'classique', title = ''
  const raceList = Object.values(races).filter(r => r.nameId && r.id > 1)
  const monList = Object.values(mons).filter(m => m.nameId && (m.grades || []).length)
  const sing = s => s.replace(/(s|x)\b/g, '')
  const findMonster = q => {
    const id = /#(\d+)\s*$/.exec(q)
    if (id) return mons[id[1]]
    const n = norm(q)
    const pick = l => l.sort((a, b) => (!!originOf(a, races) - !!originOf(b, races)) || ((b.isVisibleInBestiary !== false) - (a.isVisibleInBestiary !== false)))[0]
    return pick(monList.filter(m => norm(m.nameId) === n)) || pick(monList.filter(m => norm(m.nameId).startsWith(n)))
  }
  const findRace = q => {
    const id = /#(\d+)\s*$/.exec(q)
    if (id) return races[id[1]]
    const n = norm(q)
    const r = raceList.find(r => norm(r.nameId) === n) || raceList.find(r => sing(norm(r.nameId)) === sing(n)) ||
      raceList.filter(r => norm(r.nameId).includes(n)).sort((a, b) => a.nameId.length - b.nameId.length)[0]
    if (r) return r
    const m = findMonster(q)
    return m && races[m.race]
  }
  for (const [i, raw] of String(text || '').split(/\r?\n/).entries()) {
    const line = raw.replace(/\s+#(?!\d).*$/, '').trim() // commentaire en fin de ligne (« #123 » est un identifiant)
    if (!line) continue
    if (line.startsWith('#')) { if (!title) title = line.replace(/^#+\s*/, ''); continue }
    const sect = /^\[(.+)\]$/.exec(line)
    if (sect) { mode = /cauch/i.test(sect[1]) ? 'cauchemar' : 'classique'; continue }
    const m = /^([PE])\s*(\d+)(?:\s*-\s*(\d+))?\s*[=:]\s*(.*)$/i.exec(line)
    if (!m) { warnings.push(`ligne ${i + 1} : « ${line} » non comprise (attendu P1 = … ou E1 = …)`); continue }
    const a = Number(m[2]), b = Math.max(a, Number(m[3] || m[2])), rest = m[4].trim()
    if (m[1].toUpperCase() === 'P') {
      const r = findRace(rest)
      if (!r) { warnings.push(`ligne ${i + 1} : famille « ${rest} » inconnue`); continue }
      if (ASC_EXCLUDED.has(r.id)) warnings.push(`ligne ${i + 1} : la famille ${r.nameId} n'apparaît pas dans l'Ascension`)
      // en Cauchemar, P1 à P18 = paliers 19 à 36 des données (étages 51 à 100)
      for (let p = a; p <= b; p++) families[mode === 'cauchemar' && p <= 18 ? p + 18 : p] = { id: r.id, name: r.nameId }
      continue
    }
    const [chPart, monPart] = rest.split('/')
    const challenges = chPart.split(',').map(s => s.trim()).filter(Boolean).map(s => {
      const c = pool.find(c => norm(c.name) === norm(s)) || pool.find(c => norm(c.name).startsWith(norm(s)))
      if (!c) warnings.push(`ligne ${i + 1} : défi « ${s} » inconnu`)
      return c && { name: c.name, id: c.id, points: c.points }
    }).filter(Boolean)
    if (challenges.length > 5) warnings.push(`ligne ${i + 1} : plus de 5 défis, seuls les 5 premiers sont gardés`)
    const monsters = []
    for (const s of (monPart || '').split(',').map(s => s.trim()).filter(Boolean)) {
      const x = /^(.*?)\s*(?:x\s*(\d+))?$/i.exec(s), mo = findMonster(x[1])
      if (!mo) { warnings.push(`ligne ${i + 1} : monstre « ${x[1]} » inconnu`); continue }
      for (let k = 0; k < Math.min(8, Number(x[2]) || 1); k++) monsters.push(mo.id)
    }
    for (let e = a; e <= b; e++) perFloor[e] = { challenges: challenges.slice(0, 5), monsters }
  }
  return { title, warnings, floors: floors.map(f => {
    const own = perFloor[f.floor] || { challenges: [], monsters: [] }
    return { ...f, family: families[f.palier] || null, challenges: own.challenges, monsters: own.monsters.length ? own.monsters : null }
  }) }
}

// monstres d'un étage sans liste exacte : 4 ou 5 monstres de la famille (son boss en premier sur l'étage de boss),
// tirés avec une graine fixe par étage et par famille : le même étage donne toujours le même groupe
function ascDraw(f, mons, races) {
  const fam = Object.values(mons).filter(m => m.race === f.family.id && (m.grades || []).length && m.nameId && !originOf(m, races))
  const boss = fam.filter(m => m.isBoss), common = fam.filter(m => !m.isBoss && m.isVisibleInBestiary !== false)
  const list = common.length ? common : fam.filter(m => !m.isBoss)
  let seed = f.floor * 7919 + f.family.id * 104729
  const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n) }
  const out = f.boss === 'famille' && boss.length ? [boss[rnd(boss.length)].id] : []
  const count = 4 + rnd(2)
  while (list.length && out.length < count) out.push(list[rnd(list.length)].id)
  return out
}

async function ascension(method, arg, sub, body) {
  const d = ascRead()
  if (method === 'POST' && !arg) ascWrite({ ...d, text: String(body.text || '').slice(0, 20000), savedAt: Date.now() })
  // disposition d'un étage (obstacles et cases de départ de la rotation en cours) : gardée d'un essai à l'autre
  if (method === 'POST' && arg === 'disposition') {
    const n = Number(sub)
    if (!(n >= 1 && n <= 100)) return fail('Étage inconnu.')
    d.layouts = d.layouts || {}
    if (body.clear) delete d.layouts[n]
    else d.layouts[n] = { mapId: Number(body.mapId) || null, terrain: body.terrain || {}, playerCells: (body.playerCells || []).map(Number), monsterCells: (body.monsterCells || []).map(Number) }
    ascWrite(d)
    return { ok: true }
  }
  // arène choisie pour un étage (ou tout son palier) ; mapId vide = carte « Palier X - étage Y » des données
  if (method === 'POST' && arg === 'arene') {
    const n = Number(sub), floors = await ascFloors(), f = floors.find(x => x.floor === n)
    if (!f) return fail('Étage inconnu.')
    const id = Number(body.mapId) || 0
    if (id && !(await ascArenas()).some(a => a.id === id)) return fail('Cette carte n\'est pas une arène de l\'Ascension.')
    d.arenas = d.arenas || {}
    for (const x of body.palier ? floors.filter(y => y.palier === f.palier) : [f]) { if (id) d.arenas[x.floor] = id; else delete d.arenas[x.floor] }
    ascWrite(d)
    return { ok: true }
  }
  if (arg === 'arenes') return ascArenas()
  if (arg === 'familles') return ascFamilies()
  const cur = ascRead(), parsed = await ascParse(cur.text)
  const [mons, races] = await Promise.all([X.getClass('Monsters'), X.getClass('MonsterRaces').catch(() => ({}))])
  if (arg === 'etage') {
    const f = parsed.floors.find(x => x.floor === Number(sub))
    if (!f) return fail('Étage inconnu.', 404)
    const ids = f.monsters || (f.family ? ascDraw(f, mons, races) : [])
    if (!ids.length) return fail(`Étage ${f.floor} : la rotation ne donne ni sa famille (ligne P${f.palier > 18 ? f.palier - 18 : f.palier}) ni ses monstres (ligne E${f.floor}).`)
    const v = await X.assetsVersion()
    // arène choisie, sinon carte de l'étage ; une disposition gardée sur une autre carte ne s'applique pas
    const mapId = (cur.arenas || {})[f.floor] || f.mapId, lay = (cur.layouts || {})[f.floor]
    return { id: 'ascension-' + f.floor, name: `Ascension – étage ${f.floor}`, mapId, kind: 'ascension',
      layout: lay && (lay.mapId || f.mapId) === mapId ? lay : null,
      // arène : le décor de l'étage s'affiche avec ses obstacles (obstacleMapId du client)
      ascension: { floor: f.floor, mode: f.mode, level: f.level, challenges: f.challenges, ...(mapId !== f.mapId ? { decor: f.mapId } : {}) },
      monsters: ids.map(id => mons[id]).filter(Boolean).map(m => ({
        id: m.id, name: m.nameId, boss: !!m.isBoss, origin: originOf(m, races), stats: statSource(m.id),
        level: f.level, // comme le jeu : tous les monstres de l'étage au niveau de l'étage
        grades: m.grades.map(g => ({ grade: g.grade, level: g.level, life: g.lifePoints, ap: g.actionPoints, mp: g.movementPoints })),
        image: `/assets/${v}/gfx/monsters/${m.id}.png` })) }
  }
  return { text: cur.text || '', example: ASC_EXAMPLE, title: parsed.title, warnings: parsed.warnings, savedAt: cur.savedAt || null,
    layouts: Object.keys(cur.layouts || {}).map(Number), arenas: cur.arenas || {},
    floors: parsed.floors.map(f => ({ ...f, monsterIds: f.monsters, monsters: f.monsters && f.monsters.map(id => (mons[id] || {}).nameId) })),
    challenges: await ascChallenges() }
}

// ------------------------------------------------------------------ apparences à revoir (outil de développement, labo/peaux.html)
// Objets (coiffe, cape, bouclier et leurs apparats) sans peau connue dans donnees/apparences.json, avec les peaux libres de la
// même catégorie (donnees/peaux_index.json, outils/peaux_scan.js) et la plage de numéros des objets voisins. La page classe les
// candidates par couleur contre l'icône ; le choix (ou « aucune ») est enregistré par POST.
const PEAU_CAT = { 7: 'bouclier', 24: 'bouclier', 10: 'coiffe', 26: 'coiffe', 11: 'cape', 27: 'cape' }
async function peauxReview(method, body) {
  const file = path.join(__dirname, 'donnees', 'apparences.json'), idx = path.join(__dirname, 'donnees', 'peaux_index.json')
  if (!fs.existsSync(idx)) return fail('donnees/peaux_index.json absent : lancer node outils/peaux_scan.js (serveur lancé).')
  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  data.revue = data.revue || { choisies: {}, aucune: {} }
  if (method === 'POST') {
    const gid = Number(body.gid), skin = body.skin == null ? null : Number(body.skin)
    if (!(gid > 0)) return fail('Objet manquant.')
    // annuler un choix fait dans la page : l'objet redevient à revoir
    if (data.revue.choisies[gid]) delete data.items[gid]
    delete data.revue.aucune[gid]; delete data.revue.choisies[gid]
    if (!body.undo) { if (skin > 0) { data.items[gid] = skin; data.revue.choisies[gid] = skin } else data.revue.aucune[gid] = true }
    fs.writeFileSync(file, JSON.stringify(data))
    return { ok: true }
  }
  const items = await X.getClass('Items'), types = await X.getClass('ItemTypes'), index = JSON.parse(fs.readFileSync(idx, 'utf8'))
  const used = new Set(Object.values(data.items).map(Number))
  const free = { bouclier: [], cape: [], coiffe: [] }
  for (const [n, v] of Object.entries(index)) if (v && free[v.cat] && !used.has(Number(n))) free[v.cat].push(Number(n))
  const known = Object.entries(data.items).map(([g, k]) => [Number(g), Number(k)])
  const todo = []
  for (const it of Object.values(items)) {
    const t = types[it.typeId], cat = t && PEAU_CAT[t.superTypeId]
    if (!cat || !it.nameId || data.items[it.id] || data.revue.aucune[it.id]) continue
    if (it.appearanceId > 0) continue
    const near = known.map(x => [Math.abs(x[0] - it.id), x[1]]).sort((a, b) => a[0] - b[0]).slice(0, 8).map(x => x[1])
    todo.push({ gid: it.id, name: it.nameId, level: it.level, icon: it.iconId, cat, near: near.length ? [Math.min(...near) - 80, Math.max(...near) + 80] : null })
  }
  todo.sort((a, b) => a.gid - b.gid)
  return { version: await X.assetsVersion(), free, todo, done: Object.keys(data.revue.choisies).length, none: Object.keys(data.revue.aucune).length }
}

// ------------------------------------------------------------------ routeur
exports.api = async function (method, route, q, body) {
  const [head, arg] = route.split('/')
  if (head === 'status') return status()
  // journal du serveur (labo.log) pour les tests par script : lignes après « since », filtrées par « grep » (expression régulière)
  if (head === 'log') {
    let lines = []
    try { lines = require('fs').readFileSync(require('path').join(X.DATA || __dirname, 'labo.log'), 'utf8').split(/\r?\n/).filter(Boolean) } catch (e) {}
    const since = Number(q.since) || 0, re = q.grep ? new RegExp(q.grep, 'i') : null
    return { total: lines.length, lines: lines.slice(since).filter(l => !re || re.test(l)).slice(-300) }
  }
  if (head === 'maps') return searchMaps(q.q, q.offset)
  if (head === 'map') return mapDetail(Number(arg))
  if (head === 'monsters') return searchMonsters(q.q)
  if (head === 'bestiaire') return arg ? familyMonsters(Number(arg)) : monsterFamilies(false)
  if (head === 'breeds') return listBreeds()
  if (head === 'presets') return listPresets(q.q)
  if (head === 'ascension') return ascension(method, arg, route.split('/')[2], body || {})
  if (head === 'succes') return listAchievements(q.monsters)
  if (head === 'challenges') { const C = require('./fight').CHALLENGES; const all = await X.getClass('Challenge').catch(() => ({}))
    return Object.keys(C).map(Number).map(id => ({ id, name: C[id], desc: String((all[id] || {}).descriptionId || '').replace(/<[^>]+>/g, '').split('\n')[0] })) }
  if (head === 'slots') return SLOTS.map(({ pos, key, name }) => ({ pos, key, name }))
  if (head === 'items') return searchItems(q.q, q.pos, q.ids, q.offset)
  if (head === 'item') return itemDetail(Number(arg))
  if (head === 'dofusbook' && method === 'POST') return dofusbook(body || {})
  if (head === 'dtstuff' && method === 'POST') return dtstuff(body || {})
  if (head === 'peaux') return peauxReview(method, body || {})
  if (head === 'statkeys') return Object.entries(STAT_NAMES).map(([k, name]) => ({ k, name }))
  if (head === 'preview' && method === 'POST') return preview(body)
  if (head === 'ordre' && method === 'POST') return { order: await initiativePreview(body || {}) }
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
  if (head === 'partage' && method === 'POST') return shareImport(body || {})
  if (head === 'perso' && method === 'POST') {
    const err = await X.getGame().labSetBreed(currentSession(), Number(body.breed), !!body.sex, Number(body.lineage) || 0)
    return err ? fail(err, 409) : status()
  }
  if (head === 'states') return states(method, arg, route.split('/')[2], body)
  if (head === 'pi') { const s = currentSession(); return s ? require('./fight').piMap(s) : { comte: false } }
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
