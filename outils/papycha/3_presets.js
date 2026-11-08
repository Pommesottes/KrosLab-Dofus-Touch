// 3. Usage : node outils/papycha/3_presets.js . outils/papycha/papycha_salles2.json  -> donnees/presets_donjons.json
// construit donnees/presets_donjons.json : salles de boss de Papycha + carte du donjon (Dungeons.json)
const fs = require('fs'), path = require('path')
const ROOT = process.argv[2], SRC = process.argv[3]
const R = n => { const o = JSON.parse(fs.readFileSync(path.join(ROOT, 'donnees/raw/fr', n + '.json'), 'utf8')); return Array.isArray(o) ? o : Object.values(o) }
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const dj = R('Dungeons'), pos = new Map(R('MapPositions').map(p => [p.id, p])), mons = new Map(R('Monsters').map(m => [m.id, m]))
const subOf = id => (pos.get(id) || {}).subAreaId
const byName = n => { const c = [...mons.values()].filter(m => norm(m.nameId) === norm(n) && (m.grades || []).length); return (c.find(m => m.isBoss) || c[0] || {}).id }
// Salle du boss : MapPositions nomme les salles (« Première salle », « Salle de Klime », « Sortie »…). L'ordre de Dungeons.mapIds
// n'est pas celui des salles. On prend la salle qui porte le nom d'un boss du scénario, sinon une salle finale nommée,
// sinon la salle au plus grand numéro ; jamais la Sortie, l'Entrée ni une salle annexe.
const ORD = { premiere: 1, deuxieme: 2, troisieme: 3, quatrieme: 4, cinquieme: 5 }
function roomScore(name, monsterNames) {
  // seulement le nom de la salle, après le tiret : « Salons privés de Klime - Salle de Klime » → « Salle de Klime »
  const n = norm(String(name || '').split(' - ').slice(1).join(' - ') || name)
  if (!n) return 0
  let sc = 0
  if (/sortie|entree|annexe|antichambre|attitude|chemin/.test(n)) sc -= 200
  if (monsterNames.some(m => m && n.includes(m))) sc += 100
  if (/^salle (du|de|des) /.test(n)) sc += 60 // salle nommée d'après son occupant (« Salle du Dofus Cawotte »)
  if (/salle finale|salle du trone|grande aiguille|\bboss\b|gelees royales|roc ostique|chambre du/.test(n)) sc += 90
  for (const [w, k] of Object.entries(ORD)) if (n.includes(w)) sc += k * 10 - (/\bbis\b/.test(n) ? 5 : 0)
  return sc
}
const bossRoom = (d, ids) => {
  const names = (ids || []).map(id => mons.get(id)).filter(Boolean).map(m => norm(m.nameId))
  const maps = d.mapIds.filter(id => pos.has(id))
  if (!maps.length) return d.mapIds[d.mapIds.length - 1]
  return maps.map((id, i) => [id, roomScore(pos.get(id).nameId, names), -i]).sort((a, b) => b[1] - a[1] || b[2] - a[2])[0][0]
}
// compagnons d'un boss absent de Papycha : monstres du donjon, d'abord ceux qui partagent un mot avec le boss, puis les plus
// proches de son niveau (3 au plus, hors boss et hors niveaux trop éloignés)
function companions(d, bossId) {
  const boss = mons.get(bossId), lv = m => (m.grades || []).length ? m.grades[m.grades.length - 1].level : 0
  const sa = new Set(d.mapIds.map(subOf)), words = norm(boss.nameId).split(' ').filter(w => w.length > 3 && w !== 'royal')
  const cand = [...mons.values()].filter(m => !m.isBoss && (m.grades || []).length && (m.subareas || []).some(x => sa.has(x)) && Math.abs(lv(m) - lv(boss)) <= Math.max(10, lv(boss) * 0.4))
  const sc = m => (words.some(w => norm(m.nameId).split(' ').includes(w)) ? 1000 : 0) - Math.abs(lv(m) - lv(boss))
  return cand.sort((a, b) => sc(b) - sc(a)).slice(0, 3).map(m => m.id)
}
const pages = JSON.parse(fs.readFileSync(SRC, 'utf8'))
const out = [], used = new Set(), report = []
const djBoss = d => { const sa = new Set(d.mapIds.map(subOf)); return [...mons.values()].filter(m => m.isBoss && (m.subareas || []).some(s => sa.has(s))).map(m => m.id) }
const bossMap = new Map(dj.map(d => [d.id, djBoss(d)]))
for (const p of pages) {
  const slug = norm(p.url.replace(/^https:\/\/papycha\.fr\//, '').replace(/\/$/, '').replace(/-2$/, ''))
  const rooms = p.rooms.filter(r => r.monsters.some(m => (mons.get(m.id) || {}).isBoss))
  const finals = rooms.length ? rooms : [p.rooms[p.rooms.length - 1]]
  for (const r of finals) {
    const ids = r.monsters.map(m => m.id && mons.has(m.id) ? m.id : byName(m.name)).filter(id => id && mons.has(id)); if (ids.length < r.monsters.length) report.push('inconnu : ' + p.url + ' ' + r.monsters.filter(m => !(m.id && mons.has(m.id)) && !byName(m.name)).map(m => m.name).join(', '))
    const vb = /harebourg et (.+)/i.exec(r.title); if (vb && byName(vb[1]) && !ids.includes(byName(vb[1]))) ids.splice(1, 0, byName(vb[1]))
    const boss = ids.find(id => mons.get(id).isBoss) ?? ids[0]
    // donjon : celui dont les cartes contiennent ce boss, sinon le nom le plus proche de l'adresse
    let d = dj.find(d => bossMap.get(d.id).includes(boss))
    if (!d) { const words = slug.split(' ').filter(w => w.length > 3); d = dj.map(d => [d, words.filter(w => norm(d.nameId).includes(w)).length]).sort((a, b) => b[1] - a[1]).filter(x => x[1] > 0).map(x => x[0])[0] }
    if (!d) { report.push('sans donjon : ' + p.url + ' ' + r.title); continue }
    used.add(d.id)
    const variant = /harebourg et/i.test(r.title) ? r.title.replace(/^Harebourg et /i, 'avec ') : ''
    out.push({ id: `${d.id}${variant ? '-' + norm(variant).replace(/ /g, '-') : ''}`, dungeon: d.id, name: d.nameId + (variant ? ` (${variant})` : ''),
      level: d.optimalPlayerLevel, mapId: bossRoom(d, ids), boss, monsters: ids, source: p.url })
  }
}
const owners = id => dj.filter(d => bossMap.get(d.id).includes(id)).length
const pickBoss = d => { const w = norm(d.nameId).split(' ').filter(x => x.length > 3); const score = m => w.filter(x => norm(m.nameId).split(' ').includes(x)).length * 10 - owners(m.id); return bossMap.get(d.id).map(id => mons.get(id)).sort((a, b) => score(b) - score(a))[0].id }
const withBoss = id => out.find(x => x.source !== 'données' && x.monsters.includes(id))
// donjons absents de Papycha : le boss seul, d'après les données
for (const d of dj) if (!used.has(d.id) && bossMap.get(d.id).length && d.mapIds.length) {
  const b = pickBoss(d), w = withBoss(b)
  const ids = w ? w.monsters : [b, ...companions(d, b)]
  out.push({ id: String(d.id), dungeon: d.id, name: d.nameId, level: d.optimalPlayerLevel, mapId: bossRoom(d, ids), boss: b, monsters: ids, source: w ? w.source : 'données' })
}
const coeur = out.find(x => x.monsters.includes(4062) && x.source !== 'données')
if (coeur) { for (const x of out.filter(x => x.name.startsWith('Cœur élémentaire') && x !== coeur)) out.splice(out.indexOf(x), 1)
  coeur.name += ' (âme aérienne)'
  for (const [soul, el, adj] of [[4090, 'aquatique', 'aquatique'], [4106, 'incandescente', 'incandescent'], [4116, 'terrestre', 'terrestre']]) {
    const SWAP = { 4090: { 4056: 4088, 4060: 4086 }, 4106: { 4056: 4104, 4060: 4102 }, 4116: { 4056: 4118, 4060: 4120 } }; const ids = coeur.monsters.map(id => id === 4062 ? soul : SWAP[soul][id] || id)
    out.push({ ...coeur, id: coeur.id + '-' + el, name: coeur.name.replace('aérienne', el), boss: soul, monsters: ids }) }
  // chaque âme dans son propre Cœur : le nom des salles donne l'élément (« Cœur élémentaire aquatique de Pandala - … »)
  const ELEM = { 4062: 'aerien', 4090: 'aquatique', 4106: 'incandescent', 4116: 'terrestre' }
  for (const x of out.filter(x => ELEM[x.boss] && x.name.startsWith('Cœur élémentaire'))) {
    const d = dj.find(d => d.mapIds.some(id => norm((pos.get(id) || {}).nameId).includes('elementaire ' + ELEM[x.boss])))
    if (d) { x.dungeon = d.id; x.mapId = bossRoom(d, x.monsters) }
  } }
out.sort((a, b) => a.level - b.level || a.name.localeCompare(b.name))
// même carte de boss pour plusieurs fiches : on garde les doublons d'identifiant uniques
const seen = new Set(); const final = out.filter(x => pos.has(x.mapId) && !seen.has(x.id) && seen.add(x.id))
fs.writeFileSync(path.join(ROOT, 'donnees/presets_donjons.json'), JSON.stringify({ source: 'papycha.fr, lu le 7 novembre 2026 ; sinon boss et compagnons estimés d\'après les monstres du donjon', presets: final }, null, 1))
console.log('préconfigs', final.length, 'dont Papycha', final.filter(x => x.source !== 'données').length)
console.log(report.join('\n'))
for (const x of final) console.log(x.level, x.name, x.mapId, (pos.get(x.mapId) || {}).nameId, x.monsters.map(id => mons.get(id).nameId).join(', '), x.source === 'données' ? '[données]' : '')
console.log('sans boss trouvé :', dj.filter(d => !used.has(d.id) && !bossMap.get(d.id).length).map(d => d.nameId).join(' | '))
