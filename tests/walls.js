const path = require('path'), fs = require('fs')
const { getClass } = require('./donnees')
const CELL_POS = []; { let sx = 0, sy = 0, cell = 0; for (let a = 0; a < 20; a++) { for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sx++; for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sy-- } }
const dist = (a, b) => { const p = CELL_POS[a], q = CELL_POS[b]; return Math.abs(p.x - q.x) + Math.abs(p.y - q.y) }
const fight = require('../fight.js')
const cellOf = (x, y) => CELL_POS.findIndex(p => p.x === x && p.y === y)
fight.init({ T: (t, o) => ({ _type: t, ...o }), dist, cellPos: c => CELL_POS[c], coordToCell: (x, y) => cellOf(x, y),
  getClass, log() {}, info() {}, statsMessage: async () => ({ stats: {} }), parseLook: () => ({}), setLife() {} })
const map = { cells: Array.from({ length: 560 }, () => ({ l: 3 })) }
const mk = (id, team, cell, extra) => ({ id, team, cell, dir: 1, alive: true, life: 500, maxLife: 500, ap: 6, maxAp: 6, mp: 6, maxMp: 6,
  res: { neutral: 0, earth: 0, water: 0, air: 0, fire: 0 }, fixedRes: { neutral: 0, earth: 0, water: 0, air: 0, fire: 0 },
  carac: { strength: 0, intelligence: 0, chance: 0, agility: 0, wisdom: 0, power: 0, damages: 0, heal: 0, crit: 0, range: 0 }, buffs: [], ...extra })
