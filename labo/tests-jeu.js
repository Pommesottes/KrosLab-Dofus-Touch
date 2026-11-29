// Aide aux tests en jeu par script (compétence .claude/skills/test-en-jeu). Chargée à la demande depuis la page /labo :
//   await import('/labo/tests-jeu.js?' + Date.now())   puis   const T = window.laboTest
// Toutes les fonctions sont asynchrones et renvoient des objets simples (lisibles par javascript_tool).
// Utilise les globales de la page : sc, api, launch, loadScenario, applyPreset, gameFrame, gameReady.
const sleep = ms => new Promise(r => setTimeout(r, ms))
const game = () => gameFrame.contentWindow
async function until(fn, ms = 20000, step = 250) {
  const end = Date.now() + ms
  for (;;) { let v; try { v = await fn() } catch (e) {} if (v) return v; if (Date.now() > end) return null; await sleep(step) }
}

// erreurs JavaScript du client, collectées depuis le chargement de l'aide (et après chaque rechargement du jeu)
const clientErrors = []
function hookErrors() {
  const w = game()
  if (!w || w.__laboTestHooked) return
  w.__laboTestHooked = true
  w.addEventListener('error', e => clientErrors.push(String(e.message || e.error)))
  w.addEventListener('unhandledrejection', e => clientErrors.push('promesse : ' + String(e.reason && (e.reason.message || e.reason))))
  const ce = w.console.error.bind(w.console)
  w.console.error = (...a) => { clientErrors.push(a.map(String).join(' ').slice(0, 300)); ce(...a) }
}

