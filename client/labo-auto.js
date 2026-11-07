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
