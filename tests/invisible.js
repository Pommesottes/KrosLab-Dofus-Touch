// Invisibilité : ce que les monstres savent d'un invisible (dernière position connue, PM dépensés, cases écartées)
const { getClass } = require('./donnees')
const CELL_POS = []; { let sx = 0, sy = 0, cell = 0; for (let a = 0; a < 20; a++) { for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sx++; for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sy-- } }
const dist = (a, b) => { const p = CELL_POS[a], q = CELL_POS[b]; return Math.abs(p.x - q.x) + Math.abs(p.y - q.y) }
const F = require('../fight.js'), B = F._boss
const cellOf = (x, y) => CELL_POS.findIndex(p => p.x === x && p.y === y)
F.init({ T: (t, o) => ({ _type: t, ...o }), dist, cellPos: c => CELL_POS[c], coordToCell: (x, y) => cellOf(x, y), getClass, log() {}, info() {},
  statsMessage: async () => ({ stats: {} }), parseLook: () => ({}), setLife() {}, xpPreview: () => ({}) })
const map = { cells: Array.from({ length: 560 }, () => ({ l: 3 })) }
const mk = (id, team, cell, extra) => ({ id, team, cell, dir: 1, alive: true, life: 5000, maxLife: 5000, ap: 6, maxAp: 6, mp: 3, maxMp: 3,
  res: { neutral: 0, earth: 0, water: 0, air: 0, fire: 0 }, fixedRes: { neutral: 0, earth: 0, water: 0, air: 0, fire: 0 },
  carac: { strength: 0, intelligence: 0, chance: 0, agility: 0, wisdom: 0, power: 0, damages: 0, heal: 0, crit: 0, range: 0 }, buffs: [], ...extra })
const p0 = CELL_POS[300], at = (dx, dy) => cellOf(p0.x + dx, p0.y + dy)
const pl = (id, cell) => mk(id, 0, cell, { isPlayer: true, character: { name: 'Sram', level: 200 }, spells: {} })
const mon = (id, cell) => mk(id, 1, cell, { monster: { id: 36, grade: 5, level: 50, name: 'Bouftou', spells: [2000] } })
function setup(fighters) {
  const s = { send() {}, labAudit: true }
  const f = { id: 1, map, session: s, phase: 'fighting', fighters, timeline: [...fighters], turn: 0, round: 1, cells: [[], []], marks: [], log: [] }
  s.fight = f; return f
}
const invisible = (f, x) => F._applyEffect(f, x, x, { effectId: 150, diceNum: 0, diceSide: 0, value: 0, duration: 2, targetMask: 'C', triggers: 'I' }, x.cell)
;(async () => {
  await F._aiProfile({ fighters: [] }, { monster: { id: 1, spells: [] } }).catch(() => {})
  const t = (name, ok) => { console.log(ok ? 'OK ' : 'ÉCHEC', name); if (!ok) process.exitCode = 1 }
  const levels = await getClass('SpellLevels'), spells = await getClass('Spells')
  const lvl = id => levels[spells[id].spellLevels[0]]

  { // sans bouger : les monstres savent où il est
    const s = pl(1, at(0, 0)), m = mon(-1, at(3, 0))
    const f = setup([s, m]); invisible(f, s)
    t('invisible : il disparaît à sa case connue', (s.buffs || []).some(b => b.kind === 'invisible') && s.invis && s.invis.cell === s.cell)
    t('sans PM dépensé : une seule case possible', JSON.stringify(F._invisCandidates(f, s)) === JSON.stringify([s.cell]))
    f.turn = 1; f.timeline = [s, m]
    await F._monsterTurn(f, m)
    t('le monstre le trouve et le frappe', s.life < 5000)
  }
  { // 1 PM dépensé : sa case de départ ou une voisine
    const s = pl(1, at(0, 0)), m = mon(-1, at(3, 0)) // à 3 PM de chaque case possible : la case supposée est toujours atteignable
    const f = setup([s, m]); invisible(f, s)
    F._moveFighter(f, s, [at(0, 0), at(0, 1)])
    const cand = F._invisCandidates(f, s)
    t('1 PM dépensé : 5 cases possibles (départ et 4 voisines)', cand.length === 5 && cand.includes(at(0, 0)) && cand.includes(at(0, 1)))
    f.turn = 1; f.timeline = [s, m]
    await F._monsterTurn(f, m)
    const casts = f.audit.filter(a => a.k === 'cast' && a.c === m.id).map(a => a.cell)
    t('le monstre frappe une case possible', casts.length > 0 && casts.every(c => cand.includes(c)))
    t('coup dans le vide : la case est écartée, coup au but : il est localisé', s.life < 5000 ? s.invis.mp === 0 && s.invis.cell === s.cell : casts.every(c => s.invis.miss.includes(c)))
  }
  { // déplacé par une poussée : les monstres ne l'anticipent pas
    const s = pl(1, at(0, 0)), m = mon(-1, at(5, 0)), a = mk(2, 0, at(-1, 0))
    const f = setup([s, m, a]); invisible(f, s)
    F._pushTarget(f, a, s, 2, false)
    t('poussé : il a bougé', s.cell !== at(0, 0))
    t('poussé : les monstres le croient toujours à sa case de départ', JSON.stringify(F._invisCandidates(f, s)) === JSON.stringify([at(0, 0)]))
  }
  { // lancer un sort le révèle, poser un piège non
    const s = pl(1, at(0, 0)), m = mon(-1, at(5, 0))
    const f = setup([s, m]); invisible(f, s)
    t('Piège Sournois ne révèle pas', F._silentSpell(lvl(65)))
    t('Coup Sournois révèle', !F._silentSpell(lvl(63)))
    F._moveFighter(f, s, [at(0, 0), at(0, 1), at(0, 2)])
    t('2 PM dépensés : rayon de 2', s.invis.mp === 2)
    F._invisSeen(f, s)
    t('révélé : position connue, compteur remis à zéro', s.invis.cell === at(0, 2) && s.invis.mp === 0)
    B.loseLife(f, m, s, 10, 100); s.cell = at(0, 3); B.loseLife(f, m, s, 10, 100)
    t('touché : localisé à sa case', s.invis.cell === at(0, 3))
  }
  process.exit(process.exitCode || 0)
})().catch(e => { console.error(e); process.exit(1) })
