// Affiche les codes d'accès du labo (save/acces.json, créé au premier démarrage du serveur)
try {
  const a = require('../save/acces.json')
  console.log(`Code des amis : ${a.code}\nTon code administrateur : ${a.adminCode || '(pas encore créé : redémarre le labo)'}`)
} catch { console.log('Codes pas encore créés : le labo doit avoir démarré une fois.') }
