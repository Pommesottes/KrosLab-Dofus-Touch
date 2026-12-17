// Batterie approfondie des donjons (console de /labo, après tests-jeu.js) :
//   await import('/labo/tests-donjons.js?' + Date.now()); laboDonjons.run(['71', '69'])   puis lire laboDonjons.res
// Équipe de test : ton personnage (passe son tour) + un Iop et un Crâ parchottés (400 + 100 dans chaque caractéristique),
// en mode test (50 000 PV, 50 PA). Ils frappent le boss (sinon le monstre le plus proche) : à distance au tour 1, puis
// téléportés au contact. Audit du moteur actif (states/audit) : lancers, coups (dégâts bruts), tours des monstres.
// À la fin de chaque donjon, l'audit et le journal complet sont écrits dans save/labo/audit/<id>.json (analyse hors jeu).
const T = window.laboTest
const sleep = ms => new Promise(r => setTimeout(r, ms))
const D = window.laboDonjons = { res: {}, running: false, cur: null }
const ATK = {
  8: [8139, 8125, 8117, 8129, 8093, 8135, 8121, 8105, 8119],
  9: [5813, 5725, 5755, 5737, 5707, 5543, 12439, 5531],
}
const STAT = { strength: 400, intelligence: 400, chance: 400, agility: 400, vitality: 0, wisdom: 0 }
const SCROLL = { strength: 100, intelligence: 100, chance: 100, agility: 100, vitality: 100, wisdom: 100 }

async function st() { return api('states') }
const enemiesOf = s => (s.fighters || []).filter(f => f.team === 'enemies' && f.alive !== false && f.life > 0)
function neighbors(c, dmax = 1) {
  const p = T.P(c), out = []
  for (let k = 0; k < 560; k++) { const q = T.P(k); const d = Math.abs(p.x - q.x) + Math.abs(p.y - q.y); if (d >= 1 && d <= dmax) out.push([d, k]) }
  return out.sort((a, b) => a[0] - b[0]).map(x => x[1])
}

async function memberTurn(s, me, bossIds, round) {
  const breed = me.breed
  const list = ATK[breed]
  if (!list) return { skip: true }
  const en = enemiesOf(s)
  if (!en.length) return {}
  const target = en.find(f => bossIds.includes(f.monsterId)) || en.filter(f => !f.summoner).sort((a, b) => T.dist(a.cell, me.cell) - T.dist(b.cell, me.cell))[0] || en[0]
  if (round >= 3) {
    // au contact (Iop) ou à 3 cases (Crâ) de la cible, sur une case praticable libre
    const busy = new Set((s.fighters || []).filter(f => f.alive !== false && f.life > 0).map(f => f.cell))
    const want = breed === 9 ? [3, 2, 4, 1] : [1, 2]
    let dest = null
    for (const d of want) {
      dest = neighbors(target.cell, d).filter(c => T.dist(c, target.cell) === d).find(c => !busy.has(c) && (typeof walk !== 'function' || walk(c)))
      if (dest != null) break
    }
    if (dest != null && dest !== me.cell) { await T.edit({ id: me.id, cell: dest }); await sleep(700) }
  }
  let ok = 0, tries = 0
  for (const sp of list) {
    if (ok >= 5) break
    for (let k = 0; k < 2 && ok < 5; k++) {
      const s2 = await st(), t2 = enemiesOf(s2).find(f => f.id === target.id)
      if (!t2) return { target: target.name, ok, dead: true }
      const n0 = (s2.log || []).length ? s2.log[s2.log.length - 1].n : 0
      T.msg('GameActionFightCastRequestMessage', { spellId: sp, cellId: t2.cell })
      tries++
      await sleep(900)
      const s3 = await st()
      if ((s3.log || []).some(l => l.n > n0)) { ok++; await sleep(500) } else break
    }
  }
  return { target: target.name, ok, tries }
}

