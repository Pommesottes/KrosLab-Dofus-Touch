// Corrections des préconfigurations d'après les tests en jeu de l'utilisateur (document de tests, 9 novembre 2026).
// À relancer après 3_presets.js : node outils/papycha/4_corrections.js
// Chaque entrée remplace la liste des monstres (le boss en premier) ; `split` remplace un donjon par plusieurs variantes.
const fs = require('fs'), path = require('path')
const file = path.join(__dirname, '..', '..', 'donnees', 'presets_donjons.json')
const data = JSON.parse(fs.readFileSync(file, 'utf8'))
const SOURCE = 'vérifié en jeu'

// nom du donjon → monstres (identifiants classiques)
const FIX = {
  'Donjon des Scarafeuilles': ['boss', 795, 198, 241],
  'Donjon des Squelettes': ['boss', 3239, 3239, 3240],
  'Donjon des Tofus': ['boss', 808, 806, 804],
  'Donjon de Nowel': ['boss', 840, 901, 896],
  'Donjon des Larves': ['boss', 414, 413, 412],
  'Nid du Kwakwa': ['boss', 84, 235, 81],
  'Cale de l\'Arche d\'Otomaï': ['boss', 1049, 1048, 1048],
  'Caverne du Koulosse': ['boss', 671, 671, 671],
  'Antre du Blop Multicolore Royal': ['boss', 1184, 1185, 1186, 1187],
  'Donjon des Rats du Château d\'Amakna': ['boss', 940, 939, 3345],
  'Antre du Kralamoure Géant': ['boss'],
  'Atelier du Tanukouï San': ['boss', 3982, 3988, 4000],
  'Donjon du Bworker': ['boss', 488, 486, 479],
  'Cavernes du Kolosso': ['boss', 2992, 2886, 2884],
  'Bambusaie de Damadrya': ['boss', 4032, 3974, 4030],
}
// un seul monstre gardé : celui qui porte le nom de la tanière
const ONLY_NAMED = ['Tanière du Piou Sombre', 'Tanière du Piou Céleste', 'Tanière du Ploup Azuré', 'Tanière du Ploup Sanguin',
  'Tanière du Tofu Sombre', 'Tanière du Tofu Céleste', 'Tanière du Bouftou Sombre', 'Tanière du Bouftou Céleste',
  'Tanière du Sanglier Sombre', 'Tanière du Sanglier Céleste', 'Tanière du Troollogram', 'Tanière du Troollolens',
  'Tanière du Troolligophrène', 'Tanière du Troollibrius']
// remplacement d'un monstre par un autre (ou retrait si null), ajout
const SWAP = {
  'Donjon des Forgerons': [['Bandit du clan des Roublards', 153]],
  'Château du Wa Wabbit': [['Wabbit', 97]],
  'Crique du Roc Ostique': [['Os Thyl', null]],
  'Donjon des Abraknydes': [['Abraknyde Vénérable', 917]],
  'Canopée du Kimbo': [['Poolay', 1047]],
  'Antichambre des Gloursons': [['Boulglours', 2989]],
}
// carte corrigée. Givrefoux : « Salle du trône » était fausse ; « Quatrième salle bis » (grande arène de glace) choisie à l'œil, à confirmer
const MAPS = { 'Tanière Givrefoux': 59516162 }
const ADD = { 'Repaire de Skeunk': [676] }
// Donjon des Blops : le royal se choisit auprès d'un PNJ, une préconfiguration par variante
const BLOPS = [['coco', 'Coco', 1184, 273], ['griotte', 'Griotte', 1185, 275], ['indigo', 'Indigo', 1186, 274], ['reinette', 'Reinette', 1187, 276]]

