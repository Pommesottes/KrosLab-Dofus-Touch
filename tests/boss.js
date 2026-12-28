const path = require('path'), fs = require('fs')
const { getClass } = require('./donnees')
const CELL_POS = []; { let sx = 0, sy = 0, cell = 0; for (let a = 0; a < 20; a++) { for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sx++; for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sy-- } }
const dist = (a, b) => { const p = CELL_POS[a], q = CELL_POS[b]; return Math.abs(p.x - q.x) + Math.abs(p.y - q.y) }
const F = require('../fight.js'), B = F._boss
const cellOf = (x, y) => CELL_POS.findIndex(p => p.x === x && p.y === y)
F.init({ T: (t, o) => ({ _type: t, ...o }), dist, cellPos: c => CELL_POS[c], coordToCell: (x, y) => cellOf(x, y), getClass, log() {}, info() {}, statsMessage: async () => ({ stats: {} }), parseLook: () => ({}), setLife() {}, xpPreview: () => ({}) })
const map = { cells: Array.from({ length: 560 }, () => ({ l: 3 })) }
const mk = (id, team, cell, extra) => ({ id, team, cell, dir: 1, alive: true, life: 5000, maxLife: 5000, ap: 6, maxAp: 6, mp: 6, maxMp: 6,
  res: { neutral: 0, earth: 0, water: 0, air: 0, fire: 0 }, fixedRes: { neutral: 0, earth: 0, water: 0, air: 0, fire: 0 },
  carac: { strength: 0, intelligence: 0, chance: 0, agility: 0, wisdom: 0, power: 0, damages: 0, heal: 0, crit: 0, range: 0 }, buffs: [], ...extra })
