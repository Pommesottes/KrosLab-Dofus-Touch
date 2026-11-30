// Pilote automatique du client quand il tourne dans la page du labo (/?labo=1) :
// connexion, choix du serveur et du personnage sans clic, puis signale au labo que le jeu est prêt.
(function () {
  var params = new URLSearchParams(location.search)
  var want = Number(params.get('perso')) || 0
  var hooked = false, lastTap = 0, inGame = false
  function tap(el) {
    var r = el.getBoundingClientRect()
    var o = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, view: window }
    el.dispatchEvent(new MouseEvent('mousedown', o))
    el.dispatchEvent(new MouseEvent('mouseup', o))
  }
  function spellBar() {
    setTimeout(function () {
      try { window.gui.shortcutBarManager.shortcutBars.playerBar.openPanel('spell') } catch (e) {}
    }, 300)
  }
  function tell(state) { try { parent.postMessage({ labo: state }, location.origin) } catch (e) {} }
  setInterval(function () {
    var d = window.dofus
    if (d && d.connectionManager && !hooked) {
      hooked = true
      var cm = d.connectionManager
      cm.on('ServersListMessage', function (m) {
        var s = (m.servers || []).filter(function (x) { return x.isSelectable })[0]
        if (s) setTimeout(function () { d.sendMessage('ServerSelectionMessage', { serverId: s.id }) }, 200)
      })
      cm.on('CharactersListMessage', function (m) {
        var list = m.characters || []
        var c = list.filter(function (x) { return x.id === want })[0] || list[0]
        if (c) setTimeout(function () { d.sendMessage('CharacterSelectionMessage', { id: c.id }) }, 200)
        else tell('no-character')
      })
      cm.on('CharacterSelectedSuccessMessage', function () { inGame = true; tell('ready') })
      cm.on('GameFightStartingMessage', function () { tell('fight'); spellBar() })
      // en combat, la barre affiche les sorts du personnage joué (pas l'onglet objets, vide dans le labo)
      ;['GameFightTurnStartMessage', 'GameFightTurnResumeMessage', 'SlaveSwitchContextMessage', 'GameFightJoinMessage'].forEach(function (t) { cm.on(t, spellBar) })
    }
    // écran « Continuer en tant que … »
    var b = document.querySelector('.continueButton.bigWhiteButton')
    if (b && b.offsetParent && !b.classList.contains('disabled') && Date.now() - lastTap > 4000) { lastTap = Date.now(); tap(b) }
    // après un rechargement du client (il se recharge seul quand la fenêtre change de taille) : écran de connexion,
    // « JOUER / COMPTE ANKAMA » (faux compte local) puis « VALIDER » pour enregistrer le compte
    if (!inGame && !(b && b.offsetParent) && Date.now() - lastTap > 4000) {
      var yes = document.querySelector('.yesButton')
      var play = document.querySelector('.smallWhiteButton')
      if (yes && yes.offsetParent) { lastTap = Date.now(); tap(yes) }
      else if (play && play.offsetParent && !play.classList.contains('disabled') && /JOUER/i.test(play.textContent)) { lastTap = Date.now(); tap(play) }
    }
  }, 400)
  tell('loading')
})()

