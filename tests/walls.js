const path = require('path'), fs = require('fs')
const { getClass } = require('./donnees')
const CELL_POS = []; { let sx = 0, sy = 0, cell = 0; for (let a = 0; a < 20; a++) { for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sx++; for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sy-- } }
const dist = (a, b) => { const p = CELL_POS[a], q = CELL_POS[b]; return Math.abs(p.x - q.x) + Math.abs(p.y - q.y) }
const fight = require('../fight.js')
const cellOf = (x, y) => CELL_POS.findIndex(p => p.x === x && p.y === y)
const OPTS = { T: (t, o) => ({ _type: t, ...o }), dist, cellPos: c => CELL_POS[c], coordToCell: (x, y) => cellOf(x, y),
  getClass, log() {}, info() {}, statsMessage: async () => ({ stats: {} }), parseLook: () => ({}), setLife() {}, xpPreview: () => ({}), reward() {} }
fight.init(OPTS)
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
    const b = mk(id, 0, at(dx, dy), { summoner: 1, maxMp: 0, monster: { id: monsterId, grade: 5, name: 'Bombe' } })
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
  { // marche : arrêt en entrant dans le mur ; d'une case du mur à l'autre, rien
    const { ff, e } = scene(2, 1)
    fight._moveFighter(ff, e, [at(2, 1), at(2, 0), at(2, -1)])
    t('entrer en marchant : arrêt et dégâts', rel(e.cell) === '2,0' && 500 - e.life === base)
    e.life = 500; e.mp = 6
    fight._moveFighter(ff, e, [at(2, 0), at(3, 0)])
    t('marcher dans le mur : pas de nouveau déclenchement', rel(e.cell) === '3,0' && e.life === 500)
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

  { // explosion : toutes les bombes de la chaîne utilisent le combo cumulé
    const boom = (c1, c2) => { const { ff, e, a } = scene(0, 2, c1, c2); fight._explodeBomb(ff, ff.fighters[0], a); return 500 - e.life }
    const b0 = boom(0, 0)
    t(`explosion sans combo (${b0})`, b0 > 0)
    t('explosion : combo cumulé des bombes liées (+100 %)', boom(40, 60) === Math.floor(b0 * 2))
    const { ff, a } = scene(0, 2, 40, 60)
    fight._explodeBomb(ff, ff.fighters[0], a)
    t('explosion : pas de combo résiduel', ff._chainCombo === undefined)
    // caractéristiques du Roublard au moment de l'explosion, pas à la pose de la bombe
    const live = (own, posed, posedBomb) => { const { ff, e, a, r } = scene(0, 2); Object.assign(r.carac, own); if (posed) { a.posed = posed; Object.assign(a.carac, posedBomb || posed) }
      fight._explodeBomb(ff, r, a); return { hit: 500 - e.life, a } }
    const p0 = live({}).hit, p1 = live({ damages: 100 }), p2 = live({ power: 200 }, { power: 0 }), p3 = live({ power: 0 }, { power: 500 }), p4 = live({ spellPct: 50 }), p5 = live({ power: 0 }, { power: 0 }, { power: 200 })
    t(`explosion : +100 Dommages reçus après la pose (${p0} → ${p1.hit})`, p1.hit > p0 + 50)
    t(`explosion : +200 Puissance reçue après la pose (${p0} → ${p2.hit})`, p2.hit > p0 * 2.5)
    t(`explosion : une Puissance perdue depuis la pose ne compte plus (${p3.hit})`, p3.hit === p0)
    t(`explosion : % dommages aux sorts du Roublard (${p4.hit})`, p4.hit === Math.floor(p0 * 1.5))
    t(`explosion : bonus reçu par la bombe elle-même (${p5.hit})`, p5.hit === p2.hit)
  }

  { // sens des poussées de sort (client : _pullPushEffects)
    const fx = (dx, dy) => ({ cell: at(dx, dy) }), c0 = at(0, 0), r = fx(-3, 0)
    const d = (x, zone, side, pull, extra) => { const v = fight._spellPushDir(r, x, c0, { rawZone: zone, diceSide: side, ...extra }, pull); return v ? [v.sx, v.sy, v.step].join() : null }
    t('zone X : poussée depuis la case visée', d(fx(0, 2), 'X2', 0, false) === '0,1,1')
    t('zone X, cible au centre : poussée depuis le lanceur', d(fx(0, 0), 'X2', 0, false) === '1,0,1')
    t('zone L : poussée depuis le lanceur', d(fx(1, 0), 'L3', 0, false) === '1,0,1')
    t('zone X : attirance vers la case visée', d(fx(0, 2), 'X2,1', 0, true) === '0,-1,1')
    t('diagonale : 2 de force par case', d(fx(2, 2), 'C3', 0, false) === '1,1,2')
    t('non alignée : axe le plus proche', d(fx(3, 1), 'C3', 0, false) === '1,0,1')
    t('mode 1 : depuis le lanceur', d(fx(0, 2), 'X2', 1, false) === '1,0,1')
    t('mode 2 : le centre ne bouge pas', d(fx(0, 0), 'X2', 2, false) === null)
    t('mode 3 : même sens pour tous', d(fx(0, 2), 'T2', 3, false) === '1,0,1')
    t('mode 4 : sens fixe', d(fx(0, 2), 'T2', 4, false, { value: 3 }) === '0,-1,1')
  }
  { // poussée diagonale réelle, et poussée sans dégâts
    const { ff, e, r } = scene(6, 3)
    r.cell = at(5, 2)
    fight._pushTarget(ff, r, e, 4, false)
    t('poussée diagonale : 4 de force = 2 cases', rel(e.cell) === '8,5')
    const s2 = scene(6, 3)
    s2.ff.map = { cells: map.cells.map((c, i) => i === at(6, 2) ? { l: 0 } : c) }
    s2.r.cell = at(6, 4)
    fight._pushTarget(s2.ff, s2.r, s2.e, 2, false, { noDamage: true })
    t('poussée sans dégâts contre un obstacle', s2.e.life === 500)
  }

  { // mort à la formation d'un mur : le combat se termine sans erreur
    const r = mk(1, 0, at(-2, 0), { isPlayer: true, character: { name: 'Roub', level: 200 } })
    const e = mk(-1, 1, at(2, 0), { life: 1, monster: { id: 1, grade: 1, level: 50, name: 'Cible', spells: [] } })
    const ss = { send() {}, character: r.character }
    const ff = { id: 1, map, session: ss, phase: 'fighting', lab: true, fighters: [r, bomb(-10, 0, 0), bomb(-11, 4, 0), e], timeline: [r, e], turn: 0, round: 1, cells: [[], []], marks: [], log: [] }
    ss.fight = ff
    let err = null
    try { fight._updateWalls(ff) } catch (x) { err = x }
    t('mort à la formation : cible morte, combat fini' + (err ? ' — ' + err.message : ''), !err && !e.alive && ff.phase !== 'fighting')
  }

  { // masques de cible (client : verifySpellEffectMask)
    const { ff, a, b, e, r } = scene(2, 0)
    const who = (c, m) => fight._targetsFor(ff, c, ff.fighters.map(f => f.cell), m).map(f => f.id).sort((x, y) => x - y).join()
    t('a : alliés et lanceur', who(r, 'a') === [a.id, b.id, r.id].sort((x, y) => x - y).join())
    t('g : alliés sans le lanceur', who(r, 'g') === [a.id, b.id].sort((x, y) => x - y).join())
    t('A : ennemis', who(r, 'A') === String(e.id))
    t('# ignoré en tête de masque', who(r, '#A') === String(e.id))
    t('s : invocations fixes', who(r, 's') === [a.id, b.id].sort((x, y) => x - y).join())
    t('bombe sur elle-même avec a,P,F', who(a, 'a,P,F3112').includes(String(a.id)))
    t('P : lié par invocation', who(a, 'a,P').split(',').length === 3)
    const other = bomb(-12, 8, 3); other.summoner = 99; ff.fighters.push(other)
    t('p : pas lié par invocation', who(r, 'a,p') === String(other.id))
    t('masque sans cible : personne', who(r, 'e92') === '')
  }

  { // bombe du même élément posée au milieu d'un mur : il est recoupé, la cible déjà dedans n'est pas frappée de nouveau
    const { ff, e, formed } = scene(1, 0)
    ff.fighters.push(bomb(-12, 2, 0, 3112))
    fight._updateWalls(ff)
    t(`mur recoupé par une bombe du même élément : pas de nouveaux dégâts (${formed} à la formation, puis ${500 - e.life})`, formed > 0 && e.life === 500 && ff.marks.filter(m => m.wall).length === 2)
  }

  { // Allumage : une bombe invoquée gagne un palier de combo au début de chacun de ses tours (vidéo du Comte)
    const r = mk(1, 0, 300, { isPlayer: true, character: { name: 'Roub', level: 200 } })
    const s = { send() {}, character: r.character }
    const ff = { id: 9, map, session: s, phase: 'fighting', lab: true, fighters: [r], timeline: [r], turn: 0, round: 1, cells: [[], []], marks: [], log: [] }
    s.fight = ff
    fight._castSub(ff, r, 302, 2808, 6)
    const b = ff.fighters.find(x => x.summoner === 1)
    fight._startOfTurn(ff, b); const c1 = b.carac.spellPct
    fight._startOfTurn(ff, b)
    t(`Allumage : Combo I puis II aux tours de la bombe (${c1}, ${b.carac.spellPct})`, c1 === 20 && b.carac.spellPct === 40)
  }

  { // rechargement à chaud : un mur se déclenche sans repasser par loadData
    const { ff, e } = scene(2, 0)
    delete require.cache[require.resolve('../fight.js')]
    const neuf = require('../fight.js')
    neuf.init(OPTS)
    let err = null
    try { neuf._glyphsAtTurnStart(ff, e) } catch (x) { err = x }
    t('rechargement à chaud : le mur fonctionne' + (err ? ' — ' + err.message : ''), !err && e.life < 500)
  }
})().then(() => process.exit(process.exitCode || 0)) // la fin de combat lance des minuteries côté moteur
