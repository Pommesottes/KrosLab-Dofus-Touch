// 5. Bonus maximum des familiers et montiliers, d'après le guide de Papycha (les données de Touch n'en ont pas :
// les caractéristiques d'un familier viennent de la nourriture, calculées par le serveur d'Ankama).
// -> donnees/familiers.json : { source, lu, items: { gid: [{ key, value }] }, variantes: { gid: [[{ key, value }], …] }, inconnus }
// Un bonus « A / B » est un choix (selon la nourriture) : items garde la première variante, variantes les liste toutes.
const fs = require('fs'), path = require('path')
const ROOT = path.join(__dirname, '..', '..')
const URL = 'https://papycha.fr/familiers-et-montilliers/'
const load = f => { const x = JSON.parse(fs.readFileSync(path.join(ROOT, 'donnees', 'raw', 'fr', f + '.json'), 'utf8')); return Array.isArray(x) ? x : Object.values(x) }
const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’'`]/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim()
const clean = s => s.replace(/<br\s*\/?>/g, ' / ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&#8217;|&rsquo;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()

// mots de Papycha -> caractéristique du labo (clés de game.js / CHARAC). L'ordre compte : le plus précis d'abord.
const WORDS = [
  [/^pct (de )?res(istance)?s? (a la )?terre/, 'earthElementResistPercent'], [/^pct (de )?res(istance)?s? (au )?feu/, 'fireElementResistPercent'],
  [/^pct (de )?res(istance)?s? (a l')?eau/, 'waterElementResistPercent'], [/^pct (de )?res(istance)?s? (a l')?air/, 'airElementResistPercent'],
  [/^pct (de )?res(istance)?s? (au )?neutre/, 'neutralElementResistPercent'],
  [/^res(istance)?s? (a la )?terre/, 'earthElementReduction'], [/^res(istance)?s? (au )?feu/, 'fireElementReduction'],
  [/^res(istance)?s? (a l')?eau/, 'waterElementReduction'], [/^res(istance)?s? (a l')?air/, 'airElementReduction'],
  [/^res(istance)?s? (au )?neutre/, 'neutralElementReduction'],
  [/^res(istance)?s? (aux )?critiques?/, 'criticalDamageReduction'], [/^res(istance)?s? (aux )?pouss/, 'pushDamageReduction'],
  [/^(dommages?|do) terre/, 'earthDamageBonus'], [/^(dommages?|do) feu/, 'fireDamageBonus'], [/^(dommages?|do) eau/, 'waterDamageBonus'],
  [/^(dommages?|do) air/, 'airDamageBonus'], [/^(dommages?|do) neutre/, 'neutralDamageBonus'],
  [/^(dommages?|do) critiques?/, 'criticalDamageBonus'], [/^(dommages?|do) (de )?pouss/, 'pushDamageBonus'],
  [/^(dommages?|do)( fixes?)?$/, 'allDamagesBonus'],
  [/^force/, 'strength'], [/^agi/, 'agility'], [/^intel/, 'intelligence'], [/^chance/, 'chance'], [/^vita/, 'vitality'], [/^sag/, 'wisdom'],
  [/^puissance/, 'damagesBonusPercent'], [/^ini/, 'initiative'], [/^prosp/, 'prospecting'], [/^soins?/, 'healBonus'],
  [/^pa$/, 'actionPoints'], [/^pm$/, 'movementPoints'], [/^po$|^portee/, 'range'], [/^invoc/, 'summonableCreaturesBoost'],
  [/^(coups? )?critiques?$|^cc$/, 'criticalHit'], [/^tacle/, 'tackleBlock'], [/^fuite/, 'tackleEvade'],
  [/^esquive pa/, 'dodgePALostProbability'], [/^esquive pm/, 'dodgePMLostProbability'],
  [/^retrait pa/, 'PAAttack'], [/^retrait pm/, 'PMAttack'],
]
// « 110 agilité », « 27% résistance air », « 1 PM 30 puissance », « 160 Intelligence -100 Vitalité »
function parseVariant(text) {
  const out = [], bad = []
  const t = norm(text.replace(/(\d)\s*%\s*/g, '$1 pct ').replace(/(^|\s)-\s*(\d)/g, '$1MOINS$2')).replace(/moins(\d)/g, '-$1')
  for (const m of t.matchAll(/(-?\d+) ([a-z' ]+?)(?= -?\d|$)/g)) {
    const v = Number(m[1]), w = m[2].trim()
    const hit = WORDS.find(([re]) => re.test(w))
    if (hit) out.push({ key: hit[1], value: v }); else bad.push(m[0])
  }
  return { out, bad }
}

;(async () => {
  const html = await (await fetch(URL, { headers: { 'User-Agent': 'labo-local/1.0' } })).text()
  const types = new Map(load('ItemTypes').map(t => [t.id, t]))
  const pets = load('Items').filter(i => { const t = types.get(i.typeId); return t && t.superTypeId === 12 })
  const byName = new Map(); for (const i of pets) { const k = norm(i.nameId); if (!byName.has(k)) byName.set(k, []); byName.get(k).push(i.id) }
  const items = {}, variantes = {}, inconnus = []
  for (const table of html.match(/<table[\s\S]*?<\/table>/g) || []) {
    const rows = [...table.matchAll(/<tr[\s\S]*?<\/tr>/g)].map(r => [...r[0].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(c => clean(c[1])))
    const head = rows[0].map(norm), iName = head.indexOf('nom'), iBonus = head.indexOf('bonus')
    if (iName < 0 || iBonus < 0) continue
    for (const r of rows.slice(1)) {
      const name = r[iName], bonus = r[iBonus]
      if (!name || !bonus) continue
      const ids = byName.get(norm(name)) || byName.get(norm(name).replace(/ d'| de | du /g, m => m === " d'" ? ' d ' : m)) || []
      const vars = bonus.split(/\s\/\s|\s+ou\s+/i).map(parseVariant)
      const ok = vars.filter(v => v.out.length)
      if (!ids.length || !ok.length) { inconnus.push({ name, bonus, raison: ids.length ? 'bonus illisible' : 'nom introuvable' }); continue }
      for (const id of ids) { items[id] = ok[0].out; if (ok.length > 1) variantes[id] = ok.map(v => v.out) }
      for (const v of vars) if (v.bad.length) inconnus.push({ name, bonus, raison: 'mots ignorés : ' + v.bad.join(', ') })
    }
  }
  const file = path.join(ROOT, 'donnees', 'familiers.json')
  fs.writeFileSync(file, JSON.stringify({ source: URL, lu: new Date().toISOString().slice(0, 10), items, variantes, inconnus }, null, 1))
  console.log('familiers', Object.keys(items).length, 'avec variantes', Object.keys(variantes).length, 'inconnus', inconnus.length)
  for (const x of inconnus) console.log(' ', x.raison, '|', x.name, '|', x.bonus)
})().catch(e => console.log('ERR', e.message))
