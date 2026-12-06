// Parcourt toutes les peaux de personnage (skins/characters/<n>.json, par le serveur du labo qui les met en cache)
// et les classe d'après leurs pièces : bouclier, cape, coiffe ou autre. Résultat : donnees/peaux_index.json
// { n: { cat, parts } }. Usage : serveur lancé, `node outils/peaux_scan.js [max]`
const fs = require('fs'), path = require('path'), http = require('http')
const ROOT = path.join(__dirname, '..')
const { check } = require('./apparences_verif.js')
const version = fs.readdirSync(path.join(ROOT, 'cache', 'assets')).filter(d => d.startsWith('3.')).sort().pop()
const PORT = process.env.PORT || 8090
const MAX = Number(process.argv[2]) || 6000
const OUT = path.join(ROOT, 'donnees', 'peaux_index.json')

const get = url => new Promise(res => http.get(url, r => { let s = ''; r.on('data', d => s += d); r.on('end', () => res(r.statusCode === 200 ? s : null)) }).on('error', () => res(null)))

async function main() {
  const out = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {}
  let next = 1, done = 0
  async function worker() {
    while (next <= MAX) {
      const n = next++
      if (out[n] !== undefined) continue
      const s = await get(`http://localhost:${PORT}/assets/${version}/skins/characters/${n}.json`)
      let parts = null
      try { parts = [...new Set(Object.values(JSON.parse(s).symbols).map(x => (x.className || '').replace(/^colorgray_\d+_/i, '').replace(/_?\d+$/, '')).filter(Boolean))] } catch {}
      out[n] = parts ? { cat: ['bouclier', 'cape', 'coiffe'].find(c => check(c, parts)) || 'autre', parts: parts.slice(0, 12) } : 0
      if (++done % 250 === 0) { process.stdout.write(n + ' '); fs.writeFileSync(OUT, JSON.stringify(out)) }
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))
  fs.writeFileSync(OUT, JSON.stringify(out))
  const count = {}
  for (const v of Object.values(out)) if (v) count[v.cat] = (count[v.cat] || 0) + 1
  console.log('\n', count, 'absentes :', Object.values(out).filter(v => !v).length)
}
main()
