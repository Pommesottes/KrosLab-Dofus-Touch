const path = require('path'), fs = require('fs')
const cache = {}
const { getClass } = require('./donnees')
const CELL_POS = []; { let sx = 0, sy = 0, cell = 0; for (let a = 0; a < 20; a++) { for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sx++; for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sy-- } }
const dist = (a, b) => { const p = CELL_POS[a], q = CELL_POS[b]; return Math.abs(p.x - q.x) + Math.abs(p.y - q.y) }
const fight = require('../fight.js')
const sent = []
fight.init({ T: (t, o) => ({ _type: t, ...o }), dist, cellPos: c => CELL_POS[c], coordToCell: (x, y) => (x - y) * 14 + y + Math.floor((x - y) / 2),
  getClass, log: (...a) => console.log('LOG', ...a), info: () => {}, statsMessage: async () => ({ stats: {} }), parseLook: () => ({}) })
const map = { cells: Array.from({ length: 560 }, () => ({ l: 3 })) }
const mk = (id, team, cell, extra) => ({ id, team, isPlayer: team === 0, cell, dir: 1, alive: true, life: 500, maxLife: 500, ap: 6, maxAp: 6, mp: 3, maxMp: 3,
  res: { neutral: 0, earth: 0, water: 0, air: 0, fire: 0 }, fixedRes: { neutral: 0, earth: 0, water: 0, air: 0, fire: 0 },
  carac: { strength: 0, intelligence: 0, chance: 0, agility: 0, wisdom: 0, power: 0, damages: 0, heal: 0, crit: 0, range: 0 }, buffs: [], ...extra })
;(async () => {
  const monsters = await getClass('Monsters')
  const pick = name => Object.values(monsters).find(m => m.nameId === name)
  for (const name of [process.argv[2] || 'Bouftou', process.argv[3] || 'Tofu']) {
    const m = pick(name); if (!m) { console.log('?', name); continue }
    const g = m.grades[m.grades.length - 1]
    const player = mk(1, 0, 300, { character: { name: 'Toi', level: 100 }, spells: {} })
    const mon = mk(-1, 1, 160, { ap: g.actionPoints, maxAp: g.actionPoints, mp: g.movementPoints, maxMp: g.movementPoints, life: g.lifePoints, maxLife: g.lifePoints,
      carac: { strength: g.strength || 0, intelligence: g.intelligence || 0, chance: g.chance || 0, agility: g.agility || 0, wisdom: 0, power: 0, damages: 0, heal: 0, crit: 0, range: 0 },
      monster: { id: m.id, grade: g.grade, level: g.level, name: m.nameId, spells: m.spells } })
    const friend = mk(-2, 1, 175, { life: 100, monster: { id: m.id, grade: 1, level: 1, name: 'pote', spells: [] } })
    const s = { send: (t, d) => sent.push(t), character: player.character }
    const f = { id: 1, mapId: 1, map, session: s, phase: 'fighting', lab: true, fighters: [player, mon, friend], timeline: [mon, player, friend], turn: 0, round: 1, started: Date.now(), cells: [[], []], marks: [], turnTime: 0, log: [] }
    s.fight = f
    sent.length = 0
    console.log(name, 'profil', await fight._aiProfile(f, mon))
    const t0 = Date.now()
    await fight._monsterTurn(f, mon)
    console.log(f.log.map(l => l.t).join('\n'))
    s.character = { ...player.character, id: 1 }; const err = await fight.labEdit(s, { id: player.id, life: 123, ap: 9, cell: 301 }); console.log('edit:', err, player.life, player.ap, player.cell, f.log[f.log.length - 1].t)
    console.log(name, 'sorts', m.spells.length, '->', sent.filter(x => /SpellCast|Movement|TurnEnd|LifePoints/.test(x)).join(' '), `| joueur ${player.life} PV, monstre case ${mon.cell} (dist ${dist(mon.cell, player.cell)}) | ${Date.now() - t0} ms`)
  }
  process.exit(0)
})().catch(e => { console.error(e); process.exit(1) })