// ------------------------------------------------------------------ raccourcis clavier (combat)
// Touches physiques (event.code) : indépendantes de la disposition AZERTY/QWERTY. Réglables depuis le labo
// (onglet Raccourcis du panneau Combat), gardées dans localStorage « labo:raccourcis » (même origine que le labo).
;(function () {
  var PAGE = 33 // emplacements par page de la barre de sorts (30 dans le client d'origine)
  var ROWS = [
    ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0'],
    ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP'],
    ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon'],
    ['KeyZ', 'KeyX', 'KeyC'] // emplacements 31 à 33 (page de 33, correctif du client) : W X C en AZERTY
  ]
  function defaults() {
    var m = {}
    ROWS.forEach(function (row, r) { row.forEach(function (code, c) { m[code] = 'slot:' + (r * 10 + c) }) })
    m.Backquote = 'weapon'; m.Space = 'endTurn'; m.Escape = 'cancel'; m.F2 = 'quickSave'; m.F4 = 'quickLoad'
    return m
  }
  function bindings() {
    var b = null
    try { b = JSON.parse(localStorage.getItem('labo:raccourcis')) } catch (e) {}
    if (!b || typeof b !== 'object') return defaults()
    // actions ajoutées depuis l'enregistrement des touches (sauvegarde rapide…) : touche par défaut si elle est libre
    var d = defaults(), used = {}
    for (var k in b) used[b[k]] = true
    for (var code in d) if (!used[d[code]] && !(code in b)) b[code] = d[code]
    return b
  }
  window.laboKeyBindings = bindings
  window.laboDefaultKeys = defaults
  function spellPanel() {
    try { return window.gui.shortcutBarManager.shortcutBars.playerBar._panels.spell } catch (e) { return null }
  }
  function visible(el) { return el && el.offsetParent }
  function tap(el) {
    var r = el.getBoundingClientRect(), o = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, view: window }
    el.dispatchEvent(new MouseEvent('mousedown', o)); el.dispatchEvent(new MouseEvent('mouseup', o))
  }
  function act(a) {
    // sauvegarde et chargement rapides d'un état : faits par la page du labo (aussi après la fin du combat)
    if (a === 'quickSave' || a === 'quickLoad') { try { parent.postMessage({ labo: a }, location.origin) } catch (e) {} return true }
    var gui = window.gui
    if (!gui || !gui.playerData || !gui.playerData.isFighting) return false
    if (a.indexOf('slot:') === 0) {
      var sp = spellPanel(); if (!sp) return false
      var slot = sp.slotList[(sp.index || 0) * PAGE + Number(a.slice(5))]
      if (!slot || slot.isEmpty()) return false
      slot.tap(); return true
    }
    if (a === 'weapon') {
      gui.emit('spellSlotSelected', gui.playerData.characters.controlledCharacterId, 0); return true
    }
    if (a === 'cancel') { gui.emit('spellSlotDeselected'); return true }
    if (a === 'endTurn') {
      var btns = document.querySelectorAll('.fightControlButtons .fightBtn')
      for (var i = 0; i < btns.length; i++) if (visible(btns[i])) { tap(btns[i]); return true }
    }
    return false
  }
  function typing(e) {
    var t = e.target, n = t && t.tagName
    return n === 'INPUT' || n === 'TEXTAREA' || n === 'SELECT' || (t && t.isContentEditable)
  }
  function onKey(code, e) {
    var a = bindings()[code]
    if (!a) return false
    var done = act(a)
    if (done && e) { e.preventDefault(); e.stopPropagation() }
    return done
  }
  document.addEventListener('keydown', function (e) {
    if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || typing(e)) return
    onKey(e.code, e)
  }, true)
  // touches reçues par la page du labo (le focus n'est pas toujours dans le jeu)
  window.addEventListener('message', function (e) {
    if (e.origin === location.origin && e.data && e.data.laboKey) onKey(e.data.laboKey)
  })
  // étiquette de la touche sur chaque emplacement de la page affichée
  var layout = null
  try { navigator.keyboard.getLayoutMap().then(function (m) { layout = m }) } catch (e) {}
  function label(code) {
    if (/^Digit/.test(code)) return code.slice(5) // chiffres même en AZERTY (sinon « & », « é »…)
    var k = layout && layout.get(code)
    if (k) return k.toUpperCase()
    return code.replace(/^Digit/, '').replace(/^Key/, '').replace('Semicolon', ';').replace('Backquote', '²')
  }
  setInterval(function () {
    var sp = spellPanel(); if (!sp) return
    var byAction = {}, b = bindings()
    for (var code in b) byAction[b[code]] = code
    sp.slotList.forEach(function (s, i) {
      var el = s.rootElement, tag = el.querySelector('.laboKey')
      var code = byAction['slot:' + (i % PAGE)]
      var txt = code && !s.isEmpty() ? label(code) : ''
      if (!txt) { if (tag) tag.remove(); return }
      if (!tag) { tag = document.createElement('span'); tag.className = 'laboKey'; el.appendChild(tag) }
      if (tag.textContent !== txt) tag.textContent = txt
    })
  }, 700)
})()
