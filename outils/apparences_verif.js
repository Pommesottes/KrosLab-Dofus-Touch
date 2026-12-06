// Vérifie donnees/apparences.json : les numéros de peau de DofusBook ne sont pas toujours ceux de Touch
// (Bouclier du Parangon -> une coiffure, Cape du flambeur -> un corps entier…).
// On lit chaque peau (skins/characters/<n>.json, par le serveur du labo, qui la met en cache)
// et on ne garde que celles dont les pièces correspondent à la catégorie de l'objet.
// Usage : serveur lancé, puis `node outils/apparences_verif.js`
const fs = require('fs'), path = require('path'), http = require('http')
const ROOT = path.join(__dirname, '..')
const FILE = path.join(ROOT, 'donnees', 'apparences.json')
const load = n => { const j = require(path.join(ROOT, 'donnees', 'raw', 'fr', n + '.json')); return Array.isArray(j) ? Object.fromEntries(j.map(x => [x.id, x])) : j }
const items = load('Items'), types = load('ItemTypes')
const version = fs.readdirSync(path.join(ROOT, 'cache', 'assets')).filter(d => d.startsWith('3.')).sort().pop()
const PORT = process.env.PORT || 8090

const get = url => new Promise((res, rej) => http.get(url, r => { let s = ''; r.on('data', d => s += d); r.on('end', () => res(r.statusCode === 200 ? s : null)) }).on('error', rej))

// catégorie d'apparence d'un objet : 7 bouclier, 10 coiffe, 11 cape (apparats 24, 26, 27 ramenés à ces catégories)
const CAT = { 7: 'bouclier', 24: 'bouclier', 10: 'coiffe', 26: 'coiffe', 11: 'cape', 27: 'cape' }
const RULES = {
  bouclier: { need: /bouclier/i, deny: /tete|coiffure|chapeau|cape|corps|torse|jambe|cheveux|alliance|guild/i },
  cape: { need: /cape/i, deny: /tete|chapeau|bandeau|bouclier|corps|torse|jambe|cheveux|alliance|guild/i },
  coiffe: { need: /chapeau|bandeau|masque|coiffe|casque/i, deny: /bras|jambe|pied|corps|torse|bouclier|cape|alliance|guild|main[dg]/i },
}
const check = exports.check = (cat, names) => { const r = RULES[cat]; return !!r && names.some(n => r.need.test(n)) && !names.some(n => r.deny.test(n)) }

async function main() {
  const data = JSON.parse(fs.readFileSync(FILE, 'utf8'))
  const all = { ...(data.rejets || {}), ...data.items }
  const keep = {}, rejets = {}, cache = {}
  let i = 0
  for (const [gid, skin] of Object.entries(all)) {
    const it = items[gid], t = it && types[it.typeId], cat = t && CAT[t.superTypeId]
    if (!cat) { rejets[gid] = skin; continue }
    if (!(skin in cache)) {
      const s = await get(`http://localhost:${PORT}/assets/${version}/skins/characters/${skin}.json`).catch(() => null)
      let names = []
      try { names = Object.values(JSON.parse(s).symbols).map(x => x.className || '').filter(Boolean) } catch {}
      cache[skin] = names
    }
    if (check(cat, cache[skin])) keep[gid] = skin; else rejets[gid] = skin
    if (++i % 100 === 0) process.stdout.write(i + ' ')
  }
  // DofusBook intervertit parfois les peaux d'une même panoplie (cape <-> chapeau du Capitaine Pirate…) :
  // une peau écartée qui convient à un autre objet écarté de la même panoplie lui est rendue
  // panoplie, sinon fin du nom (« … des os croisés », « … de l'Agence Touriste »)
  const setOf = it => (it && Array.isArray(it.itemSetIds) && it.itemSetIds[0]) || (it && /\s/.test(it.nameId) ? 'n:' + it.nameId.replace(/^\S+\s+/, '').toLowerCase() : 0)
  const pool = {}
  for (const [gid, skin] of Object.entries(rejets)) { const k = setOf(items[gid]); if (k) (pool[k] = pool[k] || []).push(skin) }
  let swapped = 0
  for (const gid of Object.keys(rejets)) {
    const it = items[gid], t = it && types[it.typeId], cat = t && CAT[t.superTypeId], k = setOf(it)
    if (!cat || !k) continue
    const skin = (pool[k] || []).find(n => cache[n] && check(cat, cache[n]))
    if (skin === undefined) continue
    keep[gid] = skin; delete rejets[gid]; swapped++
  }
  console.log('\n' + swapped + ' peaux réattribuées dans leur panoplie')
  data.items = keep; data.rejets = rejets
  data.verifie = new Date().toISOString().slice(0, 10)
  fs.writeFileSync(FILE, JSON.stringify(data))
  console.log(`\n${Object.keys(keep).length} peaux gardées, ${Object.keys(rejets).length} écartées`)
}
if (require.main === module) main()
