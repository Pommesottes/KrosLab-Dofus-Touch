// Analyse des audits de la batterie des donjons (labo/tests-donjons.js) : node outils/analyse_audit.js [id…]
// Lit save/labo/audit/<id>.json et écrit un résumé : erreurs, refus, IA (tours, lancers, sorts jamais lancés),
// dégâts des monstres (jet, brut, final ; écart au calcul attendu ; comparaison aux « environ N » de Papycha),
// lignes de mécaniques du journal (hors lancers et PV).
const fs = require('fs'), path = require('path')
const ROOT = path.join(__dirname, '..'), DIR = path.join(ROOT, 'save', 'labo', 'audit')
const load = f => { const x = JSON.parse(fs.readFileSync(path.join(ROOT, 'donnees', 'raw', 'fr', f + '.json'), 'utf8')); return Array.isArray(x) ? x : Object.values(x) }
const SPELLS = new Map(load('Spells').map(s => [s.id, s])), LEVELS = new Map(load('SpellLevels').map(s => [s.id, s]))
const MONSTERS = new Map(load('Monsters').map(m => [m.id, m]))
let PAPY = {}; try { PAPY = JSON.parse(fs.readFileSync(path.join(ROOT, 'donnees', 'stats_papycha.json'), 'utf8')).monstres } catch (e) {}
const STAT = { earth: 'strength', fire: 'intelligence', water: 'chance', air: 'agility', neutral: 'strength' }
const sname = id => id === 0 ? 'Arme' : (SPELLS.get(id) || {}).nameId || '#' + id
const norm = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const avg = a => a.length ? Math.round(a.reduce((t, x) => t + x, 0) / a.length) : null

