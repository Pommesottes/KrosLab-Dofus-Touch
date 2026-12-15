var events = {
  mousedown: "touchstart",
  mouseup: "touchend",
  mousemove: "touchmove"
};

var mouseDown = false;

var handleEvents = function(e) {
  try {
    if (e.type === "mousedown") mouseDown = true;
    else if (e.type === "mouseup") mouseDown = false;
    if (!mouseDown && e.type === "mousemove") return;

    var touchObj = new Touch({
      identifier: 0,
      target: e.target,
      clientX: e.clientX,
      clientY: e.clientY,
      pageX: e.pageX,
      pageY: e.pageY,
      screenX: e.screenX,
      screenY: e.screenY,
      radiusX: 11.5,
      radiusY: 11.5,
      rotationAngle: 0,
      force: e.type === "mouseup" ? 0 : 1
    });

    var touchEvent = new TouchEvent(events[e.type], {
      cancelable: true,
      bubbles: true,
      touches: e.type === "mouseup" ? [] : [touchObj],
      targetTouches: e.type === "mouseup" ? [] : [touchObj],
      changedTouches: [touchObj],
      shiftKey: false,
      composed: true,
      isTrusted: true,
      sourceCapabilities: new InputDeviceCapabilities({ firesTouchEvents: true }),
      view: window
    });

    e.target.dispatchEvent(touchEvent);
  } catch (err) {
    top.console.log(err);
  }
  e.stopPropagation();
  return false;
};

for (var id in events) {
  document.body.addEventListener(id, handleEvents, true);
}

// Labo : options sans objet hors du jeu en ligne (quêtes, boussole, Almanax, tutoriel, notifications, CGU…), masquées
// dès que la fenêtre d'options affiche un onglet. On masque la ligne entière (enfant direct de .allOptions).
(function () {
  var HIDE = [
    "Afficher tous les monstres d'un groupe", "Limite d'affichage des titres et ornements",
    'Boussole', 'Suivre automatiquement les nouvelles quêtes', 'Arrêter de suivre les quêtes actuelles',
    'Afficher automatiquement la direction des Phoenix',
    'Afficher les montures et montiliers', 'Afficher les notifications de combat', 'Ne pas afficher les notifications de combats',
    'Filtrer les mots insultants', 'Tutoriel', 'Afficher les astuces du tutoriel', 'Réinitialiser les astuces',
    "Activer les popup de prévention lors d'un échange", 'Almanax', 'Activer la notification quotidienne',
    "Conditions Générales d'Utilisation", 'Conditions Générales de Vente', 'Supprimer mon compte', 'FORUMS'
  ]
  var pending = false
  function scan() {
    pending = false
    var lists = document.querySelectorAll('.allOptions')
    for (var i = 0; i < lists.length; i++) {
      var rows = lists[i].children
      for (var j = 0; j < rows.length; j++) {
        var t = (rows[j].textContent || '').replace(/\s+/g, ' ').trim()
        for (var k = 0; k < HIDE.length; k++) if (t.indexOf(HIDE[k]) === 0) { rows[j].style.display = 'none'; break }
      }
    }
  }
  new MutationObserver(function () { if (!pending) { pending = true; setTimeout(scan, 50) } })
    .observe(document.body, { childList: true, subtree: true })
})()

// Labo : l'inventaire ne s'ouvre pas sur un onglet masqué (ressources, objets de quête) : on passe sur Équipement
;(function () {
  function tap(el) {
    var r = el.getBoundingClientRect(), o = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, view: window }
    el.dispatchEvent(new MouseEvent('mousedown', o)); el.dispatchEvent(new MouseEvent('mouseup', o))
  }
  setInterval(function () {
    var w = document.querySelector('.EquipmentWindow')
    if (!w || !w.offsetParent) return
    var bad = w.querySelector('.filter.resources.selected, .filter.quest.selected'), eq = w.querySelector('.filter.equipment')
    if (bad && eq && eq.offsetParent) tap(eq)
  }, 400)
})()

