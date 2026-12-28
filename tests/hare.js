const path = require('path'), fs = require('fs')
const { getClass } = require('./donnees')
const CELL_POS = []; { let sx = 0, sy = 0, cell = 0; for (let a = 0; a < 20; a++) { for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sx++; for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sy-- } }
const dist = (a, b) => { const p = CELL_POS[a], q = CELL_POS[b]; return Math.abs(p.x - q.x) + Math.abs(p.y - q.y) }
const F = require('../fight.js'), B = F._boss
const cellOf = (x, y) => CELL_POS.findIndex(p => p.x === x && p.y === y)
F.init({ T: (t, o) => ({ _type: t, ...o }), dist, cellPos: c => CELL_POS[c], coordToCell: (x, y) => cellOf(x, y), getClass, log() {}, info() {}, statsMessage: async () => ({ stats: {} }), parseLook: () => ({}), setLife() {}, xpPreview: () => ({}), world: { groups: {} }, sendMap() {}, labEnded() {}, refreshStats: async () => {} })
const map = { cells: Array.from({ length: 560 }, () => ({ l: 3 })) }
const mk = (id, team, cell, extra) => ({ id, team, cell, dir: 1, alive: true, life: 5000, maxLife: 5000, ap: 6, maxAp: 6, mp: 6, maxMp: 6,
  res: { neutral: 0, earth: 0, water: 0, air: 0, fire: 0 }, fixedRes: { neutral: 0, earth: 0, water: 0, air: 0, fire: 0 }, carac: {}, buffs: [], ...extra })