const p0 = CELL_POS[300], at = (dx, dy) => cellOf(p0.x + dx, p0.y + dy)
const pl = (id, cell) => mk(id, 0, cell, { isPlayer: true, character: { name: 'J' + id, level: 200 } })
const mon = (id, mid, cell, name) => mk(id, 1, cell, { monster: { id: mid, grade: 5, level: 220, name, spells: [] } })
function setup(fighters) { const s = { send() {} }; const f = { id: 1, map, session: s, phase: 'fighting', fighters, timeline: [...fighters], turn: 0, round: 1, cells: [[], []], marks: [], log: [] }; s.fight = f; B.bossStart(f); return f }
;(async () => {
  await F._aiProfile({ fighters: [] }, { monster: { id: 1, spells: [] } }).catch(() => {})
  const t = (name, ok) => { console.log(ok ? 'OK ' : 'ÉCHEC', name); if (!ok) process.exitCode = 1 }
  const rel = c => [CELL_POS[c].x - p0.x, CELL_POS[c].y - p0.y].join()
  Math.random = () => 0
  const hasBuff = (f, st) => B.hasState(f, st)

  { // Klime : pousser un allié contre lui, à partir du tour 3
    const a = pl(1, at(0, 0)), b = pl(2, at(1, 0)), k = mon(-1, 3384, at(3, 0), 'Klime')
    const f = setup([a, b, k]); t('Klime invulnérable au départ', B.hasState(k, 56))
    B.loseLife(f, a, k, 100, 99); t('Klime ne prend pas de dégâts', k.life === 5000)
    B.pushTarget(f, a, b, 3, false); t('Klime : pas de vulnérabilité avant le tour 3', B.hasState(k, 56))
    f.round = 3; b.cell = at(1, 0)
    B.pushTarget(f, a, b, 3, false); t('Klime vulnérable après allié poussé contre lui', !B.hasState(k, 56))
    B.loseLife(f, a, k, 100, 99); t('Klime prend des dégâts', k.life < 5000)
    B.bossTurnStart(f, a); t('Klime redevient invulnérable au tour suivant du joueur', B.hasState(k, 56))
  }
  { // Klime : glyphes et Peau lisse
    const a = pl(1, at(0, 0)), k = mon(-1, 3384, at(3, 0), 'Klime'), m = mon(-2, 999, at(3, 3), 'Mob')
    const f = setup([a, k, m])
    t('Peau lisse au départ', hasBuff(a, 152))
    F._startOfTurn(f, m)
    t('Peau lisse : le joueur survit', a.alive)
    t('glyphe de fin de tour sous le monstre', f.marks.some(x => x.endTurn && x.cells.includes(m.cell)))
    t('glyphe sur une seule case', f.marks.find(x => x.endTurn).cells.length === 1)
    B.removeState(f, a, a, 152)
    F._startOfTurn(f, k)
    t('Klime avant le tour 5 : pas de mort sans Peau lisse', a.alive)
    f.round = 5
    F._startOfTurn(f, k)
    t('Klime au tour 5 : mort sans Peau lisse', !a.alive)
  }
  { // les autres monstres tuent sans Peau lisse dès qu'elle est tombée
    const a = pl(1, at(0, 0)), k = mon(-1, 3384, at(3, 0), 'Klime'), m = mon(-2, 999, at(3, 3), 'Mob')
    const f = setup([a, k, m]); f.round = 3
    B.removeState(f, a, a, 152)
    F._startOfTurn(f, m)
    t('autre monstre au tour 3 : mort sans Peau lisse', !a.alive)
  }
  { // Klime : finir son tour sur une glyphe rend Peau lisse
    const a = pl(1, at(0, 0)), k = mon(-1, 3384, at(3, 0), 'Klime'), m = mon(-2, 999, at(3, 3), 'Mob')
    const f = setup([a, k, m])
    F._startOfTurn(f, m); B.removeState(f, a, a, 152)
    const gl = f.marks.find(x => x.endTurn); a.cell = at(3, 4); gl.cells = [a.cell]
    f.timeline = [a, k, m]; f.turn = 0
    F._endTurn(f, a)
    t('glyphe en fin de tour : Peau lisse rendue', hasBuff(a, 152))
  }

  { // Nileza : dommages de poussée
    const a = pl(1, at(0, 0)), n = mon(-1, 3397, at(1, 0), 'Nileza'), wall = mon(-2, 999, at(3, 0), 'Mob')
    const f = setup([a, n, wall]); t('Nileza invulnérable au départ', B.hasState(n, 56))
    B.pushTarget(f, a, n, 4, false); t('Nileza vulnérable après poussée bloquée', !B.hasState(n, 56))
  }
  { // Nileza : attaque à distance
    const a = pl(1, at(0, 0)), b = pl(2, at(0, 2)), n = mon(-1, 3397, at(5, 0), 'Nileza')
    const f = setup([a, b, n])
    B.loseLife(f, a, n, 100, 99)
    t('attaque à distance : Nileza échange sa place', rel(n.cell) === '0,0' && rel(a.cell) === '5,0')
    t('renvoi autour de son arrivée', b.life < 5000)
    t('renvoi : pas sur l\'attaquant, hors de la zone', a.life === 5000)
    t('toujours invulnérable', B.hasState(n, 56))
    const c = pl(1, at(0, 0)), n2 = mon(-1, 3397, at(1, 0), 'Nileza'), f2 = setup([c, n2])
    B.loseLife(f2, c, n2, 100, 99)
    t('attaque au corps à corps : pas d\'échange', rel(n2.cell) === '1,0')
  }
  { // Nileza : alliés trop proches ou trop loin
    const a = pl(1, at(0, 0)), b = pl(2, at(0, 2)), n = mon(-1, 3397, at(6, 0), 'Nileza')
    const f = setup([a, b, n]); f.timeline = [a, b, n]; f.turn = 0
    F._endTurn(f, a); t('allié aligné à 2 cases en fin de tour : mort', !b.alive)
    const c = pl(1, at(0, 0)), d = pl(2, at(0, 12)), n2 = mon(-1, 3397, at(6, 0), 'Nileza')
    const f2 = setup([c, d, n2]); f2.timeline = [c, d, n2]; f2.turn = 0
    F._endTurn(f2, c); t('allié à plus de 9 cases en fin de tour : mort', !d.alive)
    const e = pl(1, at(0, 0)), g = pl(2, at(5, 1)), n3 = mon(-1, 3397, at(6, 0), 'Nileza')
    const f3 = setup([e, g, n3]); f3.timeline = [e, g, n3]; f3.turn = 0
    F._endTurn(f3, e); t('allié à distance correcte : vivant', g.alive)
  }
  { // Nileza : palier du tour 3
    const a = pl(1, at(-6, 0)), n = mon(-1, 3397, at(6, 0), 'Nileza')
    const f = setup([a, n])
    F._startOfTurn(f, n); t('tour 1 : rien', a.alive)
    F._startOfTurn(f, n); t('tour 2 : rien', a.alive)
    F._startOfTurn(f, n); t('tour 3 : joueur à plus de 9 cases, mort', !a.alive)
  }

  { // Frizz : invulnérabilité et congères
    const a = pl(1, at(0, 0)), fr = mon(-1, 3391, at(6, 0), 'Frizz'), m = mon(-2, 999, at(0, 5), 'Mob')
    const f = setup([a, fr, m]); t('monstres de Frizz invulnérables', B.hasState(m, 56) && B.hasState(fr, 56))
    F._startOfTurn(f, a)
    const trap = f.marks.find(x => x.trap)
    t('congère posée autour du joueur', trap && trap.cells.length === 4 && !trap.cells.includes(a.cell))
    a.life = 3000
    F._moveFighter(f, a, [at(0, 0), at(1, 0)])
    t('marcher sur une congère : poussé plus loin', rel(a.cell) === '2,0')
    t('congère consommée', !f.marks.some(x => x.trap))
    t('poussée : soin de 15 %', a.life > 3000)
    t('poussée en chaîne : Frizz perd son invulnérabilité', !B.hasState(fr, 56))
  }
  { // Frizz : poussée en chaîne, sans seconde vague
    const a = pl(1, at(0, 0)), b = pl(2, at(1, 0)), c = pl(3, at(5, 0)), fr = mon(-1, 3391, at(3, 4), 'Frizz')
    const f = setup([a, b, c, fr])
    B.pushTarget(f, a, b, 2, false)
    t('poussée en chaîne : l\'aligné bouge d\'une case', rel(c.cell) === '6,0')
    t('pas de seconde vague', rel(a.cell) === '0,0' || rel(a.cell) === '-1,0')
  }
  { // Frizz : réaction aux coups, mort par dommages de poussée
    const a = pl(1, at(3, 0)), fr = mon(-1, 3391, at(6, 0), 'Frizz')
    const f = setup([a, fr])
    B.loseLife(f, a, fr, 100, 99)
    t('Glace de pic : attiré au contact', rel(a.cell) === '5,0')
    t('Glace de pic : Surgelé', B.hasState(a, 153))
    const c = pl(1, at(0, 0)), w = mon(-2, 999, at(2, 0), 'Mob'), fr2 = mon(-1, 3391, at(6, 6), 'Frizz')
    const f2 = setup([c, w, fr2])
    B.pushTarget(f2, fr2, c, 1, false, { dir: { sx: 1, sy: 0, step: 1 } })
    t('sans blocage : vivant', c.alive)
    B.pushTarget(f2, fr2, c, 2, false, { dir: { sx: 1, sy: 0, step: 1 } })
    t('dommages de poussée : mort', !c.alive)
  }

  { // Frizz : +100 dommages quand elle est touchée à distance, 1 tour, non cumulable (Papycha)
    const a = pl(1, at(1, 3)), fr = mon(-1, 3391, at(6, 0), 'Frizz')
    const f = setup([a, fr]); const d0 = fr.carac.damages
    B.loseLife(f, a, fr, 100, 99); B.loseLife(f, a, fr, 100, 99)
    const bs = fr.buffs.filter(b => b.kind === 'stat' && b.effectId === 112)
    t('Frizz : +100 dommages après deux coups, sans cumul', fr.carac.damages - d0 === 100 && bs.length === 1)
    t('Frizz : bonus d’un tour, pas permanent', bs.every(b => b.turns === 1))
    const fa = setup([pl(3, at(3, 0)), mon(-3, 3391, at(6, 0), 'Frizz')]); B.loseLife(fa, fa.fighters[0], fa.fighters[1], 100, 99)
    t('Glace de pic nommée dans le journal', fa.log.some(l => /Glace de pic se déclenche/.test(l.t)))
    const r = pl(2, at(3, 0)); r.carac.reflect = 50; const f2 = setup([r, mon(-2, 3391, at(6, 0), 'Frizz')])
    B.loseLife(f2, f2.fighters[1], r, 200, 99)
    t('Frizz : ses dommages renvoyés ne déclenchent pas Glace de pic', rel(r.cell) === '3,0' && !B.hasState(r, 153))
  }
  { // Sylargh : résurrection et zombies
    const a = pl(1, at(-6, 6)), s = mon(-1, 3409, at(0, 0), 'Sylargh'), m = mon(-2, 999, at(1, 0), 'Mob')
    const f = setup([a, s, m]); t('Sylargh invulnérable', B.hasState(s, 56))
    B.kill(f, a, m); F._startOfTurn(f, s)
    t('un monstre ramène le dernier mort', m.alive)
    t('à 20 % de ses PV', m.life === 1000)
    t('à 6 cases, à droite', rel(m.cell) === '3,3')
    t('état Zombi', B.hasState(m, 74))
    t('Indéplaçable', B.hasState(m, 97))
    t('passe son premier tour', m.buffs.some(b => b.kind === 'skipTurn'))
    a.life = 5000
    B.kill(f, a, m)
    t('zombie tué à 6 cases : Sylargh vulnérable', !B.hasState(s, 56))
    t('explosion : joueur à 90 % de PV ou plus, mort', !a.alive)
  }
  { const a = pl(1, at(-6, 6)), b = pl(2, at(3, 1)), s = mon(-1, 3409, at(0, 0), 'Sylargh'), m = mon(-2, 999, at(1, 0), 'Mob')
    const f = setup([a, b, s, m]); a.life = 1000; b.life = 1000
    B.kill(f, a, m); F._startOfTurn(f, s); B.kill(f, a, m)
    t('explosion : joueur blessé à portée touché', b.alive && b.life < 1000)
    t('explosion : joueur blessé hors de portée intact', a.alive && a.life === 1000)
  }
  { // trois morts : chaque zombie ramène le suivant à son début de tour, juste après Sylargh dans la frise
    const a = pl(1, at(-6, 6)), s = mon(-1, 3409, at(0, 0), 'Sylargh')
    const ms = [-2, -3, -4].map((id, i) => mon(id, 999, at(1, i), 'Mob' + i))
    const f = setup([a, s, ...ms]); f.turn = 1
    for (const m of ms) B.kill(f, a, m)
    F._startOfTurn(f, s)
    const z1 = ms.find(m => m.alive)
    t('Sylargh : premier zombie, invocation jouée juste après lui', z1 && z1.summoner === s.id && f.timeline[2] === z1)
    if (z1) F._startOfTurn(f, z1)
    const z2 = ms.find(m => m.alive && m !== z1)
    t('le zombie ramène le mort suivant à son début de tour', !!z2 && f.timeline[f.timeline.indexOf(z1) + 1] === z2)
    if (z2) F._startOfTurn(f, z2)
    t('les trois morts ramenés', ms.every(m => m.alive))
  }
  { // zombie trop près : Sylargh reste invulnérable
    const a = pl(1, at(-6, 6)), s = mon(-1, 3409, at(0, 0), 'Sylargh'), m = mon(-2, 999, at(1, 0), 'Mob')
    const f = setup([a, s, m]); a.life = 1000
    B.kill(f, a, m); F._startOfTurn(f, s); m.cell = at(2, 0); B.kill(f, a, m)
    t('zombie tué à 2 cases : Sylargh invulnérable', B.hasState(s, 56))
  }

  { // Glourséleste
    const a = pl(1, at(1, 0)), b = pl(2, at(0, 3)), g = mon(-1, 2864, at(0, 0), 'Glourséleste')
    const f = setup([a, b, g])
    F._startOfTurn(f, a); t('Glourséleste invulnérable au tour du joueur', B.hasState(g, 56))
    B.loseLife(f, a, g, 100, 99)
    t('premier coup au corps à corps absorbé', g.life === 5000)
    t('il perd son invulnérabilité', !B.hasState(g, 56))
    t('il pousse de 4 cases ceux en ligne', rel(b.cell) === '0,7')
    a.cell = at(1, 0)
    B.loseLife(f, a, g, 100, 99); t('coup suivant : dégâts', g.life < 5000)
    const c = pl(1, at(0, 4)), g2 = mon(-1, 2864, at(0, 0), 'Glourséleste'), f2 = setup([c, g2])
    F._startOfTurn(f2, c); B.loseLife(f2, c, g2, 100, 99)
    t('à distance : toujours invulnérable', B.hasState(g2, 56))
    B.pushTarget(f2, g2, g2, 0, false)
    const d = pl(1, at(1, 0)), w = mon(-2, 999, at(3, 0), 'Mob'), g3 = mon(-1, 2864, at(0, 3), 'Glourséleste'), f3 = setup([d, w, g3])
    B.pushTarget(f3, g3, d, 3, false, { dir: { sx: 1, sy: 0, step: 1 } })
    t('dommages de poussée : mort', !d.alive)
  }
  { // Cœur élémentaire
    const a = pl(1, at(0, 6)), m = mon(-1, 4106, at(0, 0), 'Âme incandescente')
    const f = setup([a, m]); f.id = 1
    const hearts = f.fighters.filter(x => x.monster && [4072, 4074, 4076, 4078].includes(x.monster.id))
    t('quatre cœurs différents invoqués', new Set(hearts.map(x => x.monster.id)).size === 4)
    t('l\'âme est invulnérable', B.hasState(m, 56))
    const fire = hearts.find(x => x.monster.id === 4072), water = hearts.find(x => x.monster.id === 4078)
    t('échange programmé sur chaque cœur', hearts.every(x => x.buffs.some(b => b.kind === 'delayed')))
    fire.cell = at(5, 5); water.cell = at(1, 1)
    F._startOfTurn(f, water); t('cœur d\'un autre élément à 2 cases : rien', B.hasState(m, 56))
    fire.cell = at(1, 0)
    f.timeline = [a, m, ...hearts]; f.turn = f.timeline.indexOf(fire)
    F._startOfTurn(f, fire); t('cœur de son élément à 2 cases : vulnérable', !B.hasState(m, 56))
    fire.cell = at(5, 0); m.cell = at(0, 0)
    B.loseLife(f, a, fire, 10, 99); t('frapper le cœur dans son élément attire l\'âme', rel(m.cell) === '3,0')
    m.cell = at(0, 0)
    B.loseLife(f, a, fire, 10, 96); t('autre élément : l\'âme ne bouge pas', rel(m.cell) === '0,0')
  }
  { // Dojo du Vent
    const a = pl(1, at(0, 6)), h = mon(-1, 3924, at(0, 0), 'Hanshi'), s = mon(-2, 3932, at(3, 0), 'Shihan')
    const f = setup([a, h, s])
    t('Hanshi et Shihan invulnérables', B.hasState(h, 56) && B.hasState(s, 56))
    t('jauges de départ à 5/10', B.hasState(h, 439) && B.hasState(h, 450) && B.hasState(s, 439) && B.hasState(s, 450))
    B.loseLife(f, a, h, 50, 99)
    t('coup reçu : Wukin monte, Wukang descend', B.hasState(h, 440) && !B.hasState(h, 439) && B.hasState(h, 449) && !B.hasState(h, 450))
    f.timeline = [a, h, s]; f.turn = 0
    F._castSub(f, h, h.cell, 4725, 2)
    t('Souffles Jumeaux : l\'autre devient vulnérable', !B.hasState(s, 56) && B.hasState(h, 56))
    t('vulnérable 3 tours', s.vulnTurns === 3)
    B.bossTurnStart(f, a); B.bossTurnStart(f, a)
    t('encore vulnérable après 2 tours', !B.hasState(s, 56))
    B.bossTurnStart(f, a)
    t('invulnérable après 3 tours', B.hasState(s, 56))
  }

  { // Belladone Exaltée
    const a = pl(1, at(0, 5)), b = mon(-1, 4247, at(0, 0), 'Belladone'), m = mon(-2, 999, at(3, 0), 'Mob')
    const f = setup([a, b, m])
    t('Belladone n\'est pas invulnérable', !B.hasState(b, 56))
    t('Végétation : un monstre se déplace moins', m.carac.moveResist === 1 && !b.carac.moveResist)
    b.life = 2000; B.loseLife(f, a, b, 10, 99)
    t('Âme sensible sous 50 %', B.hasState(b, 977))
    const pm = m.maxMp
    F._removePoints(f, a, m, 'mp', 1, false, {})
    t('tentative de retrait de PM : +1 PM', m.buffs.some(x => x.effectId === 128))
    B.kill(f, a, b)
    t('à sa mort, +300 puissance aux monstres', m.carac.power >= 300 || m.buffs.some(x => x.effectId === 138))
  }
  { // Grozilla et Grasmera : Lien Fusionnel, la mort de l'un donne Division (104) à l'autre
    const a = pl(1, at(0, 4)), gz = mon(-1, 3142, at(0, 0), 'Grozilla'), gm = mon(-2, 3143, at(2, 0), 'Grasmera')
    const f = setup([a, gz, gm])
    t('Grozilla et Grasmera vulnérables', !B.hasState(gz, 56) && !B.hasState(gm, 56))
    B.kill(f, a, gm)
    t('Grasmera morte : Grozilla en état Division', B.hasState(gz, 104))
  }
  { // Nocturlabe : toujours au contact, en contournant un mur ; Granduk : se cache après avoir frappé, sinon fuit
    const wall = (f, cells) => { f.map = { cells: map.cells.map((c, i) => cells.includes(i) ? { l: 0 } : c) } }
    const a = pl(1, at(0, 0)), n = mon(-1, 3415, at(0, 2), 'Nocturlabe'); n.monster.spells = [3637, 3638]
    const f = setup([n, a]); f.timeline = [n, a]; f.turn = 0; n.ap = 12; n.maxAp = 12; n.mp = 3; n.maxMp = 3
    wall(f, [at(0, 1), at(-1, 1), at(1, 1)]) // mur entre eux : passer par le côté
    await F._monsterTurn(f, n)
    const d0 = Math.abs(CELL_POS[n.cell].x - CELL_POS[a.cell].x) + Math.abs(CELL_POS[n.cell].y - CELL_POS[a.cell].y)
    // de (0,2), mur en (-1..1, 1) : le contact est à 5 cases de marche ; avec 3 PM, il contourne et s'arrête en (±2,1)
    t('Nocturlabe : contourne le mur vers le contact', rel(n.cell) === '2,1' || rel(n.cell) === '-2,1')
    if (!['2,1', '-2,1'].includes(rel(n.cell))) console.log('  Nocturlabe fini en', rel(n.cell))
    const b2 = pl(2, at(0, 0)), g = mon(-2, 3410, at(5, 0), 'Granduk'); g.monster.spells = [3622, 3623, 3624]
    const f2 = setup([g, b2]); f2.timeline = [g, b2]; f2.turn = 0; g.ap = 12; g.maxAp = 12; g.mp = 12; g.maxMp = 12 // assez de PM pour atteindre la cachette
    wall(f2, [at(6, -1), at(6, 0), at(6, 1)]) // un mur derrière lequel se cacher
    await F._monsterTurn(f2, g)
    const seen = (() => { const was = g.cell; return F._los ? F._los(f2, b2.cell, g.cell, b2) : null })()
    t('Granduk : a frappé puis s’est déplacé', f2.log.some(l => /Granduk lance Hibougie/.test(l.t)) && g.cell !== at(5, 0))
    t('Granduk : caché derrière le mur après avoir frappé', seen === false)
    if (seen !== false) console.log('  Granduk fini en', rel(g.cell), f2.log.map(l => l.t).join(' | '))
  }
  { // Dodox : Pligeon en début de tour s'il ne peut pas frapper en marchant, sinon marche, frappe, et bond en fin de tour
    const order = f => f.log.map(l => l.t).filter(x => /^Dodox (lance (Pligeon|Picorection)|se déplace)/.test(x)).map(x => /Pligeon/.test(x) ? 'bond' : /Picorection/.test(x) ? 'coup' : 'marche')
    const turn = async (dx) => {
      const a = pl(1, at(0, 0)), d = mon(-1, 3394, at(dx, 0), 'Dodox'); d.monster.spells = [3532, 3534]
      const f = setup([d, a]); f.timeline = [d, a]; f.turn = 0; d.ap = 12; d.maxAp = 12; d.mp = 5; d.maxMp = 5
      await F._monsterTurn(f, d); return order(f)
    }
    const far = await turn(9), near = await turn(5)
    t('Dodox loin : bond d’abord, puis marche', far[0] === 'bond' && far[1] === 'marche')
    t('Dodox à portée de marche : marche et frappe avant le bond', near[0] === 'marche' && near[1] === 'coup' && near.indexOf('bond') !== 1)
    console.log('  ordre loin :', far.join(' → '), '| ordre proche :', near.join(' → '))
  }
  { // Cratère : Atomes Crochus (Grozilla, tour 5) → Masse Critique, Réaction en Chaîne : Apocalypse si Grasmera est à plus de 4 cases
    const a = pl(1, at(0, 6)), gz = mon(-1, 3142, at(0, 0), 'Grozilla'), gm = mon(-2, 3143, at(6, 0), 'Grasmera')
    gz.monster.spells = [3015, 2990, 2984, 2986, 2988]; gm.monster.spells = [3016, 2991, 2984, 2987, 2989]
    const f = setup([gz, a, gm]); f.timeline = [gz, a, gm]; f.turn = 0
    gz.ap = 12; gz.maxAp = 12; gz.mp = 0; f.round = 1
    await F._monsterTurn(f, gz)
    t('Cratère : pas d’Atomes Crochus avant le tour 5', !B.hasState(gz, 107))
    f.round = 5; f.turn = 0; gz.ap = 12; gz.mp = 0; gz.cd = {}
    await F._monsterTurn(f, gz)
    t('Cratère : Atomes Crochus au tour 5 (Masse Critique)', B.hasState(gz, 107) && B.hasState(gm, 107))
    t('Cratère : Réaction en Chaîne retardée d’un tour', !B.hasState(gm, 108))
    f.round = 6; F._startOfTurn(f, gz)
    t('Cratère : Grasmera loin → état Apocalypse', B.hasState(gm, 108))
    const b = pl(3, at(0, 6)), gz2 = mon(-3, 3142, at(0, 0), 'Grozilla'), gm2 = mon(-4, 3143, at(2, 0), 'Grasmera')
    gz2.monster.spells = gz.monster.spells; gm2.monster.spells = gm.monster.spells
    const f2 = setup([gz2, b, gm2]); f2.timeline = [gz2, b, gm2]; f2.turn = 0; f2.round = 5; gz2.ap = 12; gz2.mp = 0
    await F._monsterTurn(f2, gz2)
    f2.round = 6; F._startOfTurn(f2, gz2)
    t('Cratère : Grasmera proche → pas d’Apocalypse', B.hasState(gz2, 107) && !B.hasState(gm2, 108))
    f.turn = 2; gm.ap = 12; gm.mp = 0
    const ia = F._monsterTurn(f, gm); setTimeout(() => { if (!a.alive) f.phase = 'ended' }, 0)
    for (let k = 0; k < 40 && a.alive; k++) await new Promise(r => setTimeout(r, 25))
    f.phase = 'ended'; await ia
    t('Cratère : Grasmera lance Apocalypse, l’équipe meurt', !a.alive)
  }
  { // Damadrya
    const a = pl(1, at(0, 4)), d = mon(-1, 3972, at(0, 0), 'Damadrya')
    const f = setup([a, d])
    t('Envoûtement forestier 6 sur le joueur', B.hasState(a, 556))
    t('Damadrya indéplaçable', B.hasState(d, 97))
    B.loseLife(f, a, d, 10, 99)
    t('un coup fait descendre le compteur', B.hasState(a, 555) && !B.hasState(a, 556))
    B.loseLife(f, a, d, 10, 99)
    t('second coup : 4', B.hasState(a, 554))
    a.cell = at(0, 1)
    B.loseLife(f, a, d, 10, 99)
    t('coup au corps à corps : Damadrya en Furie (vidéo)', B.hasState(d, 572))
  }
  { // Mucane
    const a = pl(1, at(1, 0)), m = mon(-1, 3652, at(0, 0), 'Mucane'), w = mon(-2, 999, at(-2, 0), 'Mob')
    const f = setup([a, m, w])
    F._startOfTurn(f, m); t('masque de piété au-dessus de 70 %', B.hasState(m, 199) && !B.hasState(m, 56))
    m.life = 2500; F._startOfTurn(f, m)
    t('masque du désespoir : invulnérable', B.hasState(m, 200) && B.hasState(m, 56))
    B.pushTarget(f, a, m, 4, false)
    t('poussée bloquée : Mucane échange sa place', rel(m.cell) === '1,0' || rel(a.cell) === '-1,0')
    m.life = 500; F._startOfTurn(f, m)
    t('masque de la démence : plus invulnérable', B.hasState(m, 201) && !B.hasState(m, 56))
  }
  { // Dark Vlad
    const a = pl(1, at(0, 3)), v = mon(-1, 4631, at(0, 0), 'Dark Vlad')
    const f = setup([a, v])
    for (let i = 0; i < 9; i++) B.loseLife(f, a, v, 1, 99)
    t('9 coups : pas encore de chute', !B.hasState(v, 1020))
    B.loseLife(f, a, v, 1, 99)
    t('10 coups dans le tour : Désinkarnation', B.hasState(v, 1020))
    t('Karne apparaît', f.fighters.some(x => x.monster && x.monster.id === 4633))
    const a2 = pl(1, at(0, 3)), v2 = mon(-1, 4631, at(0, 0), 'Dark Vlad'), f2 = setup([a2, v2])
    for (let i = 0; i < 9; i++) B.loseLife(f2, a2, v2, 1, 99)
    B.bossTurnStart(f2, a2); B.loseLife(f2, a2, v2, 1, 99)
    t('compteur remis à zéro à chaque tour', !B.hasState(v2, 1020))
    // vidéo : sous 50 % de vie, Dark Vlad reçoit 1800 de bouclier (3 tours) et 600 Puissance (Infini)
    const a3 = pl(1, at(0, 3)), v3 = mon(-1, 4631, at(0, 0), 'Dark Vlad'); v3.monster.level = 300; const f3 = setup([a3, v3])
    v3.life = 2600; B.loseLife(f3, a3, v3, 200, 99)
    t('Dark Vlad sous 50 % : phase 2, 1800 de bouclier et Puissance (vidéo)', B.hasState(v3, 1024) && v3.shield === 1800 && v3.buffs.some(b => b.effectId === 138))
  }

  { // illusions (Multicomte, Roublardise)
    const a = pl(1, at(0, 0)), h = mon(-1, 3416, at(0, 4), 'Comte'); const f = setup([a, h])
    F._mirrorImages(f, a, at(2, 0), 3)
    const ill = f.fighters.filter(x => x.illusion)
    t('trois illusions', ill.length === 3)
    const pos = [a, ...ill].map(x => rel(x.cell)).sort().join(' ')
    t('le vrai et ses illusions sur les quatre cases tournées', pos === ['-2,0', '0,-2', '0,2', '2,0'].sort().join(' '))
    t('les illusions ne gênent pas la fin du combat', ill.every(x => x.summoner === a.id))
    B.loseLife(f, h, ill[0], 500, 99); t('un coup dissipe une illusion', !ill[0].alive && a.life === 5000)
    F._startOfTurn(f, a); B.bossTurnStart(f, a)
  }
  { // Ul'Khan
    const a = pl(1, at(0, 5)), u = mon(-1, 3647, at(0, 0), 'Ul\'Khan'); const f = setup([a, u])
    const turn = () => { B.bossTurnStart(f, u); F._startOfTurn(f, u) }
    t('pas d\'invocation avant son premier tour', !f.fighters.some(x => x.monster && x.monster.id === 3655))
    t('Ul\'Khan : Lourd et Enraciné au premier tour', (turn(), B.hasState(u, 63) && B.hasState(u, 6)))
    t('Shushen invoqué au tour 1', f.fighters.some(x => x.monster && x.monster.id === 3655))
    t('un seul Shushu au tour 1', !f.fighters.some(x => x.monster && [3653, 3654].includes(x.monster.id)))
    turn(); t('Shushkebab au tour 2', f.fighters.some(x => x.monster && x.monster.id === 3653))
    turn(); t('Shushuaïa au tour 3', f.fighters.some(x => x.monster && x.monster.id === 3654))
    a.cell = at(3, 5); F._castSub(f, u, u.cell, 4253, 1)
    t('Shulshok : retour aux positions de départ', rel(a.cell) === '0,5')
    t('Shulshok : invulnérable', B.hasState(u, 56))
    // case de départ du joueur occupée par un monstre qui repart lui aussi : elle se libère pendant le retour
    const sh = f.fighters.find(x => x.monster && x.monster.id === 3655)
    sh.startCell = at(2, 2); a.cell = at(3, 5); sh.cell = at(0, 5); F._castSub(f, u, u.cell, 4253, 1)
    t('Shulshok : case de départ libérée par un monstre', rel(a.cell) === '0,5' && sh.cell !== at(0, 5))
    // vidéos réelles (étages 50 et 100) : Aspiration au début de chaque tour d'Ul'Khan rapproche les Shushbouls ;
    // au contact, un Shushboul lance Raidboul (Ul'Khan perd l'invulnérabilité, gagne une résistance permanente) et meurt
    const bouls = () => f.fighters.filter(x => x.alive && x.monster && [3656, 3659, 3660].includes(x.monster.id))
    for (const b of bouls()) { b.alive = false; f.fighters.splice(f.fighters.indexOf(b), 1) }
    a.cell = at(0, 5); F._castSub(f, u, u.cell, 4253, 1)
    t('Shulshok : trois Shushbouls', bouls().length === 3)
    const d0 = bouls().map(b => dist(b.cell, u.cell))
    turn()
    const d1 = bouls().map(b => dist(b.cell, u.cell))
    t('Aspiration au tour d\'Ul\'Khan : les Shushbouls se rapprochent', d1.every((d, i) => d < d0[i]))
    const b0 = bouls()[0]; b0.cell = at(1, 0); f.timeline = [a, u, ...bouls()]; f.turn = f.timeline.indexOf(b0)
    b0.ap = 6; await F._monsterTurn(f, b0).catch(e => console.log(e))
    t('Shushboul au contact : Raidboul, Ul\'Khan vulnérable', !b0.alive && !B.hasState(u, 56))
  }
  { // Goulden Palace (vidéo réelle) : Goulala sur chaque goule ; frappée par un sort, les autres goules se rapprochent d'une case,
    // au début de son tour, ses voisines gagnent 2 PM et 180 Puissance et sont soignées
    const a = pl(1, at(0, 6)), gv = mon(-1, 3550, at(0, 0), 'Goulvernante'), gt = mon(-2, 3552, at(4, 0), 'Gouleton'), dl = mon(-3, 3557, at(-4, 0), 'Délégoule')
    const f = setup([a, gv, gt, dl])
    B.loseLife(f, a, gv, 50, 99)
    t('Goulden : une goule frappée attire les autres (Marche des goules)', rel(gt.cell) === '3,0' && rel(dl.cell) === '-3,0')
    gt.cell = at(1, 0); gt.life = 1000; F._startOfTurn(f, gv)
    t('Goulden : au début de son tour, la voisine gagne 2 PM et 180 Puissance', gt.buffs.some(b => b.effectId === 138) && gt.life > 1000)
  }
  { // élèves du Dojo : Fangshu porte Souffle du Wukang (vidéo réelle : frappée, Wukang 7 → 8 et Wukin 6 → 5), Uchiwang Souffle du Wukin
    const a = pl(1, at(0, 6)), h = mon(-1, 3924, at(0, 0), 'Hanshi'), fa = mon(-2, 3922, at(4, 0), 'Fangshu'), u = mon(-3, 3934, at(-4, 0), 'Uchiwang')
    const f = setup([a, h, fa, u])
    B.loseLife(f, a, fa, 50, 99); t('Dojo : Fangshu frappée, Wukang +1 et Wukin −1', B.hasState(fa, 451) && B.hasState(fa, 438))
    B.loseLife(f, a, u, 50, 99); t('Dojo : Uchiwang frappée, Wukin +1 et Wukang −1', B.hasState(u, 440) && B.hasState(u, 449))
  }
  { // Katamashii (Sanctuaire des Âmes Égarées) : Rumeurs lancinantes → tous invulnérables ; un monstre déplacé (poussé,
    // téléporté) met en Résonance (vulnérable) ses alliés en ligne et en Dissonance ceux en diagonale (l'inverse pour le Kaonashi)
    const a = pl(1, at(0, -6)), K = mon(-1, 4411, at(0, 0), 'Katamashii'), E = mon(-2, 4401, at(-6, 3), 'Kaeneko'),
      O = mon(-3, 4405, at(5, 0), 'Onirakam'), N = mon(-4, 4407, at(-6, -3), 'Kaonashi')
    const f = setup([a, K, E, O, N])
    t('Katamashii : toute l’équipe invulnérable au départ', [K, E, O, N].every(x => B.hasState(x, 56)))
    t('Katamashii : esprits Intangibles (Spectrâme)', [E, O, N].every(x => B.hasState(x, 957)))
    F._teleport(f, a, E, at(5, 4), 'test')
    t('Kaeneko téléporté en ligne avec Onirakam : Résonance, vulnérable', B.hasState(O, 980) && !B.hasState(O, 56))
    F._teleport(f, a, N, at(5, -4), 'test')
    t('Onirakam en Dissonance : il perd la Résonance et redevient invulnérable', B.hasState(O, 981) && !B.hasState(O, 980) && B.hasState(O, 56))
    F._teleport(f, a, N, at(9, 4), 'test')
    t('Kaonashi déplacé en ligne avec le Kaeneko : Dissonance, pas de vulnérabilité', B.hasState(E, 981) && B.hasState(E, 56))
    F._teleport(f, a, E, at(0, 4), 'test'); t('Kaeneko en ligne avec Katamashii : Résonance du Kaeneko, pas vulnérable', B.hasState(K, 982) && B.hasState(K, 56))
    F._teleport(f, a, N, at(4, 4), 'test'); t('Kaonashi en diagonale de Katamashii : Résonance du Kaonashi', B.hasState(K, 983))
    F._teleport(f, a, O, at(0, -3), 'test')
    t('Onirakam en ligne : Résonance Absolue, Katamashii vulnérable', B.hasState(K, 985) && !B.hasState(K, 56))
    const n0 = f.fighters.length
    O.buffs = O.buffs.filter(b => b.state !== 56)
    B.loseLife(f, a, O, 99999, 99)
    const echo = f.fighters.slice(n0).find(x => x.monster && x.monster.id === 4473)
    t('Onirakam mort : Écho Astral d’Onirakam invoqué', !O.alive && !!echo)
    f.phase = 'ended'
  }

})().then(() => process.exit(process.exitCode || 0)) // la fin de combat lance des minuteries côté moteur
