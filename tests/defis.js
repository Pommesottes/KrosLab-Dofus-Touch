// Tests hors jeu des défis (classiques et de l'Ascension) et du score de l'Ascension.
const { getClass } = require('./donnees')
const CELL_POS = []; { let sx = 0, sy = 0, cell = 0; for (let a = 0; a < 20; a++) { for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sx++; for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sy-- } }
const cellOf = (x, y) => CELL_POS.findIndex(p => p.x === x && p.y === y)
const dist = (a, b) => { const p = CELL_POS[a], q = CELL_POS[b]; return Math.abs(p.x - q.x) + Math.abs(p.y - q.y) }
const fight = require('../fight.js')
fight.init({ T: (t, o) => ({ _type: t, ...o }), dist, cellPos: c => CELL_POS[c], coordToCell: cellOf, getClass, log() {}, info() {},
  statsMessage: async () => ({ stats: {} }), parseLook: () => ({}), setLife() {}, xpPreview: () => ({}), reward() {}, getClassSync: () => ({}) })
const map = { cells: Array.from({ length: 560 }, () => ({ l: 3 })) }
const p0 = CELL_POS[300], at = (dx, dy) => cellOf(p0.x + dx, p0.y + dy)
const mk = (id, team, cell, extra) => ({ id, team, cell, dir: 1, alive: true, life: 500, maxLife: 500, ap: 6, maxAp: 6, mp: 6, maxMp: 6,
  res: { neutral: 0, earth: 0, water: 0, air: 0, fire: 0 }, fixedRes: { neutral: 0, earth: 0, water: 0, air: 0, fire: 0 },
  carac: { strength: 0, intelligence: 0, chance: 0, agility: 0, wisdom: 0, power: 0, damages: 0, heal: 0, crit: 0, range: 0 }, buffs: [], ...extra })
const C = fight._ch, B = fight._boss
const scene = ids => {
  const r = mk(1, 0, at(0, 0), { isPlayer: true, character: { name: 'R', level: 200, breed: 1 } })
  const a = mk(2, 0, at(-3, 0), { isPlayer: true, ally: true, character: { name: 'A', level: 150, breed: 1 } })
  const e = mk(-1, 1, at(3, 0), { monster: { id: 1, grade: 1, level: 50, name: 'Cible', spells: [] } })
  const e2 = mk(-2, 1, at(3, 4), { monster: { id: 1, grade: 1, level: 60, name: 'Cible 2', spells: [] } })
  const e3 = mk(-3, 1, at(6, 4), { monster: { id: 1, grade: 1, level: 70, name: 'Cible 3', spells: [] } })
  const sent = []
  const s = { send: (n, o) => sent.push([n, o]), character: r.character }
  const f = { id: 1, map, session: s, phase: 'fighting', lab: true, fighters: [r, a, e, e2, e3], timeline: [r, a, e, e2, e3], turn: 0, round: 1, cells: [[], []], marks: [], log: [] }
  s.fight = f
  C.chStart(f, ids, [])
  return { f, r, a, e, e2, e3, sent, st: id => (f.ch.find(c => c.id === id) || {}).ok }
}
const hit = (f, src, tgt, n = 10, eff = 99) => B.loseLife(f, src, tgt, n, eff)
const t = (name, ok) => { console.log(ok ? 'OK ' : 'ÉCHEC', name); if (!ok) process.exitCode = 1 }

