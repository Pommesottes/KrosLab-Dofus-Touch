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
  // vidéo d’un combat réel (7 décembre 2026) : invisibilité après Multicomte, passif du Nocturlabe, Hibougie du Granduk
  { const a = pl(1, at(0, 6)), h = hb(at(0, 0)); const f = setup([a, h], 1)
    F._mirrorImages(f, h, at(2, 0), 3)
    const inv = () => (h.buffs || []).some(b => b.kind === 'invisible')
    t("Multicomte : le vrai Comte reste visible, parmi ses illusions", !inv() && f.fighters.filter(x => x.alive && x.illusion).length === 3) }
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
