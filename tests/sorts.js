// Tests hors jeu des mécaniques de sorts : déclencheurs, effets à retardement, effets directs, téléportations.
const { getClass } = require('./donnees')
const CELL_POS = []; { let sx = 0, sy = 0, cell = 0; for (let a = 0; a < 20; a++) { for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sx++; for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sy-- } }
const cellOf = (x, y) => CELL_POS.findIndex(p => p.x === x && p.y === y)
const dist = (a, b) => { const p = CELL_POS[a], q = CELL_POS[b]; return Math.abs(p.x - q.x) + Math.abs(p.y - q.y) }
const fight = require('../fight.js')
fight.init({ T: (t, o) => ({ _type: t, ...o }), dist, cellPos: c => CELL_POS[c], coordToCell: cellOf, getClass, log() {}, info() {},
  statsMessage: async () => ({ stats: {} }), parseLook: () => ({}), setLife() {}, xpPreview: () => ({}), reward() {} })
const map = { cells: Array.from({ length: 560 }, () => ({ l: 3 })) }
const p0 = CELL_POS[300], at = (dx, dy) => cellOf(p0.x + dx, p0.y + dy), rel = c => [CELL_POS[c].x - p0.x, CELL_POS[c].y - p0.y].join()
const mk = (id, team, cell, extra) => ({ id, team, cell, dir: 1, alive: true, life: 500, maxLife: 500, ap: 6, maxAp: 6, mp: 6, maxMp: 6,
  res: { neutral: 0, earth: 0, water: 0, air: 0, fire: 0 }, fixedRes: { neutral: 0, earth: 0, water: 0, air: 0, fire: 0 },
  carac: { strength: 0, intelligence: 0, chance: 0, agility: 0, wisdom: 0, power: 0, damages: 0, heal: 0, crit: 0, range: 0 }, buffs: [], ...extra })
const scene = () => {
  const r = mk(1, 0, at(0, 0), { isPlayer: true, character: { name: 'R', level: 200, breed: 1 } })
  const a = mk(2, 0, at(-3, 0), { isPlayer: true, character: { name: 'A', level: 200, breed: 1 } })
  const e = mk(-1, 1, at(3, 0), { monster: { id: 1, grade: 1, level: 50, name: 'Cible', spells: [] } })
  const e2 = mk(-2, 1, at(3, 4), { monster: { id: 1, grade: 1, level: 50, name: 'Cible 2', spells: [] } })
  const s = { send() {}, character: r.character }
  const f = { id: 1, map, session: s, phase: 'fighting', lab: true, fighters: [r, a, e, e2], timeline: [r, e], turn: 0, round: 1, cells: [[], []], marks: [], log: [] }
  s.fight = f
  return { f, r, a, e, e2 }
}
const fx = (effectId, diceNum, more) => ({ effectId, diceNum, diceSide: 0, value: 0, duration: 0, delay: 0, triggers: 'I', targetMask: 'a,A', rawZone: 'P', ...more })
const cast = (f, c, t, e) => fight._applyEffect(f, c, t.cell, e, false, 0)
const t = (name, ok) => { console.log(ok ? 'OK ' : 'ÉCHEC', name); if (!ok) process.exitCode = 1 }

