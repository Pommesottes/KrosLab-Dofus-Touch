const path = require('path'), fs = require('fs')
const { getClass } = require('./donnees')
const CELL_POS = []; { let sx = 0, sy = 0, cell = 0; for (let a = 0; a < 20; a++) { for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sx++; for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sy-- } }
const dist = (a, b) => { const p = CELL_POS[a], q = CELL_POS[b]; return Math.abs(p.x - q.x) + Math.abs(p.y - q.y) }
const F = require('../fight.js'), B = F._boss
const cellOf = (x, y) => CELL_POS.findIndex(p => p.x === x && p.y === y)
F.init({ T: (t, o) => ({ _type: t, ...o }), dist, cellPos: c => CELL_POS[c], coordToCell: (x, y) => cellOf(x, y), getClass, log() {}, info() {}, statsMessage: async () => ({ stats: {} }), parseLook: () => ({}), setLife() {} })
const map = { cells: Array.from({ length: 560 }, () => ({ l: 3 })) }
const mk = (id, team, cell, extra) => ({ id, team, cell, dir: 1, alive: true, life: 5000, maxLife: 5000, ap: 6, maxAp: 6, mp: 6, maxMp: 6,
  res: { neutral: 0, earth: 0, water: 0, air: 0, fire: 0 }, fixedRes: { neutral: 0, earth: 0, water: 0, air: 0, fire: 0 }, carac: {}, buffs: [], ...extra })
const p0 = CELL_POS[300], at = (dx, dy) => cellOf(p0.x + dx, p0.y + dy), rel = c => [CELL_POS[c].x - p0.x, CELL_POS[c].y - p0.y].join(',')
const pl = (id, cell, x) => mk(id, 0, cell, { isPlayer: true, character: { name: 'J' + id, level: 200 }, ...x })
const hb = cell => mk(-1, 1, cell, { monster: { id: 3416, grade: 5, level: 220, name: 'Comte', spells: [] } })
function setup(fighters, round) { const s = { send() {} }; const f = { map, session: s, phase: 'fighting', fighters, timeline: fighters, turn: 0, round, cells: [[], []], marks: [], log: [] }; s.fight = f; B.bossStart(f); return f }
const t = (n, ok) => console.log(ok ? 'OK ' : 'ÉCHEC', n)
;(async () => {
  await F._aiProfile({ fighters: [] }, { monster: { id: 1, spells: [] } }).catch(() => {})
  { const a = pl(1, at(0, 0)), h = hb(at(2, 0)); const f = setup([a, h], 1)
    B.loseLife(f, a, h, 100, 99); t('impair : attaquant tourne autour du Comte (→ 4,0)', rel(a.cell) === '4,0' && h.life === 5000) }
  { const a = pl(1, at(0, 0)), h = hb(at(2, 0)); const f = setup([a, h], 2)
    B.loseLife(f, a, h, 100, 99); t('pair, case libre : Comte va en -2,0, reste invulnérable', rel(h.cell) === '-2,0' && B.hasState(h, 56)) }
  { const a = pl(1, at(0, 0)), b = pl(2, at(-2, 0)), h = hb(at(2, 0)); const f = setup([a, b, h], 2)
    B.loseLife(f, a, h, 100, 99); t('pair, téléfrag : échange, vulnérable, +100 dmg', rel(h.cell) === '-2,0' && rel(b.cell) === '2,0' && !B.hasState(h, 56) && b.buffs.some(x => x.effectId === 112))
    B.loseLife(f, a, h, 100, 99); t('vulnérable : prend les dégâts', h.life < 5000)
    f._pullAfter = h; B.hareRapprochement(f); t('Rapprochement : attire les alignés', rel(a.cell) === '1,0' && rel(b.cell) === '0,0') }
  { const a = pl(1, at(0, 0)), h = hb(at(2, 0)); const f = setup([a, h], 2); map.cells[at(-2, 0)] = { l: 0 }
    B.loseLife(f, a, h, 100, 99); t('rotation impossible : équipe morte', !a.alive); map.cells[at(-2, 0)] = { l: 3 } }
  { t('rotation π/2 de (2,0) autour de (0,0)', rel(B.rotateCell(at(0, 0), at(2, 0), 2)) === '0,-2' || rel(B.rotateCell(at(0, 0), at(2, 0), 2)) === '0,2')
    t('rotation π de (2,0)', rel(B.rotateCell(at(0, 0), at(2, 0), 4)) === '-2,0') }
  { const a = pl(1, at(0, 0)), h = hb(at(5, 0)); const f = setup([a, h], 1); B.bossTurnStart(f, a); t('confusion appliquée', a.buffs.some(b => b.kind === 'confusion')); console.log(f.log.map(l => l.t).join('\n')) }
})().then(() => process.exit(0)) // la fin de combat lance des minuteries côté moteur
