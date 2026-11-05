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
  console.log(f.log.join('\n'))
})().then(() => process.exit(0)) // la fin de combat lance des minuteries côté moteur
