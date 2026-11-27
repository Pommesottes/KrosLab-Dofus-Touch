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
out.sort((a, b) => a.level - b.level || a.name.localeCompare(b.name, 'fr'))
data.presets = out
fs.writeFileSync(file, JSON.stringify(data, null, 1))
console.log(`${n} corrections, ${out.length} préconfigurations`)