function analyse(file) {
  const A = JSON.parse(fs.readFileSync(file, 'utf8'))
  const F = new Map(A.fighters.map(f => [f.id, f])), name = id => (F.get(id) || {}).name || id
  const out = { id: A.name, nom: A.extra && A.extra.name, tours: A.round, phase: A.phase }
  const ex = A.extra || {}
  out.erreurs = { serveur: (ex.errors && ex.errors.serveur || []).slice(0, 15), client: [...new Set(ex.errors && ex.errors.client || [])].slice(0, 15) }
  out.refus = [...new Set((ex.refus || []).map(l => l.replace(/^\[[\d:]+\]\s*/, '')))].slice(0, 30)
  out.equipe = (ex.turns || []).map(t => `T${t.round} ${t.who}: ${t.ok || 0}/${t.tries || 0} sorts sur ${t.target || '-'}${t.dead ? ' (mort)' : ''}`)
  // IA : par monstre
  const ia = {}
  for (const f of A.fighters.filter(f => f.team !== 'allies' && !f.isPlayer)) {
    const turns = A.audit.filter(a => a.k === 'turn' && a.f === f.id), casts = A.audit.filter(a => a.k === 'cast' && a.c === f.id)
    const m = MONSTERS.get(f.monsterId) || {}
    const used = {}; for (const c of casts) used[sname(c.sp)] = (used[sname(c.sp)] || 0) + 1
    const own = (m.spells || []).map(sname)
    ia[`${f.name} (${f.id}${f.summoner ? ', invoc.' : ''})`] = {
      tours: turns.length, lancers: casts.length, profil: turns[0] && turns[0].profile,
      sansAction: turns.filter(t => !t.casts && t.cell0 === t.cell).map(t => `T${t.r} ${t.stop} (PA ${t.ap0}, PM ${t.mp0})`),
      immobile: turns.filter(t => t.cell0 === t.cell).length, paRestants: avg(turns.map(t => t.ap)),
      sorts: used, jamais: own.filter(n => !used[n]), vie: `${f.life}/${f.maxLife}${f.alive ? '' : ' mort'}`,
    }
  }
  out.ia = ia
  // dégâts des monstres sur l'équipe, par sort
  const dmg = {}
  for (const h of A.audit.filter(a => a.k === 'hit')) {
    const src = F.get(h.src), tg = F.get(h.tg)
    if (!src || !tg || src.team === 'allies' || tg.team !== 'allies') continue
    const key = `${src.name} — ${h.sp != null ? sname(h.sp) : '?'} (${h.el || 'eff ' + h.eff})${h.ind ? ' [indirect]' : ''}`
    const d = dmg[key] = dmg[key] || { n: 0, jet: [], brut: [], final: [], attendu: [], crit: 0 }
    d.n++; if (h.crit) d.crit++
    if (h.jet != null) d.jet.push(h.jet)
    if (h.raw != null) d.brut.push(h.raw)
    d.final.push(h.loss + (h.shield || 0))
    if (h.jet != null && h.el) { const c = src.carac || {}; d.attendu.push(h.pw != null ? Math.floor(h.jet * (100 + h.pw) / 100) + (h.fx || 0) : Math.floor(h.jet * (100 + Math.max(0, c[STAT[h.el]] || 0) + (c.power || 0)) / 100) + (c.damages || 0)) } // pw/fx : caractéristiques au moment du coup (sinon celles de fin de combat)
  }
  out.degatsMonstres = Object.fromEntries(Object.entries(dmg).map(([k, d]) => [k, `${d.n} coups${d.crit ? ` (${d.crit} crit.)` : ''} · jet ${avg(d.jet)} · attendu ${avg(d.attendu)} · brut ${avg(d.brut)} · final ${avg(d.final)}${avg(d.brut) && avg(d.attendu) && Math.abs(avg(d.brut) / avg(d.attendu) - 1) > 0.15 ? ' ⚠ écart brut/attendu' : ''}`]))
  // Papycha : « environ N » sur une cible sans résistance
  const papy = []
  for (const f of A.fighters.filter(f => f.monsterId && PAPY[f.monsterId])) {
    for (const ind of PAPY[f.monsterId].indices || []) {
      const k = { 'force': 'strength', 'intelligence': 'intelligence', 'chance': 'chance', 'agilité': 'agility', 'agilite': 'agility' }[ind.carac] || 'strength'
      const c = f.carac || {}, labo = Math.floor(ind.base * (100 + Math.max(0, c[k] || 0) + (c.power || 0)) / 100) + (c.damages || 0)
      papy.push(`${f.name} — ${ind.sort} : Papycha ≈ ${ind.environ}, labo ${labo} (${Math.round(labo / ind.environ * 100)} %)`)
    }
  }
  out.papycha = papy
  // dégâts de l'équipe sur les monstres : résistances appliquées ?
  const res = {}
  for (const h of A.audit.filter(a => a.k === 'hit' && a.raw != null)) {
    const src = F.get(h.src), tg = F.get(h.tg)
    if (!src || !tg || src.team !== 'allies' || tg.team === 'allies') continue
    const k = `${tg.name} (${h.el})`, r = res[k] = res[k] || { brut: 0, final: 0, n: 0, zero: 0, pct: tg.res ? tg.res[h.el] : null }
    r.n++; r.brut += h.raw; r.final += h.amt; if (!h.amt) r.zero++
  }
  out.resistances = Object.fromEntries(Object.entries(res).map(([k, r]) => [k, `${r.n} coups, subi ${Math.round(r.final / Math.max(1, r.brut) * 100)} % du brut (rés. ${r.pct} %)${r.zero ? `, ${r.zero} à 0` : ''}`]))
  // mécaniques : lignes du journal hors lancers et pertes de PV, regroupées (chiffres masqués)
  const mec = {}
  for (const l of A.log || []) {
    const t = l.t
    if (/ lance |: −\d+ PV|: \+\d+ PV|^(Début|Fin) du tour|^Tour \d+/.test(t)) continue
    const k = t.trim().replace(/\d+/g, '#')
    mec[k] = mec[k] || { n: 0, ex: t.trim(), r: l.r }; mec[k].n++
  }
  out.mecaniques = Object.values(mec).sort((a, b) => a.r - b.r).map(m => `${m.n}× ${m.ex}`).slice(0, 80)
  return out
}

const ids = process.argv.slice(2)
const files = fs.readdirSync(DIR).filter(f => f.endsWith('.json') && (!ids.length || ids.includes(f.replace(/\.json$/, ''))))
const all = files.map(f => analyse(path.join(DIR, f)))
const outFile = path.join(DIR, '_analyse.json')
fs.writeFileSync(outFile, JSON.stringify(all, null, 1))
console.log(JSON.stringify(all, null, 1))
