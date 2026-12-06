// Batterie des sorts de classe en jeu (console de /labo, après tests-jeu.js) :
//   await import('/labo/tests-sorts.js?' + Date.now()); laboSorts.run()   puis lire laboSorts.res
// Sorts par classe : labo/tests-sorts.json (breedSpellsId de Breeds.json, à refaire après une mise à jour du jeu).
// Chaque classe est jouée par un allié (7 par combat, ton personnage compte pour sa classe), en mode test
// (50 PA, 50 PM). Pour chaque sort : essai sur le monstre, sur soi, puis sur des cases autour, jusqu'à ce
// qu'une ligne apparaisse au journal ; sinon la dernière raison de refus de labo.log. Relances remises à
// zéro après chaque lancer, invocations retirées. Le monstre (Piou Sombre) est immobile et à 1 000 000 PV.
const T = window.laboTest
const sleep = ms => new Promise(r => setTimeout(r, ms))
const S = window.laboSorts = { res: {}, running: false }
const OFFS = [[1, 0], [0, 1], [-1, 0], [0, -1], [2, 0], [0, 2], [-2, 0], [0, -2], [1, 1], [-1, -1], [3, 0], [0, 3], [2, 2], [4, 0], [0, 4], [-3, 0], [5, 0], [0, 5], [6, 0]]
const cellAt = (x, y) => { for (let c = 0; c < 560; c++) { const p = T.P(c); if (p.x === x && p.y === y) return c } return -1 }

async function fighters() { return ((await api('states')).fighters || []) }

async function testSpell(me, id, mob) {
  const fs = await fighters(), self = fs.find(f => f.id === me), m = fs.find(f => f.id === mob)
  if (!self) return { ok: false, why: 'lanceur absent' }
  const busy = new Set(fs.filter(f => f.alive !== false).map(f => f.cell))
  const p = T.P(self.cell), cands = [m && m.cell, self.cell]
  for (const [dx, dy] of OFFS) { const c = cellAt(p.x + dx, p.y + dy); if (c >= 0 && !busy.has(c)) cands.push(c) }
  if (m) { const q = T.P(m.cell); for (const [dx, dy] of OFFS.slice(0, 4)) { const c = cellAt(q.x + dx, q.y + dy); if (c >= 0) cands.push(c) } }
  let why = ''
  for (const c of [...new Set(cands.filter(c => c != null))].slice(0, 14)) {
    const mark = (await api('log')).total
    const r = await T.cast(id, c, 1300)
    if (r.log.length) return { ok: true, cell: c }
    const l = (await T.log('refusé', mark)).pop(); if (l) why = l.replace(/^.*?:\s*(?=[^:]*$)/, '')
  }
  return { ok: false, why: why || 'aucune ligne au journal' }
}

async function cleanup(me, keep) {
  for (const f of await fighters()) if (!keep.has(f.id) && !f.dead) await T.edit({ id: f.id, kill: true }).catch(() => {})
  await T.edit({ id: me, ap: 50, mp: 50, cooldowns: true, dispel: true }).catch(() => {})
  try { gameFrame.contentWindow.laboResetCasts(me) } catch (e) {}
}

async function combat(breeds, D) {
  await T.preset('Piou Sombre')
  sc.monsters.forEach(m => { m.ai = 'fixed' })
  sc.allies = breeds.filter(b => b !== status.character.breedId).map(b => ({ name: 'B' + b, breed: b, sex: 0, level: 200, cell: null }))
  sc.challenges = []; sc.turnTime = 0
  renderTeams(); document.querySelector('#autoPlace').click(); await sleep(500)
  await api('states/god', { method: 'POST', body: { on: true } })
  const st = await T.start(); if (st.error) return { error: st.error }
  await api('states/god', { method: 'POST', body: { on: true } })
  const fs0 = await fighters(), mob = fs0.find(f => f.team === 'enemies').id
  await T.edit({ id: mob, maxLife: 1000000, life: 1000000 })
  const keep = new Set(fs0.map(f => f.id))
  const todo = new Set(fs0.filter(f => f.team === 'allies').map(f => f.id))
  for (let guard = 0; guard < 20 && todo.size; guard++) {
    const cur = (await fighters()).find(f => f.current)
    if (cur && todo.has(cur.id)) {
      const name = cur.name, breed = breeds.find(b => ('B' + b) === name) || status.character.breedId
      todo.delete(cur.id)
      const out = S.res[breed] = []
      for (const id of D.breeds[breed]) {
        await cleanup(cur.id, keep)
        const r = await testSpell(cur.id, id, mob)
        out.push({ id, name: D.names[id], ...r })
        if (!(await api('states')).inFight) return { error: 'combat terminé' }
      }
      await cleanup(cur.id, keep)
    }
    await T.endTurn(30000)
  }
  await T.finish()
  await api('states/god', { method: 'POST', body: { on: false } })
  return { ok: true }
}

S.run = async () => {
  S.running = true; S.log = []
  const D = await (await fetch('/labo/tests-sorts.json?' + Date.now())).json()
  const all = Object.keys(D.breeds).map(Number), mine = status.character.breedId
  const others = all.filter(b => b !== mine)
  const groups = [[mine, ...others.slice(0, 7)], others.slice(7, 14), others.slice(14)]
  for (const g of groups) if (g.length) { S.log.push(await combat(g, D).catch(e => ({ exc: String(e) }))); await sleep(3000) }
  S.running = false
  return S.res
}