;(async () => {
  await fight._aiProfile({ fighters: [] }, { monster: { id: 1, spells: [] } }).catch(() => {}) // charge les données
  Math.random = () => 0

  // Fossoyeur : Chaferfu invoqué à chaque fois que le sort est disponible (relance 10 tours au grade 1)
  { const x = scene([346]); x.r.spells = { 373: 1 }; x.r.lastCast = {}
    C.chTurnStart(x.f, x.r); x.f.chs.usedTurn['1:373'] = true; x.r.lastCast[373] = 1; C.chTurnEnd(x.f, x.r)
    t('Fossoyeur : Chaferfu invoqué au tour 1', x.st(346) === null)
    x.f.round = 5; C.chTurnStart(x.f, x.r); C.chTurnEnd(x.f, x.r)
    t('Fossoyeur : sort en relance au tour 5, rien à faire', x.st(346) === null)
    x.f.round = 11; C.chTurnStart(x.f, x.r); C.chTurnEnd(x.f, x.r)
    t('Fossoyeur : disponible au tour 11 et pas lancé, échec', x.st(346) === false) }

  // Acapella (Bellaphone, 1.75) : Vocalises (13841, relance 2) lancé chaque fois qu'il est disponible
  { const x = scene([479]); x.r.spells = { 13841: 6 }; x.r.lastCast = {}
    C.chTurnStart(x.f, x.r); x.f.chs.usedTurn['1:13841'] = true; x.r.lastCast[13841] = 1; C.chTurnEnd(x.f, x.r)
    t('Acapella : Vocalises lancé au tour 1', x.st(479) === null)
    x.f.round = 2; C.chTurnStart(x.f, x.r); C.chTurnEnd(x.f, x.r)
    t('Acapella : en relance au tour 2, rien à faire', x.st(479) === null)
    x.f.round = 3; C.chTurnStart(x.f, x.r); C.chTurnEnd(x.f, x.r)
    t('Acapella : disponible au tour 3 et pas lancé, échec', x.st(479) === false) }

  // Kabahal (A bras le corps) : un Bras démoniaque touche un personnage
  { const x = scene([]); x.f.ch.push({ id: 450, ok: null, ach: true, name: 'Kabahal (A bras le corps)', rule: fight.achievementRule({ nameId: 'Kabahal (A bras le corps)' }) })
    t('A bras le corps : règle reconnue', x.f.ch[0].rule && x.f.ch[0].rule.type === 'bras')
    hit(x.f, x.e, x.r, 10)
    t('A bras le corps : coup d\'un autre monstre, rien', x.f.ch[0].ok === null)
    const arm = mk(-9, 1, at(1, 0), { monster: { id: 5285, grade: 1, level: 100, name: 'Bras démoniaque', spells: [] }, summoner: -1 }); x.f.fighters.push(arm)
    hit(x.f, arm, x.r, 10)
    t('A bras le corps : touché par un bras, échec', x.f.ch[0].ok === false) }

  { const x = scene([368, 369])
    C.chTurnStart(x.f, x.r); x.r.ap = 1; x.r.mp = 1; C.chTurnEnd(x.f, x.r)
    t('Prévoyant et Sans se presser : 1 PA et 1 PM gardés', x.st(368) === null && x.st(369) === null)
    x.r.ap = 0; x.r.mp = 0; C.chTurnEnd(x.f, x.r)
    t('Prévoyant et Sans se presser : échec à 0', x.st(368) === false && x.st(369) === false) }

  { const x = scene([373]); C.chTurnStart(x.f, x.r)
    x.e.cell = at(1, 0); x.e.carac.agility = 500
    C.tackle(x.f, x.r, x.r.cell)
    t('Insaisissable : échec au tacle', x.st(373) === false) }

  { const x = scene([370, 423])
    fight._applyEffect(x.f, x.r, x.e.cell, { effectId: 5, diceNum: 2, diceSide: 0, value: 0, duration: 0, delay: 0, triggers: 'I', targetMask: 'a,A', rawZone: 'P' }, false, 0)
    t('Statique : poussée tentée', x.st(370) === false && x.st(423) === null)
    fight._applyEffect(x.f, x.r, at(0, 2), { effectId: 4, diceNum: 0, diceSide: 0, value: 0, duration: 0, delay: 0, triggers: 'I', targetMask: 'a,A', rawZone: 'P' }, false, 0)
    t('Planté dans le sol : téléportation tentée', x.st(423) === false) }

  { const x = scene([393]); hit(x.f, x.r, x.e, 10, 99)
    t('Frontal : coup direct accepté', x.st(393) === null)
    x.f._ctx = { glyph: true }; hit(x.f, x.r, x.e, 10, 99); x.f._ctx = null
    t('Frontal : glyphe refusé', x.st(393) === false) }
  { const x = scene([393]); hit(x.f, x.r, x.e, 10, 80)
    t('Frontal : dommages de poussée refusés', x.st(393) === false) }

  { const x = scene([389]); hit(x.f, x.r, x.e, 10, 99); hit(x.f, x.r, x.e, 10, 98)
    t('Instable : Feu puis Air', x.st(389) === null)
    hit(x.f, x.r, x.e2, 10, 98)
    t('Instable : Air deux fois', x.st(389) === false) }

  { const x = scene([34]); C.chTurnStart(x.f, x.r)
    const c = x.f.ch[0], tgt = x.f.fighters.find(f => f.id === c.target), other = [x.e, x.e2, x.e3].find(f => f !== tgt)
    hit(x.f, x.r, tgt)
    t('Imprévisible : cible désignée et frappée', !!tgt && x.st(34) === null)
    hit(x.f, x.r, other)
    t('Imprévisible : autre cible frappée', x.st(34) === false) }

  { const x = scene([366]); hit(x.f, x.r, x.e)
    x.f.round = 3; C.chTurnStart(x.f, x.r)
    t('Rapide et furieux : encore dans les 3 tours', x.st(366) === null)
    x.f.round = 4; C.chTurnStart(x.f, x.r)
    t('Rapide et furieux : 4e tour, échec', x.st(366) === false) }

  { const x = scene([47]); hit(x.f, x.e, x.a)
    for (let i = 0; i < 5; i++) C.chTurnStart(x.f, x.a)
    t('Contamination : 5 tours de jeu laissés', x.st(47) === null)
    C.chTurnStart(x.f, x.a)
    t('Contamination : 6e tour, échec', x.st(47) === false) }
  { const x = scene([47]); hit(x.f, x.e, x.a); C.chTurnStart(x.f, x.a); B.kill(x.f, x.r, x.a)
    for (let i = 0; i < 6; i++) C.chTurnStart(x.f, x.r)
    t('Contamination : allié achevé à temps', x.st(47) === null) }

  { const x = scene([30]); B.kill(x.f, x.a, x.e)
    t('Les petits d\'abord : achevé par le plus petit niveau', x.st(30) === null)
    B.kill(x.f, x.r, x.e2)
    t('Les petits d\'abord : achevé par un autre', x.st(30) === false) }

  { const x = scene([42]); C.chTurnStart(x.f, x.r); B.kill(x.f, x.r, x.e); B.kill(x.f, x.r, x.e2); C.chTurnEnd(x.f, x.r)
    t('Deux pour le prix d\'un : deux achevés dans le tour', x.st(42) === null)
    C.chTurnStart(x.f, x.r); B.kill(x.f, x.r, x.e3); C.chWin(x.f)
    t('Deux pour le prix d\'un : dernier achevé seul', x.st(42) === false) }

  { const x = scene([422, 348]); x.f.round = 5; C.chTurnStart(x.f, x.r)
    t('Chrono 5 tours : échec au 5e, Chrono 10 tours en cours', x.st(422) === false && x.st(348) === null)
    x.f.round = 10; C.chTurnStart(x.f, x.r)
    t('Chrono (10 tours) : échec au 10e', x.st(348) === false) }

  { const x = scene([]); x.f.ch.push({ id: 207, ok: null, ach: true, name: 'Chêne Mou (Liberté)', rule: fight.achievementRule({ nameId: 'Chêne Mou (Liberté)' }) })
    C.chRemoval(x.f, x.r, x.e, 'ap')
    t('Liberté : un retrait de PA ne compte pas', x.f.ch[0].ok === null)
    C.chRemoval(x.f, x.r, x.e, 'mp')
    t('Liberté : retrait de PM, échec', x.f.ch[0].ok === false) }

  { const x = scene([11, 2]); x.f.ascension = { floor: 50, challenges: [{ name: 'Mystique', id: 11, points: 50 }, { name: 'Statue', id: 2, points: 40 }, { name: 'Fossoyeur', id: 0, points: 0 }] }
    C.chWin(x.f); C.ascScore(x.f)
    const line = x.f.log.map(l => l.t || l).find(l => /Ascension/.test(l)) || ''
    t('Score : 75 + 100 + 200 + 90 = 465 / 465', line.includes('465 / 465 points'))
    x.f.teamDeaths = 2; x.f.log.length = 0; C.ascScore(x.f)
    t('Score : 2 morts = -40', x.f.log.map(l => l.t || l).join(' ').includes('425 / 465 points')) }

  // ---- tacle : un chemin qui longe un ennemi sans être taclé reste un seul déplacement
  { const x = scene([]); x.r.mp = 6
    x.e.cell = at(2, 1); x.r.carac.agility = 500 // fuite 50 contre tacle 0 : aucun tacle
    const path = [0, 1, 2, 3, 4].map(i => at(i, 0))
    x.sent.length = 0; C.walkPath(x.f, x.r, path)
    const moves = x.sent.filter(m => m[0] === 'GameMapMovementMessage').length
    t('Tacle : longer un ennemi sans être taclé = 1 déplacement', moves === 1 && x.r.cell === path[4] && x.r.mp === 2) }
  { const x = scene([]); x.r.mp = 6
    x.e.cell = at(2, 1); x.e.carac.agility = 500 // tacle 50 : taclé en quittant la case au contact
    const path = [0, 1, 2, 3, 4].map(i => at(i, 0))
    x.sent.length = 0; C.walkPath(x.f, x.r, path)
    const moves = x.sent.filter(m => m[0] === 'GameMapMovementMessage').length
    t('Tacle : taclé, le chemin est coupé au contact', moves >= 1 && x.sent.some(m => m[0] === 'GameActionFightTackledMessage') && x.r.cell !== path[4]) }
  { const x = scene([]); x.r.mp = 6; x.r.monster = { id: 3120, name: 'Roublabot' }
    x.e.cell = at(2, 1); x.e.carac.agility = 500 // tacle 50, mais le Roublabot n'est jamais taclé
    const path = [0, 1, 2, 3, 4].map(i => at(i, 0))
    x.sent.length = 0; C.walkPath(x.f, x.r, path)
    t('Tacle : le Roublabot n’est jamais taclé', !x.sent.some(m => m[0] === 'GameActionFightTackledMessage') && x.r.cell === path[4]) }

  process.exit()
})()