const M = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'donnees', 'raw', 'fr', 'Monsters.json'), 'utf8'))
const mon = id => (Array.isArray(M) ? M.find(m => m.id === id) : M[id]) || {}
const norm = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
let n = 0
const out = []
for (const p of data.presets) {
  if (p.name === 'Donjon des Blops' || /^Donjon des Blops \(/.test(p.name)) {
    if (p.name !== 'Donjon des Blops') continue // variantes déjà créées : refaites ci-dessous
    for (const [key, label, royal, blop] of BLOPS) out.push({ ...p, id: `${p.dungeon}-${key}`, name: `Donjon des Blops (Blop ${label} Royal)`, boss: royal, monsters: [royal, 1182, 1183, blop], source: SOURCE })
    n++; continue
  }
  if (ONLY_NAMED.includes(p.name)) {
    const want = norm(p.name.replace(/^Tanière du /, ''))
    const keep = p.monsters.filter(id => norm(mon(id).nameId) === want)
    if (keep.length) { p.monsters = [keep[0]]; p.boss = keep[0]; p.source = SOURCE; n++ } else console.log('introuvable :', p.name)
  } else if (FIX[p.name]) {
    p.monsters = FIX[p.name].map(x => x === 'boss' ? p.boss : x); p.source = SOURCE; n++
  }
  for (const [name, by] of SWAP[p.name] || []) {
    const i = p.monsters.findIndex(id => mon(id).nameId === name)
    if (i < 0) { if (by && !p.monsters.includes(by)) console.log('pas trouvé :', p.name, name); continue }
    if (by == null) p.monsters.splice(i, 1); else p.monsters[i] = by
    p.source = SOURCE; n++
  }
  if (MAPS[p.name] && p.mapId !== MAPS[p.name]) { p.mapId = MAPS[p.name]; n++ }
  for (const id of ADD[p.name] || []) if (!p.monsters.includes(id)) { p.monsters.push(id); p.source = SOURCE; n++ }
  out.push(p)
}
// les variantes Blops d'un passage précédent sont retirées plus haut ; il faut le donjon d'origine pour les refaire
if (!out.some(p => /^Donjon des Blops \(/.test(p.name))) {
  const old = data.presets.filter(p => /^Donjon des Blops \(/.test(p.name)); out.push(...old)
}
// salles sans donjon dans les données (29 novembre 2026) : monstres de Papycha, carte trouvée par le nom des salles (MapPositions)
// ou la sous-zone des monstres. Paliers de l'Ascension : pas de cases de placement, le placement automatique s'en charge.
const P = 'https://papycha.fr/'
const EXTRA = [
  { id: 'ascension-mucane', name: "Palier de Mucane (île de l'Ascension)", level: 150, mapId: 126091272, boss: 3652, monsters: [3652, 3618, 3614, 3616], kind: 'ascension', source: P + 'boss-mucane/' },
  { id: 'ascension-ulkhan', name: "Palier d'Ul'Khan (île de l'Ascension)", level: 200, mapId: 126092296, boss: 3647, monsters: [3647, 3655, 3653, 3654], kind: 'ascension', source: P + 'boss-ulkhan/' },
  // Temple de Bakara (mise à jour 1.75, Papycha lu le 4 décembre 2026) : troisième salle, Zabelle et trois rejetons d'Asalar
  { id: '146', dungeon: 146, name: 'Temple de Bakara', level: 70, mapId: 164102144, boss: 5377, monsters: [5377, 5367, 5369, 5371], source: P + 'donjons/temple-de-bakara/' },
  { id: 'chouque', name: 'Le Chouque (bateau pirate)', level: 94, mapId: 47188992, boss: 230, monsters: [230, 231, 228, 231], source: P + 'le-chouque/' },
  { id: 'taniere-arakne-sombre', name: "Tanière de l'Arakne Sombre", level: 70, mapId: 117183488, boss: 3533, monsters: [3533], kind: 'taniere', source: P + 'taniere-arakne-2/' },
  { id: 'taniere-arakne-celeste', name: "Tanière de l'Arakne Céleste", level: 70, mapId: 117183746, boss: 3534, monsters: [3534], kind: 'taniere', source: 'données' },
  // Cratère Minus : une version par niveau (Somnambule 200, Épuisé 400, Fatigué 600, normale 800)
  ...[['somnambule', 'Somnambules', 3298, 3295, 200], ['epuise', 'Épuisés', 3297, 3294, 400], ['fatigue', 'Fatigués', 3296, 3293, 600], ['normal', '', 3143, 3142, 800]].map(([k, label, gras, groz, lv]) =>
    ({ id: 'cratere-minus-' + k, name: 'Cratère Minus (Grozilla et Grasmera' + (label ? ' ' + label : '') + ')', level: lv, mapId: 74977793, boss: groz, monsters: [groz, gras], source: P + 'cratere-minus/' })),
]
for (const x of EXTRA) { const i = out.findIndex(p => p.id === x.id); if (i >= 0) out.splice(i, 1); out.push(x); n++ }
out.sort((a, b) => a.level - b.level || a.name.localeCompare(b.name, 'fr'))
data.presets = out
// homonymes : Papycha renvoie parfois au monstre de quête du même nom (mêmes sorts, moins de PV) au lieu du monstre du
// donjon. Granduk 4627 (quête, 4 100 à 4 500 PV) → Granduk 3410 (salle du Comte, 6 000 à 6 600 PV) ; retour de l'utilisateur, 7 décembre 2026
// (scan du 7 décembre 2026 : aussi Empaillé 4623 → 3382, 5 400 → 6 600 PV ; Boufmouth légendaire et Vigie pirate, mêmes PV)
const SAME_NAME = { 4627: 3410, 4623: 3382, 4565: 2852, 4587: 2876 }
for (const p of Object.values(data).flat()) if (p && Array.isArray(p.monsters)) p.monsters = p.monsters.map(id => SAME_NAME[id] || id)
// ordre des monstres = ordre de jeu à initiative égale (Nocturlabe, Granduk et Cycloïde ont tous 3 200 d'initiative) :
// relevé en jeu par l'utilisateur le 14 décembre 2026, Nocturlabe puis Granduk puis Cycloïde
const ORDER = { 71: [3416, 3415, 3410, 3412] }
for (const p of data.presets) if (ORDER[p.id]) p.monsters = ORDER[p.id]
fs.writeFileSync(file, JSON.stringify(data, null, 1))
console.log(`${n} corrections, ${out.length} préconfigurations`)
