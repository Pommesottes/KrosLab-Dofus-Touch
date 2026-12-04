// Met à jour le labo sur la dernière version de Dofus Touch : node outils/maj_jeu.js
// 1. config du client (versions des assets et de l'interface) ;
// 2. client officiel (build/script.js, build/styles-native.css), l'ancienne version gardée en .old ;
// 3. toutes les classes de données (donnees/raw/fr et cache/data/map), plus les textes déjà en cache ;
// 4. assets : on reprend l'ancien cache (liens physiques) sauf les fichiers qu'Ankama déclare changés
//    (assetsVersions.json), qui sont tous retéléchargés (nouvelle classe, cartes, sons…) ;
// 5. interface : toutes les images citées par la nouvelle feuille de style.
// À relancer à chaque mise à jour du jeu, serveur arrêté de préférence. Rien d'autre n'est envoyé à Ankama.
'use strict'
const fs = require('fs'), path = require('path')
const ROOT = path.join(__dirname, '..')
const CACHE = path.join(ROOT, 'cache'), RAW = path.join(ROOT, 'donnees', 'raw')
const ANKAMA = 'https://dt-proxy-production-login.ankama-games.com'
const CDN = 'https://dofustouch.cdn.ankama.com/assets/'
const UA = { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13)' }

async function get(url, opts = {}, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { ...opts, headers: { ...UA, ...(opts.headers || {}) } })
      if (r.status === 404 || r.status === 403) return null
      if (!r.ok) throw new Error(r.status + ' ' + url)
      return Buffer.from(await r.arrayBuffer())
    } catch (e) { if (i >= tries) throw e; await new Promise(r => setTimeout(r, 1000 * i)) }
  }
}
const write = (f, buf) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf) }
// tâches en parallèle (n à la fois), avec un compteur
async function pool(items, n, fn, label) {
  let i = 0, done = 0, fail = []
  const t0 = Date.now()
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      const it = items[i++]
      try { if (!(await fn(it))) fail.push(it) } catch (e) { fail.push(it) }
      if (++done % 200 === 0) console.log(`  ${label} : ${done}/${items.length}`)
    }
  }))
  console.log(`  ${label} : ${done - fail.length}/${items.length} en ${Math.round((Date.now() - t0) / 1000)} s` + (fail.length ? `, ${fail.length} absents` : ''))
  return fail
}
const versionOf = url => url.split('/assets/')[1]
// comme server.js : nom local sans caractères interdits par Windows, adresse du CDN avec « , » et « * » tels quels
const assetFile = rel => String(rel).replace(/[*<>:"|?]/g, '_')

;(async () => {
  // 1. config
  const oldCfg = JSON.parse(fs.readFileSync(path.join(CACHE, 'config.upstream.json'), 'utf8'))
  const cfgBuf = await get(`${ANKAMA}/config.json?lang=fr`)
  const cfg = JSON.parse(cfgBuf)
  const oldA = versionOf(oldCfg.assetsUrl), newA = versionOf(cfg.assetsUrl)
  const oldU = versionOf(oldCfg.uiUrl), newU = versionOf(cfg.uiUrl)
  console.log(`assets ${oldA} → ${newA}\ninterface ${oldU} → ${newU}`)

  // 2. client
  const old = {}
  for (const f of ['script.js', 'styles-native.css']) {
    const p = path.join(CACHE, 'client', f)
    if (fs.existsSync(p)) old[f] = fs.readFileSync(p)
    const buf = await get(`${ANKAMA}/build/${f}`)
    if (!buf) throw new Error('client introuvable : ' + f)
    if (old[f] && !old[f].equals(buf)) fs.writeFileSync(p + '.old', old[f]) // version précédente, seulement si elle change
    write(p, buf)
  }
  const js = fs.readFileSync(path.join(CACHE, 'client', 'script.js'), 'utf8')
  const ver = s => ((s.match(/window\.buildVersion\s?=\s?"([\d.\-]+)"/) || [])[1])
  const app = (js.match(/appVersion\s*[:=]\s*"(\d+\.\d+(?:\.\d+)*)"/) || [])[1] || '1.0.0'
  console.log(`client ${ver(String(old['script.js'] || ''))} → ${ver(js)} (app ${app})`)
  write(path.join(CACHE, 'config.upstream.json'), cfgBuf)
  write(path.join(RAW, 'config.json'), cfgBuf)

  // 3. données
  const classes = new Set()
  for (const d of [path.join(RAW, 'fr'), path.join(CACHE, 'data', 'map')])
    for (const f of fs.existsSync(d) ? fs.readdirSync(d) : []) if (f.endsWith('.json')) classes.add(f.slice(0, -5))
  const where = cls => fs.existsSync(path.join(RAW, 'fr', cls + '.json')) ? path.join(RAW, 'fr', cls + '.json') : path.join(CACHE, 'data', 'map', cls + '.json')
  const dataFail = await pool([...classes], 4, async cls => {
    const buf = await get(`${ANKAMA}/data/map?lang=fr&v=${app}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ class: cls }) })
    if (!buf) return false
    JSON.parse(buf) // doit être du JSON valide
    write(where(cls), buf)
    return true
  }, 'classes de données')
  // textes et dictionnaires déjà demandés par le client (le corps de la requête est dans le nom du fichier)
  const misc = []
  for (const kind of ['dictionary', 'text']) {
    const d = path.join(CACHE, 'data', kind)
    for (const f of fs.existsSync(d) ? fs.readdirSync(d) : []) {
      try { const k = JSON.parse(Buffer.from(f.slice(kind.length + 1, -5), 'base64url').toString()); misc.push({ kind, f: path.join(d, f), k }) } catch {}
    }
  }
  await pool(misc, 4, async ({ kind, f, k }) => {
    const buf = await get(`${ANKAMA}/data/${kind}?lang=${k.lang || 'fr'}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(k.body) })
    if (buf) write(f, buf)
    return !!buf
  }, 'textes')

  // 4. assets
  if (oldA !== newA) {
    const listBuf = await get(`${ANKAMA}/assetsVersions.json?assetsVersion=${encodeURIComponent(oldA.split('_')[0])}&staticDataVersion=`)
    const changed = JSON.parse(listBuf).changedFiles || []
    if (changed.includes('/')) throw new Error('Ankama ne donne pas la liste des changements : mise à jour complète nécessaire')
    const ch = new Set(changed)
    const oldDir = path.join(CACHE, 'assets', oldA), newDir = path.join(CACHE, 'assets', newA)
    let linked = 0
    const walk = rel => {
      for (const e of fs.readdirSync(path.join(oldDir, rel), { withFileTypes: true })) {
        const r = rel ? rel + '/' + e.name : e.name
        if (e.isDirectory()) walk(r)
        else if (!ch.has(r)) {
          const dst = path.join(newDir, r)
          if (fs.existsSync(dst)) continue
          fs.mkdirSync(path.dirname(dst), { recursive: true })
          try { fs.linkSync(path.join(oldDir, r), dst) } catch { fs.copyFileSync(path.join(oldDir, r), dst) }
          linked++
        }
      }
    }
    if (fs.existsSync(oldDir)) walk('')
    console.log(`  assets repris de l'ancienne version : ${linked}`)
    const failA = await pool(changed, 8, async r => {
      const buf = await get(CDN + encodeURI(newA + '/' + r))
      if (!buf) return false
      write(path.join(newDir, r), buf)
      return true
    }, 'assets changés')
    if (failA.length) console.log('  absents :', failA.slice(0, 20).join(' '))
    fs.rmSync(oldDir, { recursive: true, force: true })
  }

  // 5. interface
  const css = fs.readFileSync(path.join(CACHE, 'client', 'styles-native.css'), 'utf8')
  const refs = [...new Set((css.match(/https:\/\/dofustouch\.cdn\.ankama\.com\/assets\/ui\/[^)"'\s]+/g) || []).map(u => u.split('/assets/')[1].split(/[?#]/)[0]))]
  await pool(refs, 8, async rel => {
    const f = path.join(CACHE, 'assets', ...assetFile(rel).split('/'))
    if (fs.existsSync(f)) return true
    const buf = await get(CDN + encodeURI(rel))
    if (!buf) return false
    write(f, buf)
    return true
  }, 'images de l\'interface')
  if (oldU !== newU) fs.rmSync(path.join(CACHE, 'assets', ...assetFile(oldU).split('/')), { recursive: true, force: true })

  if (dataFail.length) console.log('classes non trouvées :', dataFail.join(' '))
  console.log('Terminé. Relancer le serveur (les correctifs du client sont réappliqués au démarrage : voir « patch … » dans labo.log).')
})().catch(e => { console.error('ÉCHEC :', e.message); process.exit(1) })