// Labo : boutons à bascule dans la colonne de boutons du combat (icône « œil » du client, à la place du bouton spectateur).
// Fenêtre de fin de combat (« Fin ») et états au-dessus des combattants (« États »). Réglages gardés dans le navigateur.
;(function () {
  var TOGGLES = [
    { key: 'labo:finDeCombat', cls: 'laboEndFightButton', tag: 'Fin', what: 'Fenêtre de fin de combat', on: 'affichée', off: 'masquée' },
    { key: 'labo:etats', cls: 'laboStatesButton', tag: 'États', what: 'États des combattants', on: 'affichés', off: 'masqués' },
    // aide π : seulement contre le Comte Harebourg (window.laboPiComte, tenu par l'aide π plus bas), éteinte par défaut
    { key: 'labo:pi', cls: 'laboPiButton', tag: 'π', what: 'Aide π du Comte (case réellement touchée au survol)', on: 'activée', off: 'désactivée', def: '0', only: function () { return window.laboPiComte } },
  ]
  var DEFAULTS = {}
  TOGGLES.forEach(function (t) { if (t.def) DEFAULTS[t.key] = t.def })
  function shown(key) { try { var v = localStorage.getItem(key); return (v === null ? DEFAULTS[key] : v) !== '0' } catch (e) { return true } }
  window.laboToggleOn = shown
  function tap(el) {
    var r = el.getBoundingClientRect(), o = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, view: window }
    el.dispatchEvent(new MouseEvent('mousedown', o)); el.dispatchEvent(new MouseEvent('mouseup', o))
  }
  function paint(btn, t) {
    var ref = document.querySelector('.buttonBox .creatureModeButton')
    var bg = ref ? getComputedStyle(ref).backgroundImage : ''
    if (bg && bg !== 'none') btn.style.backgroundImage = bg.replace(/btn_creature_frame\d/, 'btn_show_frame' + (shown(t.key) ? '2' : '0'))
    btn.classList.toggle('on', shown(t.key))
    btn.title = t.what + ' : ' + (shown(t.key) ? t.on : t.off)
  }
  function make(box, t) {
    var b = document.createElement('div')
    b.className = t.cls + ' laboToggleButton alwaysShowButton controlsButton Button scaleOnPress'
    b.setAttribute('data-tag', t.tag)
    var toggle = function (e) {
      e.stopPropagation(); e.preventDefault()
      if (Date.now() - (b._last || 0) < 400) return // toucher puis souris : une seule bascule
      b._last = Date.now()
      try { localStorage.setItem(t.key, shown(t.key) ? '0' : '1') } catch (err) {}
      paint(b, t)
      try { window.gui.chat.logMsg(t.what + ' ' + (shown(t.key) ? t.on : t.off) + '.') } catch (err) {}
    }
    b.addEventListener('mouseup', toggle); b.addEventListener('touchend', toggle)
    // effet enfoncé pendant l'appui, comme les boutons du client (classe pressed)
    var press = function (e) { e.stopPropagation(); b.classList.add('pressed') }
    var release = function () { b.classList.remove('pressed') }
    b.addEventListener('mousedown', press); b.addEventListener('touchstart', press)
    ;['mouseup', 'mouseleave', 'touchend', 'touchcancel'].forEach(function (n) { b.addEventListener(n, release) })
    document.addEventListener('mouseup', release, true)
    box.insertBefore(b, box.querySelector('.leaveButton'))
    paint(b, t)
  }
  setInterval(function () {
    var leave = document.querySelector('.buttonBox .leaveButton'), box = leave && leave.parentElement
    TOGGLES.forEach(function (t) {
      if (box && !box.querySelector('.' + t.cls)) make(box, t)
      var b = document.querySelector('.' + t.cls)
      if (b && !b.style.backgroundImage) paint(b, t)
      if (b && t.only) b.style.setProperty('display', t.only() ? 'block' : 'none', 'important')
    })
    // fenêtre de fin de combat refermée si son bouton est éteint
    var w = document.querySelector('.FightEndWindow')
    if (w && w.offsetParent && !shown('labo:finDeCombat')) { var c = w.querySelector('.closeButton'); if (c) tap(c) }
  }, 300)
})()