let logMark = 0, scBackup = null
const lastN = s => { const l = s.log || []; return l.length ? l[l.length - 1].n || 0 : 0 }
const after = (s, n) => (s.log || []).filter(l => (l.n || 0) > n).map(l => l.t)
const T = {
  // jeu prêt : connecté, personnage choisi
  async ready(ms = 60000) {
    const ok = await until(async () => typeof gameReady !== 'undefined' && gameReady && (await api('status')).connected, ms, 500)
    hookErrors()
    return { ready: !!ok }
  },
  // sauvegarde et remise du scénario de la page (à faire avant / après chaque test)
  backup() { scBackup = JSON.stringify(sc); return { ok: true } },
  // le brouillon de la page (localStorage) est réécrit aussi : sinon un rechargement ramène le scénario du test
  restore() { if (scBackup) { const o = JSON.parse(scBackup); for (const k of Object.keys(sc)) delete sc[k]; Object.assign(sc, o); try { saveDraft() } catch (e) {} } return { ok: !!scBackup } },
  // préconfiguration de donjon par nom (sous-chaîne, sans accents) ou identifiant
  async preset(q) {
    const n = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    const list = await api('presets?q=')
    const p = list.find(x => String(x.id) === String(q)) || list.find(x => n(x.name) === n(q)) || list.find(x => n(x.name).includes(n(q)))
    if (!p) return { error: 'préconfiguration introuvable : ' + q }
    await applyPreset(p)
    return { id: p.id, name: p.name, mapId: sc.mapId, monsters: sc.monsters.map(m => m.name) }
  },
  async scenario(id) { await loadScenario(id); return { name: sc.name, monsters: (sc.monsters || []).length } },
  // lance le combat, passe la phase de placement (Prêt) et attend le premier tour
  async start({ ready = true } = {}) {
    logMark = (await api('log')).total
    clientErrors.length = 0
    await launch()
    // phase de placement côté serveur (le client ne passe isFighting à vrai qu'au début du combat)
    const placed = await until(async () => { const s = await api('states'); return s.phase === 'placement' || s.inFight }, 30000)
    hookErrors()
    if (!placed) return { error: 'le combat n\'a pas été créé (phase ' + (await api('states')).phase + ')' }
    if (!ready) return { phase: 'placement' }
    await sleep(2500)
    T.msg('GameFightReadyMessage', { isReady: true })
    const st = await until(async () => { const s = await api('states'); return s.inFight && s }, 20000)
    return st ? { round: st.round, fighters: st.fighters.map(T._f) } : { error: 'le combat n\'a pas commencé' }
  },
  msg(name, data = {}) { game().dofus.sendMessage(name, data); return { sent: name } },
  _f: f => ({ id: f.id, name: f.name, monsterId: f.monsterId, team: f.team, life: f.life + '/' + f.maxLife, ap: f.ap, mp: f.mp, cell: f.cell, current: f.current, states: f.states }),
  // état du combat : tour, combattants, dernières lignes du journal
  async state(lines = 20) {
    const s = await api('states')
    return { inFight: s.inFight, round: s.round, fighters: (s.fighters || []).map(T._f), log: (s.log || []).slice(-lines).map(l => l.t) }
  },
  async me() { const s = await api('states'); return (s.fighters || []).map(T._f).find(f => f.current && f.team === 'allies') || null },
  // lance un sort (spellId 0 = arme) et renvoie ce qui s'est ajouté au journal
  async cast(spellId, cellId, wait = 2000) {
    const before = lastN(await api('states'))
    T.msg('GameActionFightCastRequestMessage', { spellId, cellId })
    await sleep(wait)
    const s = await api('states')
    return { log: after(s, before), fighters: (s.fighters || []).map(T._f) }
  },
  // géométrie des cases (comme game.js) : P(case) -> {x, y}, dist(a, b), voisines libres
  P(c) { let sx = 0, sy = 0, cell = 0; for (let a = 0; a < 20; a++) { for (let b = 0; b < 14; b++) if (cell++ === c) return { x: sx + b, y: sy + b }; sx++; for (let b = 0; b < 14; b++) if (cell++ === c) return { x: sx + b, y: sy + b }; sy-- } return null },
  dist(a, b) { const p = T.P(a), q = T.P(b); return Math.abs(p.x - q.x) + Math.abs(p.y - q.y) },
  // vrai déplacement (déclenche pièges, glyphes et murs) : liste de cases voisines, la case de départ en premier
  async walk(cells, wait = 2500) {
    const DIR = [[1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]]
    const keys = cells.map((c, i) => {
      if (i === cells.length - 1) return c
      const p = T.P(c), q = T.P(cells[i + 1]), d = DIR.findIndex(([x, y]) => x === Math.sign(q.x - p.x) && y === Math.sign(q.y - p.y))
      return (Math.max(0, d) << 12) | c
    })
    const before = lastN(await api('states'))
    T.msg('GameMapMovementRequestMessage', { keyMovements: keys, mapId: sc.mapId })
    await sleep(wait)
    const s = await api('states')
    return { log: after(s, before), fighters: (s.fighters || []).map(T._f) }
  },
  async move(cellId, wait = 2500) {
    // déplacement via l'édition (ne déclenche ni murs ni pièges) : préférer un vrai chemin si le test en dépend
    const m = await T.me(); if (!m) return { error: 'pas ton tour' }
    return T.edit({ id: m.id, cell: cellId }).then(r => sleep(wait).then(() => r))
  },
  // fin du tour : attend que la main revienne à l'équipe du joueur (ou la fin du combat)
  async endTurn(ms = 60000) {
    const s0 = await api('states'), r0 = s0.round, before = lastN(s0)
    const cur0 = ((s0.fighters || []).find(f => f.current) || {}).id
    T.msg('GameFightTurnFinishMessage', { isAfk: false })
    await sleep(800)
    // fini quand un autre membre de l'équipe a la main (ou le même au tour suivant), ou quand le combat s'arrête
    const s = await until(async () => {
      const s = await api('states'), c = (s.fighters || []).find(f => f.current)
      return (!s.inFight || (c && c.team === 'allies' && (c.id !== cur0 || s.round > r0))) && s
    }, ms, 500)
    const end = s || await api('states')
    return { inFight: end.inFight, round: end.round, log: after(end, before), fighters: (end.fighters || []).map(T._f), timeout: !s }
  },
  async turns(n = 1) { const out = []; for (let i = 0; i < n; i++) { const r = await T.endTurn(); out.push(r); if (!r.inFight || r.timeout) break } return out },
  edit(body) { return api('states/edit', { method: 'POST', body }) },
  // termine le combat en tuant les ennemis restants
  async finish() {
    const s = await api('states')
    if (!s.inFight) return { ended: true }
    for (const f of (s.fighters || []).filter(f => f.team === 'enemies')) await T.edit({ id: f.id, kill: true }).catch(() => {})
    const done = await until(async () => !(await api('states')).inFight, 15000)
    return { ended: !!done }
  },
  // erreurs depuis le lancement : serveur (labo.log : ERREUR, exception, TypeError…) et client
  async errors() {
    const l = await api('log?since=' + logMark + '&grep=' + encodeURIComponent('erreur|error|exception|undefined is not|cannot read'))
    return { serveur: l.lines, client: [...clientErrors] }
  },
  async log(grep = '', since = logMark) { return (await api('log?since=' + since + (grep ? '&grep=' + encodeURIComponent(grep) : ''))).lines },
  // client : états affichés, frise, marques au sol
  client() {
    const w = game(), fm = w.gui && w.gui.fightManager
    return {
      fighting: !!(w.gui && w.gui.playerData && w.gui.playerData.isFighting),
      fighters: fm ? fm.getFighters().map(id => { const f = fm.getFighter(id); return { id, life: f.data && f.data.stats && f.data.stats.lifePoints, states: f.states } }) : [],
      marks: w.background && w.background.zones ? Object.keys(w.background.zones).length : 0,
    }
  },
  sleep,
}
window.laboTest = T
export default T
