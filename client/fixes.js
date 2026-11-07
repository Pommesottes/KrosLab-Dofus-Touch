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

// Labo : bouton « fenêtre de fin de combat » dans la colonne de boutons, à la place du bouton spectateur.
// Allumé : la fenêtre s'affiche ; éteint : elle se ferme d'elle-même. Réglage gardé dans le navigateur.
;(function () {
  var KEY = 'labo:finDeCombat'
  function shown() { try { return localStorage.getItem(KEY) !== '0' } catch (e) { return true } }
  function tap(el) {
    var r = el.getBoundingClientRect(), o = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, view: window }
    el.dispatchEvent(new MouseEvent('mousedown', o)); el.dispatchEvent(new MouseEvent('mouseup', o))
  }
  function paint(btn) {
    var ref = document.querySelector('.buttonBox .creatureModeButton')
    var bg = ref ? getComputedStyle(ref).backgroundImage : ''
    if (bg && bg !== 'none') btn.style.backgroundImage = bg.replace(/btn_creature_frame\d/, 'btn_show_frame' + (shown() ? '2' : '0'))
    btn.classList.toggle('on', shown())
    btn.title = shown() ? 'Fenêtre de fin de combat : affichée' : 'Fenêtre de fin de combat : masquée'
  }
  setInterval(function () {
    var box = document.querySelector('.buttonBox .leaveButton') && document.querySelector('.buttonBox .leaveButton').parentElement
    if (box && !box.querySelector('.laboEndFightButton')) {
      var b = document.createElement('div')
      b.className = 'laboEndFightButton alwaysShowButton controlsButton Button scaleOnPress'
      var toggle = function (e) {
        e.stopPropagation(); e.preventDefault()
        if (Date.now() - (b._last || 0) < 400) return // toucher puis souris : une seule bascule
        b._last = Date.now()
        try { localStorage.setItem(KEY, shown() ? '0' : '1') } catch (err) {}
        paint(b)
        try { window.gui.chat.logMsg(shown() ? 'Fenêtre de fin de combat affichée.' : 'Fenêtre de fin de combat masquée.') } catch (err) {}
      }
      b.addEventListener('mouseup', toggle); b.addEventListener('touchend', toggle)
      // effet enfoncé pendant l'appui, comme les boutons du client (classe pressed)
      var press = function (e) { e.stopPropagation(); b.classList.add('pressed') }
      var release = function () { b.classList.remove('pressed') }
      b.addEventListener('mousedown', press); b.addEventListener('touchstart', press)
      ;['mouseup', 'mouseleave', 'touchend', 'touchcancel'].forEach(function (n) { b.addEventListener(n, release) })
      document.addEventListener('mouseup', release, true)
      box.insertBefore(b, box.querySelector('.leaveButton'))
      paint(b)
    }
    var lb = document.querySelector('.laboEndFightButton')
    if (lb && !lb.style.backgroundImage) paint(lb)
    // fenêtre de fin de combat refermée si le bouton est éteint
    var w = document.querySelector('.FightEndWindow')
    if (w && w.offsetParent && !shown()) { var c = w.querySelector('.closeButton'); if (c) tap(c) }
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