// Labo : un combat relancé (Recommencer, rechargement d'un état) ne passe pas par la fin de combat : l'encart des défis
// gardait ceux du combat précédent. On le vide au début de chaque combat ; les défis du nouveau combat arrivent ensuite.
;(function () {
  var hooked = false
  setInterval(function () {
    var cm = window.dofus && window.dofus.connectionManager
    if (hooked || !cm) return
    hooked = true
    var clear = function () {
      try { var ci = window.gui.challengeIndicator; ci.reset(); ci.hide() } catch (e) {}
    }
    cm.on('GameFightStartingMessage', clear)
    cm.on('GameFightResumeMessage', clear)
  }, 500)
})()

// Labo : la frise des combattants garde l'ordre des vignettes de la phase de placement (le client n'insère que les
// nouvelles). On la remet dans l'ordre des tours après chaque rafraîchissement.
;(function () {
  var hooked = false
  setInterval(function () {
    var tl = window.gui && window.gui.timeline, fm = window.gui && window.gui.fightManager
    if (hooked || !tl || !fm || !tl.refreshTimeline) return
    hooked = true
    var orig = tl.refreshTimeline
    tl.refreshTimeline = function () {
      var r = orig.apply(this, arguments)
      try {
        var list = this.fighterList, root = list.rootElement, ids = fm.getFighters()
        for (var i = 0; i < ids.length; i++) { var c = list.getChild(ids[i]); if (c && c.rootElement && c.rootElement.parentNode === root) root.appendChild(c.rootElement) }
      } catch (e) {}
      return r
    }
    try { tl.refreshTimeline() } catch (e) {}
  }, 500)
})()

// Labo : le client ne marque le combattant actif de la frise (classe current) que si le tour a un chrono.
// Sans chrono, plus rien ne montrait qui joue : on pose nous-mêmes la classe laboCurrent sur sa vignette.
;(function () {
  var last = null
  setInterval(function () {
    try {
      var tl = window.gui && window.gui.timeline
      var f = tl && tl.currentFighter, el = f && f.picto && f.picto.rootElement
      if (!window.gui.playerData.isFighting) el = null
      if (el === last) return
      if (last) last.classList.remove('laboCurrent')
      if (el) el.classList.add('laboCurrent')
      last = el
    } catch (e) {}
  }, 250)
})()