;(async () => {
  await fight._aiProfile({ fighters: [] }, { monster: { id: 1, spells: [] } }).catch(() => {}) // charge les données
  Math.random = () => 0
  const m = fight._trigMatches

  // ---- table des déclencheurs
  const dmg = { kind: 'damage', el: 'fire', melee: true, ally: false }
  t('D, DM, DF, DBE sur un coup de mêlée Feu ennemi', ['D', 'DM', 'DF', 'DBE'].every(k => m(k, dmg)))
  t('DR, DW, DBA ne répondent pas', !['DR', 'DW', 'DBA'].some(k => m(k, dmg)))
  t('DBE avec élément', m('DBE2', dmg) && !m('DBE4', dmg))
  t('DS&DBE : les deux conditions', m('DS&DBE', dmg) && !m('DS&DBE', { ...dmg, weapon: true }))
  t('a|b : une seule suffit', m('DR|DM', dmg))
  t('DC seulement à l\'arme', m('DC', { ...dmg, weapon: true }) && !m('DC', dmg))
  t('DG et DP selon la source', m('DG', { ...dmg, glyph: true }) && m('DP', { ...dmg, trap: true }) && !m('DP', dmg))
  t('DTB et DTE selon la phase', m('DTB', { ...dmg, phase: 'start' }) && m('DTE', { ...dmg, phase: 'end' }) && !m('DTB', dmg))
  t('H, HA, HE', m('H', { kind: 'heal' }) && m('HA', { kind: 'heal', ally: true }) && !m('HE', { kind: 'heal', ally: true }))
  t('code inconnu : jamais', !m('R', dmg))

  // ---- déclenchements réels
  { const { f, r, e } = scene(); r.life = 400
    cast(f, r, e, fx(108, 10, { triggers: 'X', duration: 2, targetMask: 'A' }))
    t('X posé comme déclencheur', e.buffs.some(b => b.kind === 'trigger'))
    e.buffs[0].e = fx(108, 10, { targetMask: 'C' })
    fight._boss.kill(f, r, e)
    t('X : l\'effet part à la mort de la cible', r.life > 400 && !e.alive) }
  { const { f, r, e } = scene(); e.life = 300
    cast(f, r, e, fx(141, 1, { triggers: 'H', duration: 2, targetMask: 'A' }))
    fight._gainLife(f, r, e, 10, 108)
    t('H : Sentence tue la cible soignée', !e.alive) }
  { const { f, r, e } = scene()
    cast(f, r, e, fx(100, 10, { triggers: 'mS', duration: 2, targetMask: 'A' }))
    fight._removePoints(f, r, e, 'mp', 1, false, {})
    t('mS : retrait de PM', e.life < 500)
    const b = scene()
    cast(b.f, b.r, b.e, fx(100, 10, { triggers: 'A', duration: 2, targetMask: 'A' }))
    fight._removePoints(b.f, b.r, b.e, 'ap', 1, false, {})
    t('A : retrait de PA', b.e.life < 500)
    fight._removePoints(b.f, b.r, b.e, 'mp', 1, false, {}) }
  { const { f, r, e } = scene()
    cast(f, r, e, fx(100, 10, { triggers: 'TP', duration: 2, targetMask: 'A' }))
    fight._teleport(f, r, e, at(3, 2), 'test')
    t('TP : téléportation', e.life < 500) }
  { const { f, r, e } = scene()
    cast(f, r, e, fx(100, 10, { triggers: 'MD', duration: 2, targetMask: 'A' }))
    f.map = { cells: map.cells.map((c, i) => i === at(4, 0) ? { l: 0 } : c) }
    fight._pushTarget(f, r, e, 2, false)
    const hurt = 500 - e.life
    t('MD : dommages de poussée', hurt > 0)
    const b = scene()
    cast(b.f, b.r, b.e, fx(100, 10, { triggers: 'MD', duration: 2, targetMask: 'A' }))
    fight._pushTarget(b.f, b.r, b.e, 2, false)
    t('MD : rien si la poussée n\'est pas bloquée', b.e.life === 500) }
  { const { f, r, e } = scene()
    cast(f, r, e, fx(100, 10, { triggers: 'DR', duration: 2, targetMask: 'A' }))
    fight._boss.loseLife(f, r, e, 1, 99)
    const after = e.life
    t('DR : coup à distance', after < 499)
    r.cell = at(2, 0); e.life = 500
    fight._boss.loseLife(f, r, e, 1, 99)
    t('DR : rien au corps à corps', e.life === 499) }

  // ---- DT est direct, pas un déclencheur
  { const { f, r, e } = scene()
    cast(f, r, e, fx(100, 10, { triggers: 'DT', targetMask: 'A' }))
    t('DT : effet immédiat', e.life < 500 && !e.buffs.length) }

  // ---- effets à retardement
  { const { f, r, e } = scene()
    cast(f, r, e, fx(100, 10, { delay: 2, targetMask: 'A' }))
    t('retardement : rien au lancer', e.life === 500)
    fight._delayedEffects(f, e)
    t('retardement : le tour de la cible ne compte pas', e.life === 500)
    fight._delayedEffects(f, r)
    t('retardement : 1 tour sur 2, rien', e.life === 500)
    fight._delayedEffects(f, r)
    t('retardement : parti au 2e tour du lanceur', e.life < 500 && !e.buffs.some(b => b.kind === 'delayed'))
    const life = e.life
    fight._delayedEffects(f, r)
    t('retardement : une seule fois', e.life === life) }
  { const { f, r, e } = scene()
    cast(f, r, e, fx(100, 10, { delay: 1, targetMask: 'A' }))
    t('retardement : sauvegarde JSON possible', (() => { try { JSON.stringify(f.fighters); return true } catch (x) { return false } })()) }

  // ---- effets directs malgré la durée
  { const { f, r, e } = scene()
    cast(f, r, e, fx(5, 2, { duration: 1, targetMask: 'A' }))
    t('poussée avec durée : Flèche de Barrage, Écume', rel(e.cell) === '5,0') }
  { const { f, r, e } = scene()
    cast(f, r, e, fx(141, 1, { duration: 1, targetMask: 'A' }))
    t('141 tue la cible', !e.alive) }
  { const { f, r, e } = scene()
    cast(f, r, e, fx(666, 0, {})); cast(f, r, e, fx(335, 0, { duration: 2 }))
    t('effets d\'affichage ignorés', e.life === 500 && !e.buffs.length) }
  { const { f, r } = scene(); const ap = r.ap
    cast(f, r, r, fx(111, 2, { targetMask: 'C' }))
    t('111 sans durée : +PA tout de suite', r.ap === ap + 2) }

  { const { f, r } = scene(); const mp = r.mp
    cast(f, r, r, fx(78, 2, { duration: 1, targetMask: 'C' }))
    t('78 : +PM pour le tour', r.mp === mp + 2) }

  // ---- téléportations
  { const { f, r, e } = scene()
    fight._applyEffect(f, r, at(4, 0), fx(1106, 0, { targetMask: 'A', _targets: [e] }), false, 0)
    t('1106 : symétrie par rapport à la case visée', rel(e.cell) === '5,0') }
  { const { f, r, e, e2 } = scene(); e2.cell = at(5, 0)
    cast(f, r, e2, fx(100, 10, { triggers: 'Y', duration: 2, targetMask: 'A' }))
    fight._applyEffect(f, r, at(4, 0), fx(1106, 0, { targetMask: 'A', _targets: [e] }), false, 0)
    t('1106 sur une case prise : téléfrag', rel(e.cell) === '5,0' && rel(e2.cell) === '3,0')
    t('Y : déclenché par le téléfrag', e2.life < 500) }
  { const { f, r, e } = scene()
    fight._applyEffect(f, r, e.cell, fx(1104, 0, { _targets: [e] }), false, 0)
    t('1104 : le lanceur passe de l’autre côté de la cible', rel(r.cell) === '6,0' && rel(e.cell) === '3,0') }
  { const { f, r, e, e2 } = scene(); e2.cell = at(6, 0)
    fight._applyEffect(f, r, e.cell, fx(1104, 0, { _targets: [e] }), false, 0)
    t('1104 sur une case prise : échange', rel(r.cell) === '6,0' && rel(e2.cell) === '0,0') }
  { const { f, r, e } = scene(); r.eroded = 200
    cast(f, r, e, fx(1120, 50, { targetMask: 'A' }))
    t('1120 : Feu = 50 % des PV max perdus du lanceur', e.life === 400) }
  { const { f, r, e } = scene(); e.eroded = 200
    cast(f, r, e, fx(1092, 10, { targetMask: 'A' }))
    t('1092 : Neutre = 10 % des PV érodés de la cible (Brèche)', e.life === 480) }
  { const { f, r, e } = scene(); e.cell = at(1, 0)
    fight._applyEffect(f, r, at(4, 0), fx(783, 0, { targetMask: 'a,A' }), false, 0)
    t('783 : pousse jusqu\'à la case visée', rel(e.cell) === '4,0' && e.life === 500) }

  // ---- limites et éclaboussure
  { const { f, r, e } = scene()
    const lvl = { apCost: 1, minRange: 0, range: 63, maxCastPerTarget: 1, effects: [] }
    r.castsOn = { '7:-1': 1 }
    t('lancers par cible : limite atteinte', !!fight._canCast(f, r, lvl, r.cell, e.cell, 7))
    t('lancers par cible : autre cible libre', !fight._canCast(f, r, lvl, r.cell, f.fighters[3].cell, 7))
    fight._applyEffect(f, r, r.cell, fx(291, 7, { value: 1, targetMask: 'C' }), false, 7)
    t('291 : un lancer de plus par cible', !fight._canCast(f, r, lvl, r.cell, e.cell, 7)) }
  { const { f, r, e, e2 } = scene()
    fight._boss.loseLife(f, r, e, 100, 99)
    fight._applyEffect(f, r, e2.cell, fx(1123, 50, { targetMask: 'A' }), false, 0)
    t('1123 : moitié des derniers dégâts', e2.life === 450) }

  // ---- réduction de zone (client : getShapeEfficiency)
  { const z = (raw, dx, dy) => fight._zoneEfficiency(raw, at(0, 0), at(dx, dy))
    t('zone : 100 % au centre', z('C2', 0, 0) === 100)
    t('zone : -10 % par case', z('C3', 1, 0) === 90 && z('C3', 2, 0) === 80 && z('C3', 3, 0) === 70)
    t('zone : plafond à 4 cases', z('C6', 6, 0) === 60)
    t('zone : perte précisée', z('C5,1,20', 3, 0) === 60)
    t('zone : perte nulle', z('C2,0,0,0', 2, 0) === 100)
    t('zone : taille minimale', z('X3,1', 1, 0) === 100 && z('X3,1', 2, 0) === 90)
    t('zone : sans réduction pour P, A, O', z('P', 0, 0) === 100 && z('A', 5, 0) === 100 && z('O2', 2, 0) === 100)
    t('zone : carré en distance de carré', z('G2', 1, 1) === 90)
    t('zone : + compte double', z('+2', 2, 0) === 90)
    const { f, r, e } = scene()
    e.cell = at(0, 2)
    fight._applyEffect(f, r, at(0, 0), fx(100, 100, { rawZone: 'C3', targetMask: 'A', _targets: [e] }), false, 0)
    t('zone : dégâts réduits sur la cible', e.life === 500 - 80) }

  // ---- caractéristiques des monstres
  { const ms = fight._monsterStats
    t('Comte Harebourg : 800 (DofusDB)', ms({ grade: 1, level: 220 }, { id: 3416 }).strength === 800)
    t('Klime : 700 (DofusDB)', ms({ grade: 5, level: 220 }, { id: 3384 }).intelligence === 700)
    t('sans valeur connue, niveau 200 : 660', ms({ grade: 1, level: 200 }, { id: 999999 }).chance === 660)
    t('sans valeur connue, niveau 10 : 58', ms({ grade: 1, level: 10 }, { id: 999999 }).agility === 58)
    t('invocation : bonus du lanceur appliqué', ms({ grade: 1, level: 10 }, { id: 999999 }, 2).agility === 116) }

  // ---- données réelles
  { const sp = await getClass('Spells'), lv = await getClass('SpellLevels')
    const lvl = id => lv[sp[id].spellLevels[sp[id].spellLevels.length - 1]]
    const { f, r, e } = scene()
    lvl(5755).effects.forEach(x => fight._applyEffect(f, r, e.cell, x, false, 5755))
    t('Flèche de Barrage repousse sa cible', rel(e.cell) !== '3,0') }

  { // Dofus Tâcheté : sort 8959 au début du combat, +1 aux poussées faites et subies
    const { f, r, e } = scene()
    fight._castSub(f, r, r.cell, 8959, 1)
    t('Tâcheté : poussées faites +1', r.carac.pushForce === 1)
    t('Tâcheté : poussées subies +1', r.carac.moveResist === -1)
    e.cell = at(1, 0); fight._pushTarget(f, r, e, 1, false)
    t('Tâcheté : une poussée de 1 fait reculer de 2', rel(e.cell) === '3,0')
    r.cell = at(0, 0); e.cell = at(1, 0); fight._pushTarget(f, e, r, 1, false)
    t('Tâcheté : le porteur poussé de 1 recule de 2', rel(r.cell) === '-2,0')
  }

  { // Dofus Ébène : +10 % aux dommages indirects (glyphe, piège, poison), pas aux coups directs
    const { f, r, e } = scene()
    r.carac.indirectPct = 10
    f._ctx = { glyph: true }; fight._boss.loseLife(f, r, e, 100, 99); f._ctx = null
    t('Ébène : glyphe 100 -> 110', e.life === 500 - 110)
    e.life = 500; fight._boss.loseLife(f, r, e, 100, 99)
    t('Ébène : coup direct inchangé', e.life === 400)
  }

  { // Glyphe Agressif : l'ennemi est attiré vers le centre du glyphe, pas vers le Féca ; le voisin n'est pas touché
    const { f, r, e, e2 } = scene()
    const center = at(3, 2); e.cell = at(3, 0); e2.cell = at(4, 0)
    cast(f, r, { cell: center }, fx(401, 6151, { diceSide: 6, rawZone: 'C3', targetMask: 'A', duration: 3 }))
    fight._glyphsAtTurnStart(f, e)
    t('Glyphe Agressif : attiré vers le centre', rel(e.cell) === '3,1')
    t('Glyphe Agressif : le voisin n\'est pas touché', e2.life === 500)
  }
  { // Glyphe Enflammé (aura) : PM retirés dès la pose
    const { f, r, e } = scene()
    const mp = e.maxMp
    cast(f, r, e, fx(1091, 4309, { diceSide: 6, rawZone: 'G2', targetMask: 'A', duration: 2 }))
    fight._updateAuras(f)
    t('Glyphe Enflammé : PM retirés à la pose', e.maxMp < mp)
  }
  { // Glyphe de Rétention : −20 % de dommages finaux au centre de la croix
    const { f, r, e } = scene()
    cast(f, r, e, fx(1091, 8255, { diceSide: 6, rawZone: 'X1,1', targetMask: 'A', duration: 1 }))
    e.cell = at(4, 0); fight._updateAuras(f)
    t('Glyphe de Rétention : dommages finaux réduits', e.carac.finalMalus === 20)
  }
  { // Glyphe d'Aveuglement (aura) : −6 PO
    const { f, r, e } = scene()
    cast(f, r, e, fx(1091, 1505, { diceSide: 6, rawZone: 'C4', targetMask: 'A', duration: 3 }))
    fight._updateAuras(f)
    t('Glyphe d\'Aveuglement : portée réduite', e.carac.range === -6)
  }
  { // suffixe C : le porteur fait l'action (Fanfaronnade : HC|MPC)
    t('HC, HAC, HEC', m('HC', { kind: 'healDone' }) && m('HAC', { kind: 'healDone', ally: true }) && !m('HEC', { kind: 'healDone', ally: true }) && !m('HC', { kind: 'heal' }))
    t('MPC, MLC, MC', m('MPC', { kind: 'moveDone', how: 'push' }) && !m('MPC', { kind: 'moveDone', how: 'pull' }) && m('MLC', { kind: 'moveDone', how: 'pull' }) && m('MC', { kind: 'moveDone', how: 'swap' }))
    const s1 = scene()
    cast(s1.f, s1.r, s1.r, fx(108, 10, { triggers: 'HC|MPC', duration: 2, targetMask: 'C' }))
    s1.r.buffs.find(b => b.kind === 'trigger').e = fx(100, 10, { targetMask: 'A', rawZone: 'C9' })
    fight._pushTarget(s1.f, s1.r, s1.e, 1, false)
    t('MPC : part quand le lanceur pousse', s1.e.life < 500)
    const s2 = scene(); s2.r.life = 400
    cast(s2.f, s2.r, s2.r, fx(108, 10, { triggers: 'HC', duration: 2, targetMask: 'C' }))
    s2.r.buffs.find(b => b.kind === 'trigger').e = fx(108, 10, { targetMask: 'C' })
    s2.a.life = 400; fight._gainLife(s2.f, s2.r, s2.a, 10, 108)
    t('HC : part quand le lanceur soigne un allié', s2.r.life > 400)
  }
  { // damier : distances de même parité que la taille
    const { f, r } = scene(), c0 = at(0, 0)
    const z2 = fight._zoneCells(f, r, c0, 'D2'), z3 = fight._zoneCells(f, r, c0, 'D3')
    t('damier D2 : centre et distance 2', z2.includes(c0) && z2.includes(at(2, 0)) && !z2.includes(at(1, 0)))
    t('damier D3 : distances 1 et 3, pas le centre', !z3.includes(c0) && z3.includes(at(1, 0)) && z3.includes(at(2, 1)) && !z3.includes(at(2, 0)))
  }
  { // masque T : seulement qui a été téléporté pendant le lancer
    const { f, r, e, e2 } = scene()
    f._tp = new Set()
    fight._teleport(f, r, e, at(2, 0), 'test')
    const tg = fight._targetsFor(f, r, [e.cell, e2.cell], 'A,T')
    t('T : le téléporté seulement', tg.length === 1 && tg[0] === e)
  }
  { // Boomerang perfide : un seul des quatre éléments
    const fx4 = [93, 91, 94, 92].map(id => ({ effectId: id, random: 25, group: 0 }))
    let ok = true
    const real = Math.random
    for (const v of [0, 0.3, 0.6, 0.99]) { Math.random = () => v; if (fight._randomSkip(fx4).size !== 3) ok = false }
    Math.random = real
    t('Boomerang perfide : un élément sur quatre', ok)
  }
  { // Glyphe d'Escapade (glyphe-aura 1091) : fuite tant qu'on est dedans
    const { f, r, a } = scene()
    cast(f, r, r, fx(1091, 4518, { diceSide: 6, rawZone: 'G2', duration: 2 }))
    fight._updateAuras(f)
    const aura = x => (x.buffs || []).filter(b => b.aura).length
    t('aura : effet sur le lanceur dans le glyphe', aura(r) > 0)
    t('aura : rien hors du glyphe', aura(a) === 0)
    fight._updateAuras(f)
    t('aura : pas de cumul', aura(r) === 1)
    r.cell = at(5, 0); fight._updateAuras(f)
    t('aura : retirée en sortant', aura(r) === 0)
    a.cell = at(1, 1); fight._updateAuras(f)
    t('aura : un allié qui entre la reçoit', aura(a) === 1)
  }

  // ---- effets ajoutés le 30 novembre 2026 (batterie des sorts de classe)
  { const { f, r, e } = scene(); e.turnStartCell = at(5, 0)
    cast(f, r, e, fx(1099, 0, { triggers: 'TE', duration: 1, targetMask: 'A' }))
    const b = e.buffs.find(b => b.kind === 'trigger'); t('Rembobinage : déclencheur TE posé', !!b)
    fight._fireTriggers(f, e, /^TE$/); t('Rembobinage : retour à la case de début de tour', e.cell === at(5, 0)) }
  { const { f, r, e } = scene()
    cast(f, r, e, fx(2814, 10, { duration: 1, targetMask: 'A' }))
    t('Contrat : −10 % résistance aux sorts', e.carac.spellResist === -10) }
  { const { f, r, e } = scene(); f._lastHit = 200
    cast(f, r, r, fx(2851, 50, { duration: 1, targetMask: 'C' }))
    t('2851 : bouclier = 50 % des derniers dégâts', r.buffs.some(b => b.kind === 'stat' && b.delta === 100)) }
  { const { f, r, e } = scene()
    cast(f, r, r, fx(1171, 15, { duration: 1, targetMask: 'C' }))
    t('1171 : +15 % dommages finaux', r.carac.finalMalus === -15) }
  { const { f, r, e } = scene()
    cast(f, r, r, fx(1054, 110, { duration: 3, targetMask: 'C' }))
    t('1054 : +110 puissance des sorts', r.carac.spellPower === 110 && !r.carac.power) }
  { const { f, r, e } = scene(); const t0 = r.carac.tackleBlock || 0
    cast(f, r, r, fx(753, 100, { duration: 0, targetMask: 'C' }))
    t('753 sans durée (Crakolère) : +100 Tacle pour le tour', (r.carac.tackleBlock || 0) === t0 + 100) }
  { const { f, r, e } = scene(); r.maxLife = 2000; e.maxLife = 500; const s0 = e.shield || 0
    cast(f, r, e, fx(1039, 10, { duration: 0, targetMask: 'A' }))
    t('1039 : bouclier = 10 % des PV du lanceur', (e.shield || 0) - s0 === 200) }
  { const { f, r, e } = scene()
    cast(f, r, r, fx(2850, 50, { duration: 1, targetMask: 'C' }))
    const s0 = r.shield || 0; fight._loseLife(f, r, e, 100, 99)
    t('2850 : l’auteur gagne 50 % des dommages infligés en bouclier', (r.shield || 0) - s0 === 50) }
  { const { f, r, e } = scene()
    cast(f, r, r, { ...fx(283, 680, { duration: -1, targetMask: 'C' }), value: 15 })
    t('283 (Spore Tafaux) : +15 dégâts de base au sort 680', r.buffs.some(b => b.kind === 'spellBoost' && b.spell === 680 && b.value === 15)) }

  // ---- mise à jour 1.75
  { const { f, r, e } = scene()
    cast(f, r, e, fx(116, 3, { duration: 3, targetMask: 'A' }))       // −3 PO, 3 tours
    e.buffs.push({ uid: 9999, kind: 'state', state: 56, turns: 999, boss: true })
    cast(f, r, e, fx(1075, -10, { targetMask: 'A' }))
    t('1075 −10 : effets ordinaires retirés', !e.buffs.some(b => b.effectId === 116))
    t('1075 : invulnérabilité de boss gardée', e.buffs.some(b => b.boss)) }
  { const { f, r, e } = scene(); r.carac.range = -6
    const lvl = (range, minRange) => ({ apCost: 1, range, minRange, rangeCanBeBoosted: true, castTestLos: false, effects: [] })
    t('PO : sort 0-4 sous −6 PO garde 1 PO', !fight._canCast(f, r, lvl(4, 0), r.cell, at(1, 0)))
    t('PO : sort 0-4 sous −6 PO, 2 cases refusé', !!fight._canCast(f, r, lvl(4, 0), r.cell, at(2, 0)))
    t('PO : sort 0-0 reste à 0', !!fight._canCast(f, r, lvl(0, 0), r.cell, at(1, 0)))
    t('PO : sort 2-6 garde sa PO minimale', !fight._canCast(f, r, lvl(6, 2), r.cell, at(2, 0))) }
  { const { f, r, e } = scene()
    cast(f, r, e, fx(416, 20, { duration: 2, targetMask: 'A' })); cast(f, r, e, fx(415, 5, { duration: 2, targetMask: 'A' }))
    t('416 / 415 : résistance et dommages de collision', e.carac.pushResist === 20 && e.carac.pushDamage === -5) }

  { const { f, r, a, e } = scene()
    fight._castSub(f, r, r.cell, 13655, 1) // Providence mineur (emblème de Camaraderie)
    t('Camaraderie : +20 Chance au lanceur et à un allié', r.carac.chance === 20 && a.carac.chance === 20)
    t('Camaraderie : rien chez un ennemi', e.carac.chance === 0) }

  // ---- Bellaphone (1.75) : Aura
  const bella = lin => { const o = scene(); o.r.character = { name: 'B', level: 200, breed: 21, lineage: lin }; fight._castInitialSpells(o.f); return o }
  { const { f, r, e } = bella(1)
    const au = f.auras[1]
    t('Aura : Souffle Vénérable lancé au début du combat (taille 4, Air)', au && au.size === 4 && au.element === 4 && au.spellId === 13797)
    let l = e.life; fight._castSub(f, r, e.cell, 13871, 6); const h1 = l - e.life
    l = e.life; fight._castSub(f, r, e.cell, 13871, 6); const h2 = l - e.life
    t('Aura : déclenchée par Hydrolyse sur une cible dedans, une fois par tour', h1 > h2 && h2 > 0)
    fight._auraTurnStart(f, r)
    l = e.life; fight._castSub(f, r, e.cell, 13871, 6)
    t('Aura : de nouveau au tour suivant du Bellaphone', l - e.life === h1) }
  { const { f, r, e } = bella(2)
    let l = e.life; fight._castSub(f, r, e.cell, 13871, 6); const h1 = l - e.life
    t('Aura : taille 2, cible à 3 cases hors de l’Aura', f.auras[1].size === 2 && h1 === 16)
    fight._castSub(f, r, r.cell, 13877, 6)
    t('Aura : Expansion d’Aura +2', f.auras[1].size === 4) }
  { const { f, r, e } = bella(4); const c = e.cell
    fight._castSub(f, r, e.cell, 13871, 6)
    t('Aura Ocre : la cible est repoussée', e.cell !== c) }
  { const { f, r, e } = bella(1)
    fight._castSub(f, r, e.cell, 13573, 6)
    t('Don d’Aura : l’Aura passe sur la cible', f.auras[1].bearer === e.id)
    fight._auraTurnStart(f, r)
    t('Don d’Aura : toujours sur la cible au tour suivant', f.auras[1].bearer === e.id)
    fight._auraTurnStart(f, r)
    t('Don d’Aura : revient au bout de 2 tours', f.auras[1].bearer === r.id)
    fight._castSub(f, r, e.cell, 13573, 6); fight._castSub(f, r, r.cell, 13573, 6)
    t('Don d’Aura sur soi : rappel', f.auras[1].bearer === r.id) }
  for (const emb of [false, true]) { const { f, r, e } = bella(1)
    e.cell = at(1, 0); f.map = { cells: map.cells.map((c, i) => i === at(4, 0) ? { l: 0 } : c) } // mur à 3 cases de la cible
    if (emb) fight._castSub(f, r, r.cell, 13851, 1) // Emblème Bellaphone : Ire (état 1338)
    fight._castSub(f, r, r.cell, 13767, 6)
    t(emb ? 'Ire + emblème : poussée bloquée avec dommages de collision' : 'Ire : poussée hors de l’Aura sans dommages de collision', emb ? e.life < 500 : e.life === 500 && e.cell === at(3, 0)) }
  { const { f, r, e } = bella(1); fight._boss.kill(f, e, r)
    t('Aura : retirée à la mort du Bellaphone', !f.auras[1]) }
  { const o = scene(); o.r.character = { name: 'B', level: 60, breed: 21, lineage: 3 }; fight._castInitialSpells(o.f)
    t('Maturité : Juvénile sous le niveau 70 (Souffle 13583)', o.f.auras[1] && o.f.auras[1].spellId === 13583) }

  // ---- Zabelle (Temple de Bakara) : Aura de monstre (3055) déclenchée en y entrant
  { const { f, r, e } = scene(); r.cell = at(-3, 0)
    fight._castSub(f, e, e.cell, 13689, 1) // Présence dévorante (Aura Feu de taille 2)
    fight._updateAuras(f)
    t('Zabelle : rien tant qu’on est dehors', r.life === 500)
    r.cell = at(2, 0); fight._updateAuras(f)
    const hit = 500 - r.life, max = r.maxLife
    t('Zabelle : entrer déclenche l’Aura (dommages et −25 % de vitalité)', hit > 0 && max < 500)
    fight._updateAuras(f)
    t('Zabelle : une seule fois tant qu’on reste dedans', 500 - r.life === hit)
    r.cell = at(-3, 0); fight._updateAuras(f)
    t('Zabelle : la vitalité revient en sortant (moins l’érosion du coup)', r.maxLife > 490 && !r.buffs.length) }

  // ---- Zabelle : Progéniture (Embryon d'Asalar) puis Éclosion à la fin du tour de l'embryon (effet 3023)
  { const { f, e } = scene(); e.monster = { id: 5377, grade: 5, level: 70, name: 'Zabelle', spells: [] }
    const c = at(3, 2)
    fight._castSub(f, e, c, 13529, 1)
    const emb = f.fighters.find(x => x.alive && x.monster && x.monster.id === 5379)
    t('Zabelle : Embryon d’Asalar invoqué, Éclosion en attente d’un tour', !!emb && emb.buffs.some(b => b.kind === 'delayed'))
    // tour 1 de l'embryon : l'Éclosion s'arme ; fin du tour 1 : elle part, avec un tour de retardement ; début du tour 2 : éclosion
    if (emb) { fight._delayedEffects(f, emb); fight._fireTriggers(f, emb, /TE/) }
    t('Zabelle : rien n’éclot avant le tour suivant de l’embryon', emb && emb.alive)
    if (emb) fight._delayedEffects(f, emb)
    const born = f.fighters.find(x => x.alive && x.monster && [5367, 5369, 5371, 5373, 5375].includes(x.monster.id))
    t('Zabelle : l’embryon éclot en rejeton d’Asalar sur sa case', emb && !emb.alive && born && born.cell === c) }

  // ---- Résistances comme le client : fixes retirées avant les %, 50 % au plus pour un personnage en combat
  { const R = fight._resist
    t('Résistances : fixes avant les % (1000, 40 %, 100 fixes → 540)', R({ res: { fire: 40 }, fixedRes: { fire: 100 } }, 'fire', 1000) === 540)
    t('Résistances : personnage plafonné à 50 % en combat', R({ isPlayer: true, res: { fire: 70 }, fixedRes: {} }, 'fire', 1000) === 500)
    t('Résistances : monstre jusqu’à 100 %', R({ res: { fire: 100 }, fixedRes: {} }, 'fire', 1000) === 0 && R({ res: { fire: 70 }, fixedRes: {} }, 'fire', 1000) === 300)
    t('Résistances : négatives sans plancher, résistance critique avec les fixes', R({ res: { air: -50 }, fixedRes: { air: 10 } }, 'air', 100, 10) === 120) }

  // ---- 1033 % de Vitalité (Dernier Souffle −40 %) : de la caractéristique Vitalité, pas des PV max
  { const { f, r } = scene(); r.maxLife = r.life = 3845 // niveau 200 : 1045 PV de base + 2800 Vitalité
    fight._applyEffect(f, r, r.cell, fx(1033, 40, { duration: 2, targetMask: 'C' }), false, 2810)
    t('Dernier Souffle : −40 % de la Vitalité (−1120), pas des PV max', r.maxLife === 3845 - 1120) }
  // ---- limite d'invocations : seules celles qui prennent une place comptent (useSummonSlot)
  { const { f, r } = scene(); r.isPlayer = true; r.carac.summons = 0; f.fighters = f.fighters.filter(x => !x.summoner)
    const free = () => { for (let c = 100; c < 460; c++) if (!f.fighters.some(x => x.alive && x.cell === c) && (f.map.cells[c].l & 1)) return c }
    const inv = id => { const n = f.fighters.length; fight._applyEffect(f, r, free(), fx(181, id, { diceSide: 1, rawZone: 'P', targetMask: 'a,A' }), false, 1); return f.fighters.length > n }
    t('Invocations : une créature, puis une Cawotte et une tourelle malgré la limite', inv(246) && inv(556) && inv(3287))
    t('Invocations : une seconde créature reste refusée', !inv(262))
    f.fighters.filter(x => x.monster && x.monster.id === 246).forEach(x => { x.alive = false })
    r.carac.summons = 1; t('Invocations : +1 invocation de l’équipement', f.fighters.filter(x => x.monster && x.monster.id === 262 && x.alive).length === 0 && inv(262) && inv(246) && !inv(262))
    f.fighters.filter(x => x.monster && [246, 262].includes(x.monster.id)).forEach(x => { x.alive = false }); r.carac.summons = 0
    t('Invocations : la Cawotte ne prend pas la place d’une créature', inv(262)) }
  // ---- PV des bombes : PV max de début de combat, malgré l'érosion et Dernier Souffle
  { const { f, r } = scene(); r.maxLife = r.life = 3845; r.eroded = 0
    fight._applyEffect(f, r, r.cell, fx(1033, 40, { duration: 2, targetMask: 'C' }), false, 2810)
    r.maxLife -= 500; r.eroded = 500 // érosion
    t('Bombes : PV max de début de combat retrouvés sur un ancien état', fight._startLifeOf(r) === 3845)
    r.startMaxLife = 3609; t('Bombes : PV max de début de combat gardés', fight._startLifeOf(r) === 3609)
    r.isPlayer = true; f.phase = 'fighting'; f.session.fight = f
    await fight.labEdit(f.session, { id: r.id, maxLife: 9000 })
    t('Bombes : PV max retouchés en plein combat, celles à venir gardent ceux du début', r.maxLife === 9000 && fight._startLifeOf(r) === 3609)
    delete r.startMaxLife; r.maxLife = 3845; r.eroded = 0; r.buffs = []; await fight.labEdit(f.session, { id: r.id, maxLife: 9000 })
    t('Bombes : même chose sur un ancien état', fight._startLifeOf(r) === 3845) }
  // ---- Roublabot (données : ni poussé, ni porté, ni échangé) ; une bombe, elle, est attirée
  { const { f, r, e } = scene(); e.monster = { id: 3120, name: 'Roublabot' }; e.cell = at(3, 0)
    fight._pushTarget(f, r, e, 2, true); const tire = rel(e.cell); fight._pushTarget(f, r, e, 2, false); const pousse = rel(e.cell)
    fight._applyEffect(f, r, e.cell, fx(8, 0, { targetMask: 'a,A' }), false, 1)
    t('Roublabot : ni attiré, ni poussé, ni échangé', tire === '3,0' && pousse === '3,0' && rel(e.cell) === '3,0') }
  // ---- Stratagème (1100) : la bombe revient à la case d'avant l'attirance, puis encore avant ; case prise = échange
  { const { f, r, e } = scene(); e.monster = { id: 3112, name: 'Explobombe' }; e.cell = at(5, 0)
    fight._pushTarget(f, r, e, 1, true); fight._pushTarget(f, r, e, 2, true); const loin = rel(e.cell)
    const retour = () => { fight._applyEffect(f, r, e.cell, fx(1100, 0, { targetMask: 'a,A' }), false, 8577); return rel(e.cell) }
    const un = retour(), deux = retour(), trois = retour()
    t('Stratagème : retour à la position précédente après une attirance', loin === '2,0' && un === '4,0' && deux === '5,0' && trois === '5,0') }
  // ---- mort pendant son propre tour (Roublabot) : la main passe sans « Fin du tour », une seule fois
  { const { f, r, e } = scene(); f.phase = 'fighting'; f.timeline = [r, e]; f.turn = 0; f.sandbox = true
    const vivant = fight._endIfDead(f, r); r.alive = false; r.summoner = 99
    f.fighters.push({ ...r, id: 99, alive: true, summoner: undefined, buffs: [] })
    const mort = fight._endIfDead(f, r), encore = fight._endIfDead(f, r)
    t('Mort pendant son tour : la main passe, une seule fois', vivant === false && mort === true && f.waitingReady === true && encore === false) }
  // ---- état rechargé : le client reçoit les tours restants d'un effet, une durée permanente (-1) reste telle quelle
  { const m = d => ({ actionId: 153, effect: { turnDuration: d } }), L = (d, turns) => fight._leftMsg({ msg: m(d), turns }).effect.turnDuration
    t('Reprise : tours restants envoyés au client', L(2, 1) === 1 && L(2, 2) === 2 && L(-1, 999) === -1) }
  // ---- 1043 Aspirateur (Roublabot) : case visée libre, le premier combattant aligné derrière elle est attiré jusqu'à elle
  { const { f, r, e } = scene(); e.cell = at(5, 0)
    fight._applyEffect(f, r, at(2, 0), fx(1043, 0), false, 2819)
    t('Aspirateur : cible derrière la case visée attirée jusqu’à elle', rel(e.cell) === '2,0') }
  { const { f, r, e } = scene(); e.cell = at(5, 0); f.map = { cells: map.cells.map((c, i) => i === at(4, 0) ? { l: 0 } : c) }
    fight._applyEffect(f, r, at(2, 0), fx(1043, 0), false, 2819)
    t('Aspirateur : un obstacle entre les deux, rien ne bouge', rel(e.cell) === '5,0') }

  process.exit(process.exitCode || 0)
})().catch(e => { console.error(e); process.exit(1) })
