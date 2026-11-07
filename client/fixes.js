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