// Labo : états des combattants affichés au-dessus d'eux (invulnérable, pesanteur, jauges…), en pastilles colorées.
// Touch n'a pas d'icônes d'état : on reprend le nom et la couleur du client (base SpellStates).
;(function () {
  var layer = null
  function label(n) {
    var m = /color="(#[0-9a-fA-F]{6})"/.exec(n || '')
    return { txt: String(n || '').replace(/<[^>]+>/g, '').trim(), color: m ? m[1] : '#d8d2bc' }
  }
  function roman(r) {
    var v = { I: 1, V: 5, X: 10 }, n = 0
    for (var i = 0; i < r.length; i++) n += v[r[i]] < (v[r[i + 1]] || 0) ? -v[r[i]] : v[r[i]]
    return n
  }
  window.addEventListener('keydown', function (e) { if (e.key === 'Alt' && layer) layer.classList.add('all') })
  window.addEventListener('keyup', function (e) { if (e.key === 'Alt' && layer) layer.classList.remove('all') })
  window.addEventListener('blur', function () { if (layer) layer.classList.remove('all') })
  function esc(s) { return s.replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] }) }
  setInterval(function () {
    try {
      var g = window.gui, fm = g && g.fightManager, ie = window.isoEngine, am = window.actorManager
      var ms = ie && ie.mapScene, cv = ms && ms.canvas
      if (!cv || !cv.parentElement) return
      if (!layer || layer.parentElement !== cv.parentElement) {
        if (layer) layer.remove()
        layer = document.createElement('div'); layer.id = 'laboStates'
        cv.parentElement.insertBefore(layer, cv.nextSibling)
      }
      if (!(g.playerData && g.playerData.isFighting) || !fm || !am || !window.laboToggleOn('labo:etats')) { if (layer.innerHTML) layer.innerHTML = ''; return }
      var r = cv.getBoundingClientRect(), pr = cv.parentElement.getBoundingClientRect()
      var kx = r.width / cv.width, ky = r.height / cv.height
      var db = (g.databases && g.databases.SpellStates) || {}
      var html = ''
      ;(fm.getFighters ? fm.getFighters() : []).forEach(function (id) {
        var f = fm.getFighter(id), src = f
        // illusion : les états de son lanceur (window.laboMirror, tenu par l'aide π plus bas), pour ne pas trahir le vrai
        var mm = window.laboMirror && window.laboMirror[id]
        if (mm) src = fm.getFighter(mm) || f
        if (!f || !f.data || !f.data.alive || !src || !src.states || !src.states.length) return
        if (f.data.stats && f.data.stats.invisibilityState === 1) return
        var a = am.getActor(id)
        if (!a || !a.bbox) return
        // un état à paliers (« Combo I » … « Combo X ») n'affiche que son plus haut palier
        var seen = {}, tiers = {}, pills = []
        src.states.forEach(function (s) {
          if (seen[s]) return; seen[s] = 1
          var st = db[s], l = st && label(st.nameId)
          if (!l || !l.txt) return
          var m = /^(.*\S)\s+(X{0,3}(?:IX|IV|V?I{0,3})|\d+)$/.exec(l.txt)
          if (m && m[2]) {
            var n = /\d/.test(m[2]) ? Number(m[2]) : roman(m[2]), k = m[1]
            if (tiers[k]) { if (n > tiers[k].n) { tiers[k].n = n; tiers[k].l.txt = l.txt; tiers[k].l.color = l.color } return }
            tiers[k] = { n: n, l: l }
          }
          pills.push(l)
        })
        if (!pills.length) return
        var p = ms.convertSceneToCanvasCoordinate((a.bbox[0] + a.bbox[1]) / 2, a.bbox[2])
        var x = r.left - pr.left + p.x * kx, y = r.top - pr.top + p.y * ky
        // beaucoup d'états : les 3 premiers, puis « +N » ; survoler la pile la déplie (Alt : tout déplier partout)
        var MAX = 3, extra = pills.length > MAX + 1
        html += '<div class="laboStatePills' + (extra ? ' many' : '') + '" style="left:' + Math.round(x) + 'px;top:' + Math.round(y) + 'px">' +
          pills.map(function (l, i) {
            var t = l.txt.length > 16 ? l.txt.slice(0, 15) + '…' : l.txt
            return '<i' + (extra && i >= MAX ? ' class="x"' : '') + ' style="border-color:' + l.color + ';color:' + l.color + '" title="' + esc(l.txt) + '">' + esc(t) + '</i>'
          }).join('') + (extra ? '<i class="more">+' + (pills.length - MAX) + ' états</i>' : '') + '</div>'
      })
      if (layer.innerHTML !== html) layer.innerHTML = html
    } catch (e) {}
  }, 250)
})()

