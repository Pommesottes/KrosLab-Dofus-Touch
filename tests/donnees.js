// Accès aux données du jeu pour les tests hors jeu : donnees/raw/fr puis cache/data/map (comme server.js)
const fs = require('fs'), path = require('path')
const DIRS = [path.join(__dirname, '..', 'donnees', 'raw', 'fr'), path.join(__dirname, '..', 'cache', 'data', 'map')]
const cache = {}
const file = n => DIRS.map(d => path.join(d, n + '.json')).find(f => fs.existsSync(f))
exports.getClass = async n => cache[n] || (cache[n] = file(n) ? JSON.parse(fs.readFileSync(file(n), 'utf8')) : {})