const p0 = CELL_POS[300], at = (dx, dy) => cellOf(p0.x + dx, p0.y + dy), rel = c => [CELL_POS[c].x - p0.x, CELL_POS[c].y - p0.y].join(',')
const pl = (id, cell, x) => mk(id, 0, cell, { isPlayer: true, character: { name: 'J' + id, level: 200 }, ...x })
const hb = cell => mk(-1, 1, cell, { monster: { id: 3416, grade: 5, level: 220, name: 'Comte', spells: [] } })
function setup(fighters, round) { const s = { send() {} }; const f = { map, session: s, phase: 'fighting', fighters, timeline: fighters, turn: 0, round, cells: [[], []], marks: [], log: [] }; s.fight = f; B.bossStart(f); return f }
const t = (n, ok) => { console.log(ok ? 'OK ' : 'ÉCHEC', n); if (!ok) process.exitCode = 1 }
;(async () => {
  await F._aiProfile({ fighters: [] }, { monster: { id: 1, spells: [] } }).catch(() => {})
  { const a = pl(1, at(0, 0)), h = hb(at(2, 0)); const f = setup([a, h], 1)
    B.loseLife(f, a, h, 100, 99); t('impair : attaquant tourne autour du Comte (→ 4,0)', rel(a.cell) === '4,0' && h.life === 5000) }
  { const a = pl(1, at(0, 0)), h = hb(at(2, 0)); const f = setup([a, h], 2)
    B.loseLife(f, a, h, 100, 99); t('pair, case libre : Comte va en -2,0, reste invulnérable', rel(h.cell) === '-2,0' && B.hasState(h, 56)) }
  { const a = pl(1, at(0, 0)), b = pl(2, at(-2, 0)), h = hb(at(2, 0)); const f = setup([a, b, h], 2)
    B.loseLife(f, a, h, 100, 99); t('pair, téléfrag : échange, vulnérable, +100 dmg', rel(h.cell) === '-2,0' && rel(b.cell) === '2,0' && !B.hasState(h, 56) && b.buffs.some(x => x.effectId === 112))
    B.loseLife(f, a, h, 100, 99); t('vulnérable : prend les dégâts', h.life < 5000) }
  { const a = pl(1, at(0, 0)), h = hb(at(2, 0)); const f = setup([a, h], 2); map.cells[at(-2, 0)] = { l: 0 }
    B.loseLife(f, a, h, 100, 99); t('rotation impossible : équipe morte', !a.alive); map.cells[at(-2, 0)] = { l: 3 } }
  { const a = pl(1, at(0, 0)), bo = mk(5, 0, at(-2, 0), { summoner: a, monster: { id: 3112, grade: 1, level: 1, name: 'Bombe', spells: [] } }), m = mk(-6, 1, at(3, 0), { monster: { id: 999, grade: 1, level: 1, name: 'Mob', spells: [] } }), h = hb(at(2, 0)); const f = setup([a, bo, m, h], 2)
    B.loseLife(f, a, h, 100, 99); t('Gousset sur une invocation : Heure locale (701-800 Terre aux monstres proches, alliés morts)', m.life <= 5000 - 701 && m.life >= 5000 - 800 && !a.alive && !bo.alive && h.life === 5000); f.phase = 'ended' }
  { t('rotation π/2 de (2,0) autour de (0,0)', rel(B.rotateCell(at(0, 0), at(2, 0), 2)) === '0,-2' || rel(B.rotateCell(at(0, 0), at(2, 0), 2)) === '0,2')
    t('rotation π de (2,0)', rel(B.rotateCell(at(0, 0), at(2, 0), 4)) === '-2,0') }
  { const a = pl(1, at(0, 0)), h = hb(at(5, 0)); const f = setup([a, h], 1); B.bossTurnStart(f, a); t('confusion appliquée', a.buffs.some(b => b.kind === 'confusion')); console.log(f.log.map(l => l.t).join('\n')) }
  // Dernier Souffle finit à ce tour : PV rendus (21 % → 49 %), mais la confusion suit le % d'avant (−3π/2 et non −π)
  { const a = pl(1, at(0, 0), { life: 466, maxLife: 2197 }), h = hb(at(5, 0)); const f = setup([a, h], 5); f.sandbox = true
    a.buffs.push({ uid: 1, sourceId: 1, targetId: 1, turns: 1, spellId: 2810, effectId: 153, kind: 'stat', stat: 'vitality', delta: -1108 })
    await F._startTurn(f, a); const c = a.buffs.find(b => b.kind === 'confusion')
    t('confusion d’après les PV avant la fin de Dernier Souffle', a.maxLife === 3305 && a.life === 1574 && c && c.eighths === -6) }
  // approche sans pouvoir frapper, à égalité de pas : près de la ligne droite (vidéo du Comte, tour 6 : 254 → 299 et non 355,
  // 325 → 342 et non 398), mais au plus près à vol d'oiseau si l'écart est faible (tour 4 : 311 → 410 et non 409)
  for (const [n, id, from, mp, to, want] of [['Comte, tour 6', 3416, 254, 7, 348, 299], ['Granduk, tour 6', 3410, 325, 5, 348, 342], ['Comte, tour 5', 3416, 439, 5, 404, 428], ['Comte, tour 4', 3416, 311, 7, 494, 410]]) {
    const a = pl(1, to), m = mk(-1, 1, from, { ap: 0, maxAp: 0, mp, maxMp: mp, monster: { id, grade: 1, level: 200, name: n, spells: [] } })
    const f = { map, session: { send() {} }, phase: 'fighting', fighters: [a, m], timeline: [a, m], turn: 1, round: 6, cells: [[], []], marks: [], log: [], sandbox: true }; f.session.fight = f
    await F._monsterTurn(f, m); t('approche — ' + n + ' : ' + from + ' → ' + want, m.cell === want) }
  // à marche égale, la case de frappe la plus proche du personnage (vidéo du Comte, tour 7 : 299 → 345 et non 399)
  { const a = pl(1, 264, { life: 1811, maxLife: 3068 }), m = mk(-1, 1, 299, { ap: 20, maxAp: 20, mp: 7, maxMp: 7, monster: { id: 3416, grade: 1, level: 200, name: 'Comte', spells: [3653, 3655] } })
    const f = { map, session: { send() {} }, phase: 'fighting', fighters: [a, m], timeline: [a, m], turn: 1, round: 7, cells: [[], []], marks: [], log: [], sandbox: true }; f.session.fight = f
    const wall = [cellOf(21, -4), cellOf(21, -5), cellOf(21, -6)]; for (const c of wall) map.cells[c] = { l: 0 }
    await F._monsterTurn(f, m); for (const c of wall) map.cells[c] = { l: 3 }
    t('Comte, tour 7 : 299 → 345, puis Contretemps', m.cell === 345 && f.log.some(x => /Contretemps sur J1/.test(x.t))) }
  // Granduk, tour 7 : Hiboumerang d'abord, une Hibougie par ennemi en avançant, puis il s'éloigne
  { const a = pl(1, 264, { life: 1199, maxLife: 3007 }), bo = mk(-9, 0, 306, { summoner: 1, monster: { id: 3112, grade: 1, level: 1, name: 'Bombe', spells: [] } })
    const m = mk(-1, 1, 342, { ap: 12, maxAp: 12, mp: 5, maxMp: 5, monster: { id: 3410, grade: 5, level: 200, name: 'Granduk', spells: [3622, 3623, 3624] } })
    const f = { map, session: { send() {} }, phase: 'fighting', fighters: [a, bo, m], timeline: [a, bo, m], turn: 2, round: 7, cells: [[], []], marks: [], log: [], sandbox: true }; f.session.fight = f
    await F._monsterTurn(f, m); const l = f.log.map(x => x.t).filter(x => / lance /.test(x))
    t('Granduk, tour 7 : Hiboumerang puis deux Hibougie, et il finit à 11 cases', l.length === 3 && /Hiboumerang/.test(l[0]) && /Hibougie sur J1/.test(l[1]) && /Hibougie sur Bombe/.test(l[2]) && dist(m.cell, a.cell) === 11) }
  // tour 8 : le Comte frappe sans bouger l'ennemi le plus proche à portée, une bombe à 2 cases plutôt que le joueur à 4
  { const a = pl(1, 347, { life: 1491, maxLife: 3005 }), bo = mk(-9, 0, 346, { summoner: 1, life: 5000, monster: { id: 999, grade: 1, level: 1, name: 'Bombe', spells: [] } })
    const m = mk(-1, 1, 345, { ap: 5, maxAp: 5, mp: 7, maxMp: 7, buffs: [{ kind: 'state', state: 56, turns: 999, boss: true }], monster: { id: 3416, grade: 1, level: 200, name: 'Comte', spells: [3653, 3655] } })
    const f = { map, session: { send() {} }, phase: 'fighting', fighters: [a, bo, m], timeline: [a, bo, m], turn: 2, round: 8, cells: [[], []], marks: [], log: [], sandbox: true }; f.session.fight = f
    await F._monsterTurn(f, m); const l = f.log.map(x => x.t).filter(x => /^Comte /.test(x))
    t('Comte, tour 8 : Jaquemart sur la bombe la plus proche, sans marcher d’abord', /Jaquemart sur Bombe/.test(l[0] || '')) }
  // Gousset déclenché par une bombe pendant le tour du Comte : vulnérable pendant tout le tour suivant du joueur, pas après
  for (const late of [true, false]) {
    const a = pl(1, 347), bo = mk(-9, 0, 346, { summoner: 1 }), g = mk(-3, 1, 100), m = mk(-1, 1, 345, { buffs: [{ kind: 'state', state: 56, turns: 999, boss: true }], monster: { id: 3416, grade: 1, level: 200, name: 'Comte', spells: [] } })
    if (!late) { a.cell = 346; bo.cell = 347; bo.summoner = undefined }
    const f = { map, session: { send() {} }, phase: 'fighting', fighters: [a, bo, m, g], timeline: [a, bo, m, g], turn: 2, round: 8, cells: [[], []], marks: [], log: [], sandbox: true }; f.session.fight = f
    B.bossOnHit(f, late ? bo : a, m); const r = [!B.hasState(m, 56)]
    for (const x of [g, a, bo]) { B.bossTurnStart(f, x); r.push(!B.hasState(m, 56)) }
    t('Gousset par ' + (late ? 'une bombe : vulnérable pendant le tour du joueur' : 'le joueur : vulnérable jusqu’à son tour'), r.join() === (late ? 'true,true,true,false' : 'true,true,false,false')) }
  // Granduk, tour 8 : après avoir frappé, il recule tout droit (426 et non 342, à la même distance du joueur)
  { const a = pl(1, 345), m = mk(-1, 1, 385, { ap: 8, maxAp: 12, mp: 3, maxMp: 5, monster: { id: 3410, grade: 5, level: 200, name: 'Granduk', spells: [3622] } })
    const f = { map, session: { send() {} }, phase: 'fighting', fighters: [a, m], timeline: [a, m], turn: 1, round: 8, cells: [[], []], marks: [], log: [], sandbox: true }; f.session.fight = f
    await F._monsterTurn(f, m); t('Granduk, tour 8 : 385 → 426 après avoir frappé', m.cell === 426 && f.log.some(x => /Hibouffonnerie/.test(x.t))) }
  // Granduk, tour 9 : 2 PM en diagonale (427), Hibougie, puis il marche vers la cachette la plus sûre (481, derrière le rocher 467)
  { const a = pl(1, 320), m = mk(-1, 1, 426, { ap: 12, maxAp: 12, mp: 5, maxMp: 5, monster: { id: 3410, grade: 5, level: 200, name: 'Granduk', spells: [3622, 3623] } })
    const rocky = { ...map, cells: map.cells.map((c, i) => i === 467 ? { ...c, l: 0 } : i === 454 ? { ...c, l: 2 } : c) } // rocher et trou de la vraie salle
    const f = { map: rocky, session: { send() {} }, phase: 'fighting', fighters: [a, m], timeline: [a, m], turn: 1, round: 9, cells: [[], []], marks: [], log: [], sandbox: true }; f.session.fight = f
    await F._monsterTurn(f, m); t(`Granduk, tour 9 : 426 → 427 → 468 (${m.cell})`, m.cell === 468 && f.log.some(x => /case 426 → 427/.test(x.t)) && f.log.some(x => /Hibougie/.test(x.t))) }
  // Granduk, tour 10 : il avance de 1 PM pour chaque Hibougie (455, puis 441 au plus près), puis, sans PA, s'éloigne (398)
  { const a = pl(1, 320), bo = mk(-9, 0, 305, { summoner: 1, monster: { id: 3114, grade: 6, level: 1, name: 'Bombe', spells: [] } })
    const m = mk(-1, 1, 468, { ap: 12, maxAp: 12, mp: 5, maxMp: 5, monster: { id: 3410, grade: 5, level: 200, name: 'Granduk', spells: [3622, 3623, 3624] } })
    const rocky = { ...map, cells: map.cells.map((c, i) => i === 467 ? { ...c, l: 0 } : i === 454 ? { ...c, l: 2 } : c) }
    const f = { map: rocky, session: { send() {} }, phase: 'fighting', fighters: [a, bo, m], timeline: [a, bo, m], turn: 2, round: 10, cells: [[], []], marks: [], log: [], sandbox: true }; f.session.fight = f
    await F._monsterTurn(f, m); t(`Granduk, tour 10 : 468 → 455 → 441 → 398 (${m.cell})`, m.cell === 398 && f.log.some(x => /case 455 → 441/.test(x.t))) }
  // Granduk, tour 14 : 12 PA, il affaiblit la bombe à portée de coup, 2 PM en diagonale, affaiblit le joueur, puis va frapper
  // tour 1 : 8 PA après Hiboumerang, il frappe la bombe d'abord
  { const gr = (cell, ap) => mk(-1, 1, cell, { ap, maxAp: 12, mp: 5, maxMp: 5, monster: { id: 3410, grade: 5, level: 200, name: 'Granduk', spells: [3622, 3623] } })
    const bomb = (id, cell) => mk(id, 0, cell, { summoner: 1, monster: { id: 3112, grade: 6, level: 1, name: 'Bombe', spells: [] } })
    for (const [round, p, bs, from, ap, want] of [[14, 293, [318, 332, 376], 386, 12, /Hibougie sur Bombe.*386 → 387 .*Hibougie sur.*Hibouffonnerie/], [1, 424, [366], 309, 8, /^[^>]*309 → 322 .*Hibouffonnerie.*Hibougie.*322 → 295 /]]) {
      const a = pl(1, p), m = gr(from, ap), rocks = [300, 310, 314, 315, 323, 324, 328, 338, 339, 352] // rochers de la vraie salle
      const room = { ...map, cells: map.cells.map((c, i) => rocks.includes(i) ? { ...c, l: 0 } : c) }, all = [a, ...bs.map((c, i) => bomb(-9 - i, c)), m]
      const f = { map: room, session: { send() {} }, phase: 'fighting', fighters: all, timeline: [...all], turn: all.length - 1, round, cells: [[], []], marks: [], log: [], sandbox: true }; f.session.fight = f
      await F._monsterTurn(f, m); const l = f.log.map(x => x.t).filter(x => /^\S/.test(x)).join(' > ')
      t(`Granduk, tour ${round} : ordre des sorts`, want.test(l)); if (!want.test(l)) console.log(l) } }
  // Granduk, tours 11 et 12 : la bombe à 1 PM d'abord, puis fuite en ligne droite sans revenir vers son départ (470, puis 398)
  for (const [round, from, bomb, want, first] of [[11, 398, 305, 470, 412], [12, 470, 318, 398, 456]]) {
    const a = pl(1, 320), bo = mk(-9, 0, bomb, { summoner: 1, monster: { id: 3114, grade: 6, level: 1, name: 'Bombe', spells: [] } })
    const m = mk(-1, 1, from, { ap: 12, maxAp: 12, mp: 5, maxMp: 5, monster: { id: 3410, grade: 5, level: 200, name: 'Granduk', spells: [3622, 3623] } })
    const rocky = { ...map, cells: map.cells.map((c, i) => i === 467 ? { ...c, l: 0 } : i === 454 ? { ...c, l: 2 } : c) }
    const f = { map: rocky, session: { send() {} }, phase: 'fighting', fighters: [a, bo, m], timeline: [a, bo, m], turn: 2, round, cells: [[], []], marks: [], log: [], sandbox: true }; f.session.fight = f
    await F._monsterTurn(f, m); t(`Granduk, tour ${round} : ${from} → ${first} → ${want} (${m.cell})`, m.cell === want && f.log.some(x => x.t.includes(`case ${from} → ${first}`)) && f.log.filter(x => /Hibougie sur/.test(x.t)).length === 2) }
  // Granduk, tour 15 : trois bombes, il marche vers la cachette 481 (468), même à côté de sa case de départ
  { const a = pl(1, 293), bs = [318, 332, 376].map((c, i) => mk(-9 - i, 0, c, { summoner: 1, monster: { id: 3114, grade: 6, level: 1, name: 'Bombe', spells: [] } }))
    const m = mk(-1, 1, 455, { ap: 12, maxAp: 12, mp: 5, maxMp: 5, carac: { strength: 0, intelligence: 500, chance: 0, agility: 0, power: 0, damages: 0, heal: 0, crit: 0, wisdom: 0, range: 0 }, monster: { id: 3410, grade: 5, level: 200, name: 'Granduk', spells: [3622, 3623] } })
    const cw = mk(-8, 0, 441, { summoner: 1, life: 1, maxLife: 1, monster: { id: 556, grade: 6, level: 1, name: 'Cawotte', spells: [] } })
    const rocky = { ...map, cells: map.cells.map((c, i) => i === 467 ? { ...c, l: 0 } : i === 454 ? { ...c, l: 2 } : c) }, all = [a, ...bs, cw, m]
    const f = { map: rocky, session: { send() {} }, phase: 'fighting', fighters: all, timeline: [...all], turn: all.length - 1, round: 15, cells: [[], []], marks: [], log: [], sandbox: true }; f.session.fight = f
    await F._monsterTurn(f, m); t(`Granduk, tour 15 : 455 → 428 → 468 (${m.cell})`, m.cell === 468); if (m.cell !== 468) console.log(f.log.map(x => x.t).join(' > ')) }
  // invocation contrôlable (Roublabot) apparue en combat : Carillon ne l'a pas visée au début, pas de confusion
  { const a = pl(1, at(0, 0)), h = hb(at(5, 0)), r = pl(-30, at(1, 0)); r.isPlayer = false; r.summoner = 1; r.controllable = true
    const f = setup([a, h, r], 1); B.bossTurnStart(f, r); t('Roublabot : pas de confusion du Comte', !(r.buffs || []).some(b => b.kind === 'confusion')) }
  // Carillon : glyphe en croix de 3, centre sûr
  { const a = pl(1, at(0, 2)), b = pl(2, at(0, 0)), c = pl(3, at(5, 5)), h = hb(at(0, 0)), o = pl(4, at(0, 1)); b.cell = at(4, 4)
    const f = setup([a, c, o, h], 1); f.id = 1
    F._tickMarks(f, h); F._startOfTurn(f, h)
    const g = f.marks[0]
    t('glyphe posé sur la case du Comte', !!g && g.center === h.cell)
    t('croix de 3 sans le centre', !!g && g.cells.length === 12 && !g.cells.includes(h.cell))
    F._glyphsAtTurnStart(f, a); t('début de tour dans le glyphe : mort', !a.alive)
    F._glyphsAtTurnStart(f, c); t('hors du glyphe : vivant', c.alive)
    o.cell = h.cell; F._glyphsAtTurnStart(f, o); t('case centrale : vivant', o.alive)
    F._tickMarks(f, h); t('le glyphe dure 1 tour', !f.marks.includes(g)) }
  // le Comte mort, sa confusion reste jusqu'à la fin du combat (Comtoise, Pendultimatum, aide π)
  { const a = pl(1, at(0, 0)), h = hb(at(5, 0)), o = mk(-2, 1, at(1, 0), { monster: { id: 3410, grade: 5, level: 200, name: 'Granduk', spells: [] } }); h.alive = false
    const f = setup([a, h, o], 1); B.bossTurnStart(f, a); const c = a.buffs.find(b => b.kind === 'confusion'), e0 = c && c.eighths
    B.bossOnHit(f, a, o); const e1 = c && c.eighths; B.bossTurnStart(f, a); f.phase = 'fighting'; f.turn = f.timeline.indexOf(a)
    const pi = F.piMap({ fight: f })
    t('Comte mort : confusion, Pendultimatum et aide π gardés', !!c && e1 === e0 + 2 && a.buffs.filter(b => b.kind === 'confusion').length === 1 && pi.comte && pi.active)
    const g = setup([pl(1, at(0, 0)), mk(-2, 1, at(1, 0), { monster: { id: 3410, grade: 5, level: 200, name: 'Granduk', spells: [] } })], 1); B.bossTurnStart(g, g.fighters[0])
    t('Sans Comte dans le combat : pas de confusion', !(g.fighters[0].buffs || []).some(b => b.kind === 'confusion')) }
  // sous confusion, les contraintes du sort valent d'abord sur la case visée (Roublabot : case libre)
  { const go = async (aim, busy) => { const a = pl(1, at(0, 0), { ap: 10, spells: { 430: 1 }, carac: { crit: 0, range: 0 } }), h = hb(at(9, 5)), o = mk(-2, 1, busy, { monster: { id: 3410, grade: 5, level: 200, name: 'Granduk', spells: [] } })
      const f = setup([a, h, o], 9); a.buffs.push({ uid: 9, sourceId: -1, kind: 'confusion', eighths: 2, turns: 1 }); await F.cast({ fight: f }, 430, aim)
      return { bot: f.fighters.find(x => x.monster && x.monster.id === 3120), ap: a.ap, log: f.log.map(l => l.t).join() } }
    const to = B.rotateCell(at(0, 0), at(1, 0), 2), no = await go(at(1, 0), at(1, 0)), yes = await go(at(1, 0), at(-1, 0))
    t('confusion : case visée occupée, Roublabot refusé sans perdre de PA', !no.bot && no.ap === 10 && !/confus/.test(no.log))
    t('confusion : case visée libre, Roublabot posé sur la case tournée', !!yes.bot && yes.bot.cell === to && yes.ap === 6) }
  // la cible exigée (Aimantation) est celle de la case tournée, pas de la case visée (vidéo du Comte, tour 6)
  { const go = async on => { const a = pl(1, at(0, 0), { ap: 10, spells: { 2801: 6 }, carac: { crit: 0, range: 0 } }), h = hb(at(9, 5)), o = mk(-2, 1, on, { monster: { id: 3410, grade: 5, level: 200, name: 'Granduk', spells: [] } })
      const f = setup([a, h, o], 9); a.buffs.push({ uid: 9, sourceId: -1, kind: 'confusion', eighths: 2, turns: 1 }); await F.cast({ fight: f }, 2801, at(3, 0))
      return { ap: a.ap, log: f.log.map(l => l.t).join() } }
    const yes = await go(B.rotateCell(at(0, 0), at(3, 0), 2)), no = await go(at(-3, 0))
    t('confusion : Aimantation visée sur une case vide, monstre sur la case tournée : lancée', yes.ap < 10 && /lance Aimantation sur Granduk/.test(yes.log))
    t('confusion : Aimantation sans cible sur la case tournée : refusée', no.ap === 10 && !/lance/.test(no.log)) }
  // Comtoise : confusion selon le % de vie
  { const c = pct => { const a = pl(1, at(0, 0)), h = hb(at(5, 0)); const f = setup([a, h], 1); a.maxLife = 1000; a.life = pct * 10; B.bossTurnStart(f, a); return a.buffs.find(b => b.kind === 'confusion').eighths }
    t('confusion selon la vie', c(100) === 2 && c(80) === -2 && c(70) === 4 && c(50) === -4 && c(40) === 6 && c(10) === -6) }
  // Pendultimatum
  { const a = pl(1, at(0, 0)), m = mk(-2, 1, at(1, 0), { monster: { id: 999, grade: 1, level: 50, name: 'Mob', spells: [] } }), h = hb(at(6, 0)); const f = setup([a, m, h], 1)
    B.bossTurnStart(f, a); const b = a.buffs.find(x => x.kind === 'confusion'), e0 = b.eighths
    B.loseLife(f, a, m, 1, 99); t('Pendultimatum : +π/2 au corps à corps', b.eighths === e0 + 2)
    for (let i = 0; i < 15; i++) B.loseLife(f, a, m, 1, 99); t('Pendultimatum : 10 fois au plus', b.eighths === e0 + 20) }
  // Multicomte (1097) : le vrai Comte sur la case visée, 3 illusions tournées de 90° autour de sa case de départ, mêmes PV
  { const a = pl(1, at(0, 6)), h = hb(at(0, 0)); const f = setup([a, h], 1); h.life = 9000; h.maxLife = 13000
    F._mirrorImages(f, h, at(2, 0), 3)
    const ill = f.fighters.filter(x => x.illusion && x.alive)
    t('Multicomte : le Comte va sur la case visée', h.cell === at(2, 0))
    t('Multicomte : 3 illusions autour de la case de départ', ill.length === 3 && [at(0, 2), at(-2, 0), at(0, -2)].every(c => ill.some(x => x.cell === c)))
    t('Multicomte : illusions aux PV du Comte', ill.every(x => x.life === 9000 && x.maxLife === 13000))
    B.loseLife(f, a, h, 100, 99); t('Multicomte : le vrai Comte touché, ses illusions disparaissent', !f.fighters.some(x => x.illusion && x.alive))
    t('Multicomte : piMap donne le lanceur de chaque illusion', (() => { f.id = 7; F._mirrorImages(f, h, at(4, 0), 3); f.session.fight = f; const r = F.piMap(f.session), m = r.mirror || {}; return Object.keys(m).length >= 1 && Object.keys(m).length === f.fighters.filter(x => x.illusion && x.alive).length && Object.values(m).every(v => v === h.id) })()) }
  // illusions : un mur formé dessus ne les casse pas ; déplacées, elles disparaissent, seul le vrai Comte bouge (vidéo, tour 9)
  { const a = pl(1, at(0, 6)), h = hb(at(0, 0)); const f = setup([a, h], 1)
    F._mirrorImages(f, h, at(2, 0), 3); const ill = c => f.fighters.find(x => x.illusion && x.alive && x.cell === c), n = () => f.fighters.filter(x => x.illusion && x.alive).length
    const bomb = (id, c) => { const b = mk(id, 0, c, { summoner: 1, monster: { id: 3112, grade: 1, level: 1, name: 'Explobombe', spells: [] } }); f.fighters.push(b); return b }
    bomb(-20, at(-2, -1)); bomb(-21, at(-2, 1)); F._updateWalls(f)
    t('Illusion : un mur formé dessus ne la casse pas', f.marks.some(m => m.wall && m.cells.includes(at(-2, 0))) && !!ill(at(-2, 0)) && n() === 3)
    B.pushTarget(f, a, ill(at(0, 2)), 1, false); t('Illusion poussée : elle disparaît', n() === 2 && !f.fighters.some(x => x.alive && x.cell === at(0, 1)))
    B.pushTarget(f, a, h, 1, false, { dir: { sx: 1, sy: 0, step: 1 } }); t('Vrai Comte poussé : il bouge, les autres illusions restent', h.cell === at(3, 0) && n() === 2) }
  // Aimantation (2801) sur la bombe du centre : les trois illusions disparaissent d'abord, les bombes et le vrai Comte sont attirés
  { const a = pl(1, at(-2, -2)), h = hb(at(0, 0)); const f = setup([a, h], 1); F._mirrorImages(f, h, at(2, 0), 3)
    const bomb = (id, c) => { const b = mk(id, 0, c, { summoner: 1, monster: { id: 3112, grade: 1, level: 1, name: 'Explobombe', spells: [] } }); f.fighters.push(b); return b }
    bomb(-20, at(0, 0)); const b1 = bomb(-21, at(0, 3)), b2 = bomb(-22, at(0, 4)); F._castSub(f, a, at(0, 0), 2801, 6)
    t('Aimantation : illusions effacées, bombes et vrai Comte attirés', !f.fighters.some(x => x.illusion && x.alive) && b1.cell === at(0, 1) && b2.cell === at(0, 2) && h.cell === at(1, 0)) }
  // vidéo d’un combat réel (7 décembre 2026) : invisibilité après Multicomte, passif du Nocturlabe, Hibougie du Granduk
  { const a = pl(1, at(0, 6)), h = hb(at(0, 0)); const f = setup([a, h], 1)
    F._mirrorImages(f, h, at(2, 0), 3)
    const inv = () => (h.buffs || []).some(b => b.kind === 'invisible')
    t("Multicomte : le vrai Comte reste visible, parmi ses illusions", !inv() && f.fighters.filter(x => x.alive && x.illusion).length === 3) }
  { const a = pl(1, at(0, 6)), g = mk(-2, 1, at(0, 0), { monster: { id: 3410, grade: 5, level: 200, name: 'Granduk', spells: [] } }), b = pl(2, at(1, 0)), c = pl(3, at(1, 6))
    const f = setup([a, g, b, c], 1); f._trigBy = 1; f._lastRaw = { v: 1000, el: 'fire' }; f._lastHit = 1000
    F._castSub(f, g, g.cell, 3625, 1)
    t('Hiboum : échange de place, sans dommages aux voisins (avant et après)', a.cell === at(0, 0) && g.cell === at(0, 6) && [a, b, c].every(x => x.life === 5000)) }
  { const a = pl(1, at(1, 0)), n = mk(-2, 1, at(0, 0), { monster: { id: 3415, grade: 5, level: 200, name: 'Nocturlabe', spells: [] } }), c = mk(-3, 1, at(0, 3), { monster: { id: 999, grade: 1, level: 1, name: 'Mob', spells: [] } }), b = pl(2, at(3, 0))
    const f = setup([a, n, c, b], 1)
    t('Nocturlabe : Tactique du Tic Tac posée au début du combat', (n.buffs || []).some(x => x.spellId === 3639))
    B.loseLife(f, a, n, 300, 97)
    t('Nocturlabe frappé au corps à corps : éclaboussure sur l’ennemi proche', b.life < 5000)
    t('Nocturlabe : éclaboussure réduite sur son allié', c.life < 5000 && 5000 - c.life < 5000 - b.life) }
  { const a = pl(1, at(0, 6)), g = mk(-4, 1, at(0, 0), { ap: 12, maxAp: 12, mp: 0, maxMp: 5, monster: { id: 3410, grade: 5, level: 200, name: 'Granduk', spells: [3622, 3623, 3624] } })
    const f = setup([g, a], 1); f.timeline = [g, a]; f.turn = 0
    await F._monsterTurn(f, g)
    t('Granduk : Hibougie lancée à distance (érosion)', f.log.some(l => /Granduk lance Hibougie/.test(l.t || l))) }
  // Comte : une bombe en ligne à côté, le joueur loin mais atteignable en marchant : il va s'aligner sur le joueur
  // (retour du 16 décembre 2026 : il frappait la bombe)
  { const a = pl(1, at(-5, 4)), bo = mk(5, 0, at(3, 0), { life: 300, maxLife: 300, summoner: 1, monster: { id: 3112, grade: 1, level: 1, name: 'Bombe', spells: [] } })
    const h = hb(at(0, 0)); h.monster.spells = [3653]; h.ap = 20; h.maxAp = 20; h.mp = 7; h.maxMp = 7; h.life = h.maxLife = 13000
    const f = setup([h, a, bo], 1); f.timeline = [h, a, bo]; f.turn = 0
    await F._monsterTurn(f, h)
    const L = f.log.map(l => l.t).join(' | ')
    // vidéo du Comte, tour 2 (20 décembre 2026) : la bombe en ligne d'abord, puis il marche frapper le joueur
    t('Comte : frappe la bombe en ligne puis va frapper le joueur', /Contretemps sur Bombe.*Contretemps sur J1/.test(L))
    if (!/Contretemps sur J1/.test(L)) console.log(L) }
  // ordre de jeu : équipes en alternance, en commençant par la plus haute initiative
  { const o = F._initiativeOrder([{ id: 1, team: 0, initiative: 500, isPlayer: true }, { id: 2, team: 0, initiative: 900, isPlayer: true }, { id: 3, team: 0, initiative: 100, isPlayer: true },
      { id: -1, team: 1, initiative: 1000 }, { id: -2, team: 1, initiative: 50 }]).map(f => f.id)
    t('initiative : alternance des équipes, la meilleure commence', o.join() === '-1,2,-2,1,3') }
  // client : frise et animations
  { const a = pl(1, at(0, 0)), h = hb(at(5, 0)); const f = setup([a, h], 1); const l = F._turnList(f)
    t('liste des tours : champ fighters', l.fighters.length === 2 && l.fighters[0].id === 1 && l.fighters[0].alive === true)
    const p = F._scriptParams({ scriptParams: 'animId:7,missileGfxId:20102,casterGfxDisplayType:0', scriptParamsCritical: 'animId:8' }, false)
    t('animation lue dans les données', p.animId === 7 && p.missileGfxId === 20102)
    t('animation du coup critique', F._scriptParams({ scriptParams: 'animId:7', scriptParamsCritical: 'animId:8' }, true).animId === 8) }
})().then(() => process.exit(process.exitCode || 0)) // la fin de combat lance des minuteries côté moteur