// Labo : aide π du Comte Harebourg (bouton π, visible seulement contre le Comte). Au survol d'une case, un repère montre
// la case que le sort touchera vraiment (confusion de Comtoise et Pendultimatum) ; une croix rouge si elle est hors
// d'atteinte (échec critique). Le serveur calcule la case pour chaque case visée (route /labo/api/pi).
;(function () {
  var data = null, layer = null, mouse = null, busy = false
  function poll() {
    var g = window.gui
    if (!(g && g.playerData && g.playerData.isFighting)) { window.laboPiComte = false; data = null; return }
    if (busy) return
    busy = true
    fetch('/labo/api/pi', { cache: 'no-store' }).then(function (r) { return r.json() }).then(function (d) {
      window.laboPiComte = !!d.comte; window.laboMirror = d.mirror || {}; data = d.active ? d : null
    }).catch(function () {}).then(function () { busy = false })
  }
  setInterval(poll, 700)
  function cellAt(ev) {
    var ms = window.isoEngine && window.isoEngine.mapScene, cv = ms && ms.canvas, mr = window.isoEngine.mapRenderer
    if (!cv || !mr || !mr.isReady) return -1
    var r = cv.getBoundingClientRect()
    if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) return -1
    var sc = ms.convertCanvasToSceneCoordinate((ev.clientX - r.left) * cv.width / r.width, (ev.clientY - r.top) * cv.height / r.height)
    var hit = mr.getCellId(sc.x, sc.y) // comme le client au toucher
    return hit && hit.cell >= 0 && hit.dist < 40 ? hit.cell : -1
  }
  window.addEventListener('mousemove', function (ev) { mouse = ev }, true)
  function place(cell, cls, text) {
    var ie = window.isoEngine, ms = ie.mapScene, cv = ms.canvas, mr = ie.mapRenderer
    var r = cv.getBoundingClientRect(), pr = cv.parentElement.getBoundingClientRect(), kx = r.width / cv.width, ky = r.height / cv.height
    var sc = mr.getCellSceneCoordinate(cell), p = ms.convertSceneToCanvasCoordinate(sc.x, sc.y)
    var w = 86 * ms.camera.zoom * kx, h = 43 * ms.camera.zoom * ky
    var x = Math.round(r.left - pr.left + p.x * kx - w / 2), y = Math.round(r.top - pr.top + p.y * ky - h / 2)
    // le losange est découpé (clip-path) : l'étiquette est à part, au-dessus
    return '<div class="laboPiCell ' + cls + '" style="left:' + x + 'px;top:' + y + 'px;width:' + Math.round(w) + 'px;height:' + Math.round(h) + 'px"></div>' +
      '<div class="laboPiTag" style="left:' + Math.round(x + w / 2) + 'px;top:' + (y - 18) + 'px">' + text + '</div>'
  }
  setInterval(function () {
    try {
      var ms = window.isoEngine && window.isoEngine.mapScene, cv = ms && ms.canvas
      if (!cv || !cv.parentElement) return
      if (!layer || layer.parentElement !== cv.parentElement) {
        if (layer) layer.remove()
        layer = document.createElement('div'); layer.id = 'laboPi'
        cv.parentElement.insertBefore(layer, cv.nextSibling)
      }
      var html = ''
      if (data && mouse && window.laboToggleOn('labo:pi')) {
        var c = cellAt(mouse)
        if (c >= 0 && c !== data.cell) {
          var to = data.map[c]
          html = to < 0 ? place(c, 'fail', '✕ hors d’atteinte') : place(to, 'hit', 'π ' + data.label)
        }
      }
      if (layer.innerHTML !== html) layer.innerHTML = html
    } catch (e) {}
  }, 60)
})()

// « Relances à zéro » (onglet Combattants) : le client compte lui-même les lancers du tour et par cible
// (castingData.castThisTurn, targetsThisTurn), que le message de relance (1036) ne touche pas.
// La page du labo appelle cette fonction après la remise à zéro côté serveur.
window.laboResetCasts = function (fighterId) {
  try {
    var fm = window.gui.fightManager, f = fm.getFighter(fighterId)
    if (!f || !f.spells) return false
    for (var k in f.spells) {
      var sp = f.spells[k]
      if (sp && sp.castingData && typeof sp.newTurn === 'function') {
        sp.newTurn()
        // relance : le client la calcule d'après lastCastTurn et son propre compte de tours (getRelativeTurnCount),
        // que forceCooldown (message 1036) ne recale pas toujours. « Jamais lancé depuis la remise à zéro » :
        // castedSinceReset vrai écarte aussi la relance initiale.
        var cd = sp.castingData
        cd.lastCastTurn = 0; cd.hasBeenCasted = false; cd.castedSinceReset = true; cd.minCastIntervalBeforeCast = -1
      }
    }
    if (window.gui.playerData.characters.controlledCharacterId === fighterId) fm.spellCastCounts = {}
    var sb = window.gui.shortcutBarManager
    if (sb && sb.updateSpellAvailability) for (var id in f.spells) sb.updateSpellAvailability(Number(id))
    return true
  } catch (e) { return false }
}