;(async () => {
  await fight._aiProfile({ fighters: [] }, { monster: { id: 1, spells: [] } }).catch(() => {}) // charge les données
  const p0 = CELL_POS[300]
  const rog = mk(1, 0, cellOf(p0.x - 2, p0.y), { isPlayer: true, character: { name: 'Roub', level: 200 } })
  const b1 = mk(-10, 0, 300, { summoner: 1, monster: { id: 3112, grade: 5, name: 'Explobombe' } })
  const b2 = mk(-11, 0, cellOf(p0.x + 4, p0.y), { summoner: 1, monster: { id: 3112, grade: 5, name: 'Explobombe' } })
  const foe = mk(-1, 1, cellOf(p0.x + 2, p0.y + 3), { monster: { id: 1, grade: 1, level: 50, name: 'Cible', spells: [] } })
  const sent = []
  const s = { send: (t, d) => sent.push([t, d]), character: rog.character }
  const f = { id: 1, map, session: s, phase: 'fighting', lab: true, fighters: [rog, b1, b2, foe], timeline: [rog, foe], turn: 0, round: 1, cells: [[], []], marks: [], log: [] }
  s.fight = f
  fight._updateWalls(f)
  console.log('murs', f.marks.map(m => m.cells.map(c => JSON.stringify(CELL_POS[c] && [CELL_POS[c].x - p0.x, CELL_POS[c].y - p0.y]))))
  // la cible traverse le mur
  const path = [0, 1, 2, 3].map(i => cellOf(p0.x + 2, p0.y + 3 - i))
  fight._moveFighter(f, foe, path)
  console.log('cible arrêtée en', CELL_POS[foe.cell].x - p0.x, CELL_POS[foe.cell].y - p0.y, 'PV', foe.life)
  fight._glyphsAtTurnStart(f, foe)
  console.log('début de tour dans le mur : PV', foe.life)
  b2.alive = false; fight._updateWalls(f)
  console.log('bombe détruite -> murs', f.marks.length)
  console.log(f.log.map(l => l.t).join('\n'))

  // ---- vérifications : jet minimal fixe, chaque cas repart d'un combat neuf
  const t = (name, ok) => { console.log(ok ? 'OK ' : 'ÉCHEC', name); if (!ok) process.exitCode = 1 }
  Math.random = () => 0
  const at = (dx, dy) => cellOf(p0.x + dx, p0.y + dy)
  const rel = c => [CELL_POS[c].x - p0.x, CELL_POS[c].y - p0.y].join()
  const bomb = (id, dx, dy, monsterId = 3112, combo = 0) => {
    const b = mk(id, 0, at(dx, dy), { summoner: 1, monster: { id: monsterId, grade: 5, name: 'Bombe' } })
    b.carac.spellPct = combo
    return b
  }
  const scene = (dx, dy, c1 = 0, c2 = 0, extra = []) => {
    const r = mk(1, 0, at(-2, 0), { isPlayer: true, character: { name: 'Roub', level: 200 } })
    const a = bomb(-10, 0, 0, 3112, c1), b = bomb(-11, 4, 0, 3112, c2)
    const e = mk(-1, 1, at(dx, dy), { monster: { id: 1, grade: 1, level: 50, name: 'Cible', spells: [] } })
    const ss = { send() {}, character: r.character }
    const ff = { id: 1, map, session: ss, phase: 'fighting', lab: true, fighters: [r, a, b, e, ...extra], timeline: [r, e], turn: 0, round: 1, cells: [[], []], marks: [], log: [] }
    ss.fight = ff
    fight._updateWalls(ff)
    const formed = 500 - e.life // dégâts reçus à la formation du mur
    e.life = 500
    return { ff, a, b, e, r, formed }
  }
  const hitBy = (combo1, combo2, extra) => { // PV perdus en commençant son tour dans le mur
    const { ff, e } = scene(2, 0, combo1, combo2, extra)
    fight._glyphsAtTurnStart(ff, e)
    return 500 - e.life
  }
  const base = hitBy(0, 0)
  t(`dégâts de base mesurés (${base})`, base > 0)

  { // formation : qui est déjà sur les cases le subit une fois, pas ceux à côté
    const on = scene(2, 0)
    t('mur formé sur une cible : dégâts', on.formed === base)
    fight._updateWalls(on.ff)
    t('mur déjà formé : pas de nouveau déclenchement', on.e.life === 500)
    t('mur formé à côté : rien', scene(2, 1).formed === 0)
  }
  { // poussée de l'extérieur : arrêt sur le mur, dégâts du mur, pas de dommages de poussée
    const { ff, e, r } = scene(2, 2)
    r.cell = at(2, 3)
    fight._pushTarget(ff, r, e, 5, false)
    t('poussée arrêtée sur le mur', rel(e.cell) === '2,0')
    t('poussée : dégâts du mur seuls', 500 - e.life === base)
  }
  { // attirance : même arrêt
    const { ff, e, r } = scene(2, 3)
    r.cell = at(2, -2)
    fight._pushTarget(ff, r, e, 6, true)
    t('attirance arrêtée sur le mur', rel(e.cell) === '2,0' && 500 - e.life === base)
  }
  { // déjà dans le mur : glisser le long du même mur ne le déclenche pas
    const { ff, e, a } = scene(1, 0)
    fight._pushTarget(ff, a, e, 1, false)
    t('poussée le long du mur : pas de déclenchement', rel(e.cell) === '2,0' && e.life === 500)
  }
  { // une bombe du même type n'est pas arrêtée par son mur
    const own = bomb(-12, 2, 2)
    const { ff, r } = scene(9, 9, 0, 0, [own])
    r.cell = at(2, 3)
    fight._pushTarget(ff, r, own, 3, false)
    t('bombe du même type : traverse le mur', rel(own.cell) === '2,-1' && own.life === 500)
  }
  { // un piège arrête aussi la poussée, puis disparaît
    const { ff, e, r } = scene(6, 3)
    r.cell = at(6, 4)
    const c = at(6, 2)
    ff.marks.push({ id: 99, trap: true, team: 0, author: 1, spellId: 0, grade: 1, mask: 'a,A', center: c, cells: [c], turns: 9 })
    fight._pushTarget(ff, r, e, 3, false)
    t('poussée arrêtée sur un piège', rel(e.cell) === '6,2' && !ff.marks.some(m => m.id === 99))
  }
  { // fin de tour
    const { ff, e } = scene(2, 0)
    ff.turn = 1
    fight._endTurn(ff, e)
    t('fin de tour dans le mur : dégâts', 500 - e.life === base)
    const out = scene(2, 1)
    out.ff.turn = 1
    fight._endTurn(out.ff, out.e)
    t('fin de tour hors du mur : rien', out.e.life === 500)
  }
  // combo : additionné sur la chaîne, seulement pour le type du mur
  t('combo des deux bombes du mur (+100 %)', hitBy(40, 60) === Math.floor(base * 2))
  t('combo : bombe du même type liée (+150 %)', hitBy(40, 60, [bomb(-12, 0, -2, 3112, 50)]) === Math.floor(base * 2.5))
  t('combo : autre type ignoré', hitBy(40, 60, [bomb(-12, 0, -2, 3113, 500)]) === Math.floor(base * 2))
  t('combo : bombe hors de la chaîne ignorée', hitBy(40, 60, [bomb(-12, 7, 3, 3112, 500)]) === Math.floor(base * 2))
})().then(() => process.exit(process.exitCode || 0)) // la fin de combat lance des minuteries côté moteur