async function runOne(id, rounds) {
  const r = { id, start: Date.now() }
  D.cur = id
  const p = await T.preset(id)
  if (p.error) return { ...r, error: p.error }
  r.name = p.name
  const presets = await api('presets?q=')
  const pr = presets.find(x => String(x.id) === String(id)) || {}
  const bossIds = [].concat(pr.boss || [], (pr.bosses || []))
  // équipe de test : on remplace les alliés par un Iop et un Crâ, placés sur les cases rouges libres
  const busy = new Set([sc.playerCells[0], ...sc.monsters.map(m => m.cell)])
  const free = ((map && map.red || []).filter(walk)).filter(c => !busy.has(c))
  sc.allies = [8, 9].map((b, i) => ({ name: b === 8 ? 'TestIop' : 'TestCra', breed: b, sex: 0, level: 200, cell: free[i] != null ? free[i] : null, base: { ...STAT }, scroll: { ...SCROLL }, items: {} }))
  if (sc.allies.some(a => a.cell == null)) {
    // pas assez de cases rouges : cases libres voisines du personnage
    const nb = neighbors(sc.playerCells[0], 3).filter(c => !busy.has(c) && walk(c))
    sc.allies.forEach((a, i) => { if (a.cell == null) a.cell = nb[i] })
  }
  sc.challenges = []; sc.achievements = []; sc.turnTime = 0
  await api('states/audit', { method: 'POST', body: { on: true } })
  let s0 = await T.start()
  if (s0.error || !(await st()).inFight) {
    // client figé (panneau masqué : plus de dessin) : on recharge le jeu et on réessaie une fois
    r.reload = String(s0.error || 'pas de combat')
    gameFrame.src = '/?labo=1&t=' + Date.now()
    await sleep(5000); await T.ready()
    // nouvelle session après le rechargement : l'audit est à rallumer, sinon le fichier d'audit reste vide
    await api('states/audit', { method: 'POST', body: { on: true } })
    s0 = await T.start()
  }
  if (s0.error) return { ...r, error: s0.error }
  await api('states/god', { method: 'POST', body: { on: true } })
  await sleep(800)
  r.turns = []
  for (let guard = 0; guard < rounds * 4 + 8; guard++) {
    const s = await st()
    if (!s.inFight) break
    if (s.round > rounds) break
    const cur = (s.fighters || []).find(f => f.current)
    if (!cur) { await sleep(1000); continue }
    if (cur.team === 'allies') {
      // mode test : 50 PM, donc tout ennemi « à portée » pour l’IA tactique, qui fuyait sans fin : on garde 6 PM
      await T.edit({ id: cur.id, mp: 6 })
      const ally = (sc.allies || []).find(a => a.name === cur.name)
      const res = ally ? await memberTurn(s, { ...cur, breed: ally.breed }, bossIds, s.round) : { skip: true }
      r.turns.push({ round: s.round, who: cur.name, ...res })
      await T.endTurn(45000)
    } else await sleep(1500)
  }
  r.errors = await T.errors()
  r.refus = await T.log('refusé|pas encore géré|inconnu')
  const sv = await api('states/audit', { method: 'POST', body: { save: String(id), extra: { turns: r.turns, errors: r.errors, refus: r.refus, name: r.name } } })
  r.file = sv.file
  await T.finish()
  await api('states/god', { method: 'POST', body: { on: false } })
  await api('states/audit', { method: 'POST', body: { on: false } })
  r.ms = Date.now() - r.start
  await sleep(2500)
  return r
}

D.run = async function (ids, rounds = 6) {
  if (D.running) return 'déjà en cours'
  D.running = true; D.stop = false
  T.backup()
  try {
    for (const id of ids) {
      if (D.stop) break
      try { D.res[id] = await runOne(id, rounds) } catch (e) { D.res[id] = { id, error: String(e && e.stack || e) }; try { await T.finish() } catch (e2) {} }
    }
  } finally { T.restore(); D.running = false; D.cur = null }
  return 'fini'
}
export default D