// Labo : volume général du jeu (curseur du panneau Combat de la page). Le client joue tout par Web Audio : chaque
// branchement vers la sortie (AudioContext.destination) passe par un gain commun. Réglage gardé dans localStorage
// (labo:volume, 0 à 100), partagé avec la page.
;(function () {
  if (!window.AudioNode || !window.AudioNode.prototype.connect) return
  var gains = []
  function level() { var v = Number(localStorage.getItem('labo:volume')); return isNaN(v) || localStorage.getItem('labo:volume') === null ? 1 : Math.max(0, Math.min(100, v)) / 100 }
  function gainOf(ctx) {
    if (!ctx.__laboGain) {
      var g = ctx.createGain(); g.gain.value = level()
      origConnect.call(g, ctx.destination)
      ctx.__laboGain = g; gains.push(g)
    }
    return ctx.__laboGain
  }
  var origConnect = AudioNode.prototype.connect, origDisconnect = AudioNode.prototype.disconnect
  AudioNode.prototype.connect = function (dest) {
    if (window.AudioDestinationNode && dest instanceof AudioDestinationNode && this !== dest.context.__laboGain) {
      var args = Array.prototype.slice.call(arguments); args[0] = gainOf(dest.context)
      return origConnect.apply(this, args)
    }
    return origConnect.apply(this, arguments)
  }
  AudioNode.prototype.disconnect = function (dest) {
    if (window.AudioDestinationNode && dest instanceof AudioDestinationNode && dest.context.__laboGain && this !== dest.context.__laboGain) {
      var args = Array.prototype.slice.call(arguments); args[0] = dest.context.__laboGain
      try { return origDisconnect.apply(this, args) } catch (e) { return }
    }
    return origDisconnect.apply(this, arguments)
  }
  window.laboSetVolume = function (v) {
    localStorage.setItem('labo:volume', String(Math.max(0, Math.min(100, Math.round(v)))))
    for (var i = 0; i < gains.length; i++) try { gains[i].gain.value = level() } catch (e) {}
  }
  window.addEventListener('storage', function (e) { if (e.key === 'labo:volume') window.laboSetVolume(Number(e.newValue)) })
})()

// Labo : ping de case (bouton à côté du chat). Un toucher sur une case pingue tout de suite (pas de roulette de choix),
// et le numéro de la case s'affiche au-dessus d'elle pendant le pictogramme (5 s) : sert à relever les déplacements.
;(function () {
  var pings = [], layer = null, hooked = false
  setInterval(function () {
    var cm = window.dofus && window.dofus.connectionManager, ps = window.gui && window.gui.pingSystem
    if (!hooked && cm && ps && ps._pingBox) {
      hooked = true
      cm.on('PingMessage', function (m) {
        pings = pings.filter(function (p) { return p.cell !== m.cell })
        pings.push({ cell: m.cell, until: Date.now() + 5000 })
      })
      ps.openPingBox = function (cell, context) {
        window.dofus.sendMessage('PingRequestMessage', { cell: cell, type: 1, targetType: context || 1 })
        try { this._pingBox.emit('actionSent') } catch (e) {} // efface la case mise en évidence, comme après un choix
      }
    }
    try {
      var ie = window.isoEngine, ms = ie && ie.mapScene, cv = ms && ms.canvas, mr = ie && ie.mapRenderer
      if (!cv || !cv.parentElement || !mr) return
      if (!layer || layer.parentElement !== cv.parentElement) {
        if (layer) layer.remove()
        layer = document.createElement('div'); layer.id = 'laboPing'
        cv.parentElement.insertBefore(layer, cv.nextSibling)
      }
      var now = Date.now()
      pings = pings.filter(function (p) { return p.until > now })
      var r = cv.getBoundingClientRect(), pr = cv.parentElement.getBoundingClientRect(), kx = r.width / cv.width, ky = r.height / cv.height
      layer.innerHTML = pings.map(function (p) {
        var sc = mr.getCellSceneCoordinate(p.cell), c = ms.convertSceneToCanvasCoordinate(sc.x, sc.y)
        var x = Math.round(r.left - pr.left + c.x * kx), y = Math.round(r.top - pr.top + c.y * ky + 14 * ms.camera.zoom * ky)
        return '<div class="laboPingTag" style="left:' + x + 'px;top:' + y + 'px">Case ' + p.cell + '</div>'
      }).join('')
    } catch (e) {}
  }, 200)
})()
