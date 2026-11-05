const path = require('path'), fs = require('fs')
const { getClass } = require('./donnees')
const CELL_POS = []; { let sx = 0, sy = 0, cell = 0; for (let a = 0; a < 20; a++) { for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sx++; for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sy-- } }
const dist = (a, b) => { const p = CELL_POS[a], q = CELL_POS[b]; return Math.abs(p.x - q.x) + Math.abs(p.y - q.y) }
const F = require('../fight.js'), B = F._boss
const cellOf = (x, y) => CELL_POS.findIndex(p => p.x === x && p.y === y)
F.init({ T: (t, o) => ({ _type: t, ...o }), dist, cellPos: c => CELL_POS[c], coordToCell: (x, y) => cellOf(x, y), getClass, log() {}, info() {}, statsMessage: async () => ({ stats: {} }), parseLook: () => ({}), setLife() {} })
const map = { cells: Array.from({ length: 560 }, () => ({ l: 3 })) }
const mk = (id, team, cell, extra) => ({ id, team, cell, dir: 1, alive: true, life: 5000, maxLife: 5000, ap: 6, maxAp: 6, mp: 6, maxMp: 6,
  res: { neutral: 0, earth: 0, water: 0, air: 0, fire: 0 }, fixedRes: { neutral: 0, earth: 0, water: 0, air: 0, fire: 0 },
  carac: {}, buffs: [], ...extra })
const p0 = CELL_POS[300], at = (dx, dy) => cellOf(p0.x + dx, p0.y + dy)
const pl = (id, cell) => mk(id, 0, cell, { isPlayer: true, character: { name: 'J' + id, level: 200 } })
const mon = (id, mid, cell, name) => mk(id, 1, cell, { monster: { id: mid, grade: 5, level: 220, name, spells: [] } })
function setup(fighters) { const s = { send() {} }; const f = { map, session: s, phase: 'fighting', fighters, timeline: fighters, turn: 0, round: 1, cells: [[], []], marks: [], log: [] }; s.fight = f; B.bossStart(f); return f }
;(async () => {
  await F._aiProfile({ fighters: [] }, { monster: { id: 1, spells: [] } }).catch(() => {})
  const t = (name, ok) => console.log(ok ? 'OK ' : 'ÉCHEC', name)
  { // Klime : pousser un allié contre lui
    const a = pl(1, at(0, 0)), b = pl(2, at(1, 0)), k = mon(-1, 3384, at(3, 0), 'Klime')
    const f = setup([a, b, k]); t('Klime invulnérable au départ', B.hasState(k, 56))
    B.loseLife(f, a, k, 100, 99); t('Klime ne prend pas de dégâts', k.life === 5000)
    B.pushTarget(f, a, b, 3, false); t('Klime vulnérable après allié poussé contre lui', !B.hasState(k, 56))
    B.loseLife(f, a, k, 100, 99); t('Klime prend des dégâts', k.life < 5000)
    B.bossTurnStart(f, a); t('Klime redevient invulnérable au tour suivant du joueur', B.hasState(k, 56))
  }
  { // Nileza : dommages de poussée
    const a = pl(1, at(0, 0)), n = mon(-1, 3397, at(1, 0), 'Nileza'), wall = mon(-2, 999, at(3, 0), 'Mob')
    const f = setup([a, n, wall]); B.pushTarget(f, a, n, 4, false); t('Nileza vulnérable après poussée bloquée', !B.hasState(n, 56))
  }
  { // Frizz : onde secondaire
    const a = pl(1, at(0, 0)), b = pl(2, at(1, 0)), fr = mon(-1, 3391, at(6, 0), 'Frizz'), m = mon(-2, 999, at(0, 5), 'Mob')
    const f = setup([a, b, fr, m]); t('monstres de Frizz invulnérables', B.hasState(m, 56) && B.hasState(fr, 56))
    B.pushTarget(f, a, b, 2, false); t('Frizz touchée par l\'onde (3 cases après)', !B.hasState(fr, 56))
  }
  { // Sylargh
    const a = pl(1, at(0, 0)), s = mon(-1, 3409, at(8, 0), 'Sylargh'), m = mon(-2, 999, at(1, 0), 'Mob')
    const f = setup([a, s, m]); B.kill(f, a, m); B.bossTurnStart(f, s); t('Sylargh ramène le mort', m.alive && m.revivedBy === s.id)
    B.kill(f, a, m); t('résurrection tuée à 7 cases : vulnérable', !B.hasState(s, 56))
    console.log(f.log.map(l=>l.t).join('\n'))
  }
})().then(() => process.exit(0)) // la fin de combat lance des minuteries côté moteur
