// 6. Recale les caractéristiques élémentaires des monstres sur les dégâts « environ N » des fiches de Papycha (dédiées à Touch).
// Pour chaque sort décrit (« Cyclore : un sort neutre … d'environ 550 de dommages »), on retrouve le sort du monstre dans les
// données, on prend la moyenne de ses jets au grade le plus haut et on en déduit la caractéristique qui donne N
// (même formule que computeDamage : jet × (100 + carac + puissance) / 100 + dommages).
// -> donnees/stats_papycha.json : { source, lu, monstres: { id: { g: [[force, intel, chance, agi, dommages, puissance] par grade], indices } } }
// Pages mises en cache dans pages/ (hors Git). Relancer avec --frais pour tout retélécharger.
const fs = require('fs'), path = require('path')
const ROOT = path.join(__dirname, '..', '..'), DIR = path.join(__dirname, 'pages')
const H = { headers: { 'User-Agent': 'labo-local/1.0' } }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const get = async u => { for (let i = 0; i < 3; i++) { try { const r = await fetch(u, H); if (r.status === 200) return await r.text(); if (r.status === 404) return null } catch (e) {} await sleep(2000) } return null }
const strip = s => s.replace(/<[^>]+>/g, ' ').replace(/&#8217;|&rsquo;/g, "'").replace(/&#039;/g, "'").replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’'`]/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim()
const load = f => { const x = JSON.parse(fs.readFileSync(path.join(ROOT, 'donnees', 'raw', 'fr', f + '.json'), 'utf8')); return Array.isArray(x) ? x : Object.values(x) }

// effet de dommages -> caractéristique (index dans la ligne de stats) et mot de Papycha
const EFF = { 96: 2, 97: 0, 98: 3, 99: 1, 100: 0, 91: 2, 92: 0, 93: 3, 94: 1, 95: 0 }
const EL = { 96: 'eau', 97: 'terre', 98: 'air', 99: 'feu', 100: 'neutre', 91: 'eau', 92: 'terre', 93: 'air', 94: 'feu', 95: 'neutre' }

async function pages() {
  fs.mkdirSync(DIR, { recursive: true })
  const fresh = process.argv.includes('--frais')
  const cached = u => path.join(DIR, u.replace(/\/$/, '').split('/').pop() + '.html')
  const fetchPage = async u => {
    const f = cached(u)
    if (!fresh && fs.existsSync(f)) return fs.readFileSync(f, 'utf8')
    const h = await get(u); await sleep(600)
    fs.writeFileSync(f, h || '')
    return h
  }
  const home = await get('https://papycha.fr/')
  const all = new Set([...home.matchAll(/href="(https:\/\/papycha\.fr\/[^"#?]+\/)"/g)].map(m => m[1]))
  for (const u of [...all].filter(u => /\/donjons?(-nv|-de)[^/]*\/$|\/donjons\/$/.test(u))) {
    const h = await get(u); await sleep(400)
    if (h) for (const m of h.matchAll(/href="(https:\/\/papycha\.fr\/[^"#?]+\/)"/g)) all.add(m[1])
  }
  const out = []
  for (const u of all) {
    if (/\/quetes\/|succes|chemin-du|barre-de|concours|\/category\/|\/tag\/|\/author\/|\/donjons?(-nv|-de)|\/donjons\/$/.test(u)) continue
    const h = await fetchPage(u)
    if (h && h.includes('papycha-monster-card')) { out.push({ url: u, html: h }); process.stdout.write('.') }
  }
  console.log('\npages avec fiches de monstres', out.length)
  return out
}

// fiches : identifiant (image), nom, niveaux, sorts décrits avec « environ N »
function cards(html) {
  const out = []
  for (const part of html.split('wp-block-papycha-monster-card').slice(1)) {
    const id = Number((part.match(/monsters\/(?:200\/)?(\d+)\.png/) || [])[1])
    if (!id) continue
    const lv = (strip((part.match(/pcm-card__level">([\s\S]*?)<\/p>/) || [])[1] || '').match(/\d+/g) || []).map(Number)
    // description en texte libre (une puce ou un paragraphe par sort) : chaque « environ N » avec le texte qui le précède
    const desc = (part.match(/pcm-card__description([\s\S]*?)<\/section>/) || [])[1] || ''
    const spells = []
    for (const blk of desc.split(/<\/li>|<\/p>|<br\s*\/?>/)) {
      const t = strip(blk)
      for (const n of t.matchAll(/environ\s+(\d[\d ]{0,6}?)(?:\s*(?:à|-)\s*(\d[\d ]{0,6}?))?(?=\D|$)/gi)) {
        const a = Number(n[1].replace(/\s/g, '')), b = n[2] ? Number(n[2].replace(/\s/g, '')) : a
        const near = norm(t.slice(Math.max(0, n.index - 80), n.index + n[0].length + 40))
        spells.push({ before: norm(t.slice(0, n.index)), value: (a + b) / 2, els: ['neutre', 'terre', 'feu', 'eau', 'air'].filter(e => new RegExp('\\b' + e + '\\b').test(near)), text: t.slice(0, 200) })
      }
    }
    out.push({ id, name: strip((part.match(/<h3>([\s\S]*?)<\/h3>/) || [])[1] || ''), lv, spells })
  }
  return out
}

;(async () => {
  const monsters = new Map(load('Monsters').map(m => [m.id, m]))
  const spells = new Map(load('Spells').map(s => [s.id, s]))
  const levels = new Map(load('SpellLevels').map(l => [l.id, l]))
  const old = JSON.parse(fs.readFileSync(path.join(ROOT, 'donnees', 'stats_monstres.json'), 'utf8')).monstres
  const seen = new Map()
  for (const p of await pages()) for (const c of cards(p.html)) {
    const prev = seen.get(c.id)
    if (!prev || c.spells.length > prev.spells.length) seen.set(c.id, { ...c, url: p.url })
  }
  const result = {}, report = { fiches: seen.size, recales: 0, sansIndice: 0, sortsIntrouvables: [] }
  for (const c of seen.values()) {
    const m = monsters.get(c.id)
    if (!m || !c.spells.length) { report.sansIndice++; continue }
    const top = m.grades[m.grades.length - 1], g = m.grades.length
    const o = old[c.id], oldTop = o ? o.g[Math.min(o.g.length, g) - 1] : null
    const fixed = oldTop ? oldTop[4] : 0, power = oldTop ? oldTop[5] : 0
    const per = [[], [], [], []], indices = []
    for (const s of c.spells) {
      // le sort : dernier nom de sort du monstre cité avant le nombre, sinon son seul sort de dommages directs
      const own = (m.spells || []).map(i => spells.get(i)).filter(Boolean)
      let sp = null, at = -1
      for (const x of own) { const nm = norm(x.nameId), k = s.before.lastIndexOf(nm); if (nm.length > 2 && k > at) { at = k; sp = x } }
      if (!sp) {
        const direct = own.filter(x => ((levels.get(x.spellLevels[0]) || {}).effects || []).some(e => EFF[e.effectId] !== undefined && !e.duration))
        if (direct.length === 1) sp = direct[0]
      }
      if (!sp) { report.sortsIntrouvables.push(c.name + ' : ' + s.text.slice(0, 90)); continue }
      const lvl = levels.get(sp.spellLevels[Math.min(g, sp.spellLevels.length) - 1])
      let dmg = (lvl.effects || []).filter(e => EFF[e.effectId] !== undefined && !e.isPreview && !e.random && !e.duration && (!e.triggers || e.triggers === 'I'))
      if (s.els.length === 1 && dmg.some(e => EL[e.effectId] === s.els[0])) dmg = dmg.filter(e => EL[e.effectId] === s.els[0])
      const stats = new Set(dmg.map(e => EFF[e.effectId]))
      if (!dmg.length || stats.size !== 1) continue
      const base = dmg.reduce((n, e) => n + (e.diceNum + Math.max(e.diceNum, e.diceSide || 0)) / 2, 0)
      if (base <= 0) continue
      const stat = Math.round((s.value - fixed) * 100 / base - 100 - power)
      if (stat < 0 || stat > 3000) continue // indice incohérent (multiplicateur, texte mal lu)
      const k = [...stats][0]
      per[k].push(stat); indices.push({ sort: sp.nameId, environ: s.value, base, carac: ['force', 'intelligence', 'chance', 'agilité'][k], valeur: stat })
    }
    if (!indices.length) { report.sansIndice++; continue }
    const med = a => { const b = [...a].sort((x, y) => x - y); return b[Math.floor((b.length - 1) / 2)] }
    // caractéristiques sans indice : celles de DofusDB (ou de l'estimation) multipliées par le rapport moyen des recalées
    const est = Math.floor(top.level * (top.level > 50 ? 3.3 : 5.8))
    const prevTop = oldTop ? oldTop.slice(0, 4) : [est, est, est, est]
    const known = per.map(a => a.length ? med(a) : null)
    const ratios = known.map((v, i) => v != null && prevTop[i] > 0 ? v / prevTop[i] : null).filter(x => x != null)
    const ratio = ratios.length ? ratios.reduce((a, b) => a + b, 0) / ratios.length : 1
    const topStats = known.map((v, i) => v != null ? v : Math.round(prevTop[i] * ratio))
    // autres grades : proportionnels au niveau
    const rows = m.grades.map(gr => [...topStats.map(v => Math.round(v * gr.level / top.level)), oldTop ? oldTop[4] : 0, oldTop ? oldTop[5] : 0])
    result[c.id] = { nom: m.nameId, url: c.url, g: rows, avant: oldTop, source: o ? o.s : 'estimee', indices }
    report.recales++
  }
  const file = path.join(ROOT, 'donnees', 'stats_papycha.json')
  fs.writeFileSync(file, JSON.stringify({ source: 'papycha.fr (fiches de donjon, dégâts « environ N »)', lu: new Date().toISOString().slice(0, 10), monstres: result }, null, 1))
  console.log('fiches', report.fiches, 'recalés', report.recales, 'sans indice exploitable', report.sansIndice, 'sorts introuvables', report.sortsIntrouvables.length)
})().catch(e => console.log('ERR', e.stack))
