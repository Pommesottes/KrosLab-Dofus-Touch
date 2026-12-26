// Labo de combat — interface
'use strict'
const $ = s => document.querySelector(s)
const $$ = s => [...document.querySelectorAll(s)]

// ------------------------------------------------------------------ géométrie (identique au client Dofus Touch)
const CW = 86, CH = 43
const SCENE = { x: -53, y: -15, w: CW * 14.5 + 20, h: CH * 20.5 - 16 } // zone couverte par l'image de fond
const center = c => { const row = Math.floor(c / 14), col = c % 14; return { x: (col + (row % 2) * 0.5) * CW + CW / 2, y: row * CH / 2 + CH / 2 } }
const CENTERS = Array.from({ length: 560 }, (_, c) => center(c))
// distance en nombre de pas (axes de la grille isométrique)
const dist = (a, b) => { const p = CENTERS[a], q = CENTERS[b], dx = (p.x - q.x) / CW, dy = (p.y - q.y) / CH; return Math.round(Math.abs(dx + dy) + Math.abs(dy - dx)) }

// ------------------------------------------------------------------ état
const blank = () => ({ name: 'Nouveau scénario', mapId: 0, terrain: {}, playerCells: [], allies: [], monsters: [], turnTime: 30, self: {}, challenges: [] })
let sc = blank()
let map = null // détail de la carte (cases, fond)
let armed = null // { kind: 'player' } | { kind: 'monster', i }
let brush = 'wall'
let tab = 'map'
let hover = -1, drag = null, painting = false
let view = { k: 1, ox: 0, oy: 0 }
const portraits = {}

const api = async (route, opts = {}) => {
  const r = await fetch('/labo/api/' + route, { method: opts.method || 'GET', headers: { 'Content-Type': 'application/json' }, body: opts.body ? JSON.stringify(opts.body) : undefined })
  const j = await r.json().catch(() => ({ error: 'Réponse illisible du serveur.' }))
  if (!r.ok || j.error) throw new Error(j.error || `Erreur ${r.status}`)
  return j
}
const debounce = (f, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms) } }
const store = { get(k) { try { return JSON.parse(localStorage.getItem(k)) } catch { return null } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} } }
const saveDraft = () => store.set('labo:brouillon', { sc, monstersMeta: sc.monsters.map(m => ({ name: m.name, image: m.image, grades: m.grades })) })

let toastTimer
function toast(text, error = false) {
  const t = $('#toast')
  t.textContent = text
  t.classList.toggle('error', error)
  t.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { t.hidden = true }, error ? 6000 : 3500)
}

// ------------------------------------------------------------------ cases
const baseWalk = c => map && map.cells[c] && map.cells[c].m === 1
const walk = c => { const t = sc.terrain[c]; return t === 'free' ? true : (t === 'wall' || t === 'hole') ? false : baseWalk(c) }
// cases de placement de la carte : rouges (ton équipe), bleues (les monstres)
const placeSide = c => !map ? null : (map.red || []).includes(c) ? 'red' : (map.blue || []).includes(c) ? 'blue' : null
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] } return a }
const occupant = c => {
  if (sc.playerCells.includes(c)) return { kind: 'player' }
  const a = sc.allies.findIndex(x => x.cell === c)
  if (a >= 0) return { kind: 'ally', i: a }
  const i = sc.monsters.findIndex(m => m.cell === c)
  return i >= 0 ? { kind: 'monster', i } : null
}
function cellAt(px, py) {
  const sx = px / view.k + SCENE.x - view.ox / view.k, sy = py / view.k + SCENE.y - view.oy / view.k
  let best = -1, bd = 1.0001
  for (let c = 0; c < 560; c++) {
    const p = CENTERS[c], d = Math.abs(sx - p.x) / (CW / 2) + Math.abs(sy - p.y) / (CH / 2)
    if (d < bd) { bd = d; best = c }
  }
  return best
}

// ------------------------------------------------------------------ rendu du plateau
const canvas = $('#grid'), ctx = canvas.getContext('2d'), bg = $('#bg')
function layout() {
  const box = $('#board').getBoundingClientRect()
  if (box.width < 10 || box.height < 10) return // plateau caché (mode Combat)
  const k = Math.min(box.width / SCENE.w, box.height / SCENE.h)
  const w = SCENE.w * k, h = SCENE.h * k
  const left = (box.width - w) / 2, top = (box.height - h) / 2
  for (const el of [bg, canvas]) Object.assign(el.style, { left: left + 'px', top: top + 'px', width: w + 'px', height: h + 'px' })
  const dpr = window.devicePixelRatio || 1
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr)
  view = { k, ox: 0, oy: 0, dpr }
  draw()
}
function diamond(c, inset = 0) {
  const p = CENTERS[c], hw = CW / 2 - inset, hh = CH / 2 - inset / 2
  const X = x => (x - SCENE.x) * view.k, Y = y => (y - SCENE.y) * view.k
  ctx.beginPath()
  ctx.moveTo(X(p.x), Y(p.y - hh)); ctx.lineTo(X(p.x + hw), Y(p.y)); ctx.lineTo(X(p.x), Y(p.y + hh)); ctx.lineTo(X(p.x - hw), Y(p.y)); ctx.closePath()
}
const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim()
// bloc surélevé (mur, obstacle) : losange du dessus remonté de h, faces gauche et droite visibles, comme le mode tactique du jeu
function block(c, h, top, left, right) {
  const p = CENTERS[c], hw = CW / 2 - 1, hh = CH / 2 - 0.5
  const X = x => (x - SCENE.x) * view.k, Y = y => (y - SCENE.y) * view.k
  const poly = (pts, fill) => { ctx.beginPath(); pts.forEach(([x, y], i) => i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))); ctx.closePath(); ctx.fillStyle = fill; ctx.fill() }
  poly([[p.x - hw, p.y], [p.x, p.y + hh], [p.x, p.y + hh - h], [p.x - hw, p.y - h]], left)
  poly([[p.x + hw, p.y], [p.x, p.y + hh], [p.x, p.y + hh - h], [p.x + hw, p.y - h]], right)
  poly([[p.x, p.y - hh - h], [p.x + hw, p.y - h], [p.x, p.y + hh - h], [p.x - hw, p.y - h]], top)
}
let tactical = false
try { tactical = localStorage.getItem('labo:tactique') === '1' } catch {}
function setTactical(on) {
  tactical = on
  try { localStorage.setItem('labo:tactique', on ? '1' : '0') } catch {}
  $('#tacticBtn').setAttribute('aria-pressed', String(on)); $('#board').classList.toggle('tactical', on); draw()
}
$('#tacticBtn').addEventListener('click', () => setTactical(!tactical))
setTimeout(() => setTactical(tactical), 0)
// cases dessinées de l'arrière vers l'avant, pour que les blocs se recouvrent bien
const DRAW_ORDER = Array.from({ length: 560 }, (_, c) => c).sort((a, b) => CENTERS[a].y - CENTERS[b].y || CENTERS[a].x - CENTERS[b].x)
function draw() {
  ctx.setTransform(view.dpr || 1, 0, 0, view.dpr || 1, 0, 0)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  if (!map) return
  const terrainTab = tab === 'terrain'
  // grille des cases jouables ; murs et (en mode tactique) obstacles en blocs surélevés
  ctx.lineWidth = 1
  for (const c of DRAW_ORDER) {
    const t = sc.terrain[c]
    const cell = map.cells[c] || {}
    if (tactical && !t) {
      // case jouable, en rouge ou bleu si c'est une case de placement (comme le mode tactique du jeu)
      if (cell.m === 1) { const side = placeSide(c); diamond(c, 1); ctx.fillStyle = side === 'red' ? '#C9473A' : side === 'blue' ? '#3F77C9' : '#C9C4A6'; ctx.fill(); ctx.strokeStyle = 'rgba(40,42,30,.35)'; ctx.stroke() }
      else if (!cell.v) block(c, CH * 0.75, '#5E6150', '#3E4034', '#4B4E40') // obstacle : bloque la vue
      else { diamond(c, 1); ctx.fillStyle = 'rgba(4,5,3,.6)'; ctx.fill() } // trou : bloque le passage, pas la vue
      continue
    }
    if (t === 'wall') {
      block(c, CH * 0.75, '#8A8E77', '#4E5242', '#636754')
    } else if (t === 'hole') {
      diamond(c, 1); ctx.fillStyle = 'rgba(4,5,3,.88)'; ctx.fill()
    } else if (walk(c)) {
      diamond(c, 1)
      if (t === 'free') { ctx.fillStyle = 'rgba(140,138,106,.45)'; ctx.fill() }
      // cases de placement du jeu
      else if (placeSide(c)) { ctx.fillStyle = placeSide(c) === 'red' ? 'rgba(225,60,45,.5)' : 'rgba(50,120,230,.5)'; ctx.fill() }
      ctx.strokeStyle = terrainTab ? 'rgba(236,232,214,.35)' : 'rgba(236,232,214,.16)'; ctx.stroke()
    } else if (terrainTab) {
      diamond(c, 1); ctx.fillStyle = 'rgba(0,0,0,.22)'; ctx.fill()
    }
  }
  // case survolée
  if (hover >= 0) {
    const ok = terrainTab || (walk(hover) && (!occupant(hover) || drag))
    diamond(hover, 1)
    ctx.fillStyle = ok ? 'rgba(157,191,46,.38)' : 'rgba(210,75,62,.35)'
    ctx.fill()
  }
  // combattants
  const drawToken = (c, color, label, img, ghost) => {
    const p = CENTERS[c], x = (p.x - SCENE.x) * view.k, y = (p.y - SCENE.y - 14) * view.k, r = 17 * view.k
    ctx.save()
    ctx.globalAlpha = ghost ? 0.55 : 1
    ctx.beginPath(); ctx.ellipse(x, (p.y - SCENE.y) * view.k, r * 1.05, r * 0.5, 0, 0, Math.PI * 2); ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fill()
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill()
    if (img && img.complete && img.naturalWidth) {
      ctx.save(); ctx.beginPath(); ctx.arc(x, y, r - 2.5 * view.k, 0, Math.PI * 2); ctx.clip()
      ctx.fillStyle = '#ECE8D6'; ctx.fill()
      const s = (r - 2.5 * view.k) * 2.2; ctx.drawImage(img, x - s / 2, y - s / 2, s, s); ctx.restore()
    } else {
      ctx.fillStyle = '#fff'; ctx.font = `700 ${Math.max(9, 12 * view.k)}px "Barlow Semi Condensed", sans-serif`
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, x, y + 0.5)
    }
    ctx.lineWidth = Math.max(1.5, 2.5 * view.k); ctx.strokeStyle = color; ctx.beginPath(); ctx.arc(x, y, r - 1, 0, Math.PI * 2); ctx.stroke()
    ctx.restore()
  }
  sc.playerCells.forEach(c => drawToken(c, css('--red'), 'Toi', null, drag && drag.kind === 'player'))
  sc.allies.forEach((a, i) => { if (a.cell != null) drawToken(a.cell, css('--red'), initials(a.name), null, drag && drag.kind === 'ally' && drag.i === i) })
  sc.monsters.forEach((m, i) => { if (m.cell != null) drawToken(m.cell, css('--blue'), initials(m.name), portraits[m.id], drag && drag.kind === 'monster' && drag.i === i) })
  // aperçu de placement
  if (hover >= 0 && !terrainTab && walk(hover) && !occupant(hover)) {
    const who = drag || armed
    if (who && who.kind === 'player') drawToken(hover, css('--red'), 'Toi', null, true)
    if (who && who.kind === 'ally') { const a = sc.allies[who.i]; if (a) drawToken(hover, css('--red'), initials(a.name), null, true) }
    if (who && who.kind === 'monster') { const m = sc.monsters[who.i]; if (m) drawToken(hover, css('--blue'), initials(m.name), portraits[m.id], true) }
  }
}
const initials = n => String(n || '?').split(/[\s'-]+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('')
function portrait(m) {
  if (portraits[m.id] || !m.image) return
  const img = new Image(); img.onload = () => { draw(); renderRoster() }; img.src = m.image; portraits[m.id] = img
}

// ------------------------------------------------------------------ interactions sur le plateau
function pointerPos(e) { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] }
function paint(c) {
  if (c < 0) return
  if (brush !== 'erase' && brush !== 'free' && occupant(c)) return
  const before = sc.terrain[c]
  if (brush === 'erase') delete sc.terrain[c]
  else if (brush === 'free' && baseWalk(c)) delete sc.terrain[c]
  else if ((brush === 'wall' || brush === 'hole') && !baseWalk(c) && !sc.terrain[c]) sc.terrain[c] = brush // décor déjà bloquant : on accepte quand même
  else sc.terrain[c] = brush
  if (before !== sc.terrain[c]) { draw(); changed() }
}
function place(who, c) {
  if (!walk(c)) return toast('Cette case n\'est pas jouable : choisis une case de la grille.', true)
  const o = occupant(c)
  if (o && !(o.kind === who.kind && o.i === who.i)) return toast('Cette case est déjà occupée.', true)
  if (who.kind === 'player') sc.playerCells = [c]
  else if (who.kind === 'ally') sc.allies[who.i].cell = c
  else sc.monsters[who.i].cell = c
  changed()
}
canvas.addEventListener('pointerdown', e => {
  if (!map) return
  const c = cellAt(...pointerPos(e))
  if (c < 0) return
  canvas.setPointerCapture(e.pointerId)
  if (tab === 'terrain') { painting = true; paint(c); return }
  if (e.button === 2) return
  const o = occupant(c)
  if (o && !armed) { drag = o; draw(); return }
  if (armed) {
    place(armed, c)
    armed = nextToPlace(armed.kind)
    renderTeams(); draw(); return
  }
  if (!sc.playerCells.length) { place({ kind: 'player' }, c); renderTeams(); draw() }
})
canvas.addEventListener('pointermove', e => {
  if (!map) return
  const c = cellAt(...pointerPos(e))
  if (c !== hover) { hover = c; if (painting) paint(c); draw(); updateHint() }
})
canvas.addEventListener('pointerup', () => {
  painting = false
  if (drag && hover >= 0) { place(drag, hover); renderTeams() }
  drag = null; draw()
})
canvas.addEventListener('pointerleave', () => { hover = -1; if (!drag) draw(); updateHint() })
canvas.addEventListener('contextmenu', e => {
  e.preventDefault()
  const c = cellAt(...pointerPos(e)), o = c >= 0 && occupant(c)
  if (!o) return
  if (o.kind === 'player') sc.playerCells = []
  else if (o.kind === 'ally') sc.allies[o.i].cell = null
  else sc.monsters[o.i].cell = null
  changed(); renderTeams(); draw()
})
window.addEventListener('resize', layout)

function updateHint() {
  let h
  if (!map) h = 'Sélectionne une carte.'
  else if (tab === 'terrain') h = { wall: 'Mur : clique ou glisse sur les cases à bloquer.', hole: 'Trou : clique ou glisse sur les cases à creuser.', free: 'Sol : rends jouables des cases du décor.', erase: 'Gomme : rends aux cases leur état d\'origine.' }[brush]
  else if (armed && armed.kind === 'player') h = 'Clique une case pour placer ton personnage.'
  else if (armed && armed.kind === 'ally') h = `Clique une case pour placer ${sc.allies[armed.i].name} (allié).`
  else if (armed) h = `Clique une case pour placer ${sc.monsters[armed.i].name} (niv. ${levelOf(sc.monsters[armed.i])}).`
  else if (!sc.playerCells.length) h = 'Clique une case pour placer ton personnage.'
  else if (sc.monsters.some(m => m.cell == null)) h = 'Sélectionne un adversaire dans l\'onglet Équipes pour le placer.'
  else h = 'Glisse un combattant pour le déplacer, clic droit pour le retirer.'
  if (hover >= 0 && map) h += `  Case ${hover}.`
  $('#hint').textContent = h
}

// ------------------------------------------------------------------ onglets
$$('.tabs button[data-tab]').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)))
function setTab(t) {
  tab = t; member = null
  $$('.tabs button[data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === t)))
  $$('.panel').forEach(p => { p.hidden = p.dataset.panel !== t })
  if (t !== 'teams') armed = null
  renderTeams(); draw(); updateHint()
}

// ------------------------------------------------------------------ listes par pages
// Le serveur renvoie une page (40 objets, 60 cartes) ; un repère en bas de liste demande la suivante quand il devient visible.
function morePages(ul, next) {
  const old = ul.querySelector('.more'); if (old) old.remove()
  const li = document.createElement('li'); li.className = 'more empty'; li.textContent = 'Chargement…'
  ul.append(li)
  const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); li.remove(); next() } })
  io.observe(li)
}

// ------------------------------------------------------------------ cartes
const mapList = $('#mapResults')
let mapQuery = null
async function searchMaps(q, offset = 0) {
  try {
    if (!offset) mapQuery = q
    const list = await api('maps?q=' + encodeURIComponent(q || '') + '&offset=' + offset)
    if (q !== mapQuery) return
    if (!offset) mapList.innerHTML = ''
    if (!list.length && !offset) { mapList.innerHTML = '<li class="empty">Aucune carte trouvée. Essaie des coordonnées comme 5,-18.</li>'; return }
    for (const m of list) {
      const li = document.createElement('li')
      li.innerHTML = `<button aria-current="${m.id === sc.mapId}"><img loading="lazy" alt="" src="${m.background}"><span><strong>${m.x},${m.y}</strong><small>${esc(m.subArea)}</small><small>${esc(m.area)}${m.outdoor ? '' : ' (intérieur)'}</small></span></button>`
      li.querySelector('button').addEventListener('click', () => selectMap(m.id))
      mapList.append(li)
    }
    if (list.length === 60) morePages(mapList, () => searchMaps(q, offset + 60))
  } catch (e) { toast(e.message, true) }
}
let assetsBase = ''
const mapThumb = id => assetsBase ? `${assetsBase}/backgrounds/${id}.jpg` : ''
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
$('#mapSearch').addEventListener('input', debounce(e => searchMaps(e.target.value), 250))

async function selectMap(id, keep = false) {
  try {
    const d = await api('map/' + id)
    assetsBase = d.background.replace(/\/backgrounds\/.*$/, '')
    const changedMap = sc.mapId !== id
    map = d
    sc.mapId = id
    if (changedMap && !keep) { sc.terrain = {}; sc.playerCells = []; sc.allies.forEach(a => { a.cell = null }); sc.monsters.forEach(m => { m.cell = null }) }
    bg.src = d.background
    bg.alt = `Carte ${d.x},${d.y}, ${d.subArea}`
    $('#empty').hidden = true
    $$('#mapResults button').forEach(b => b.setAttribute('aria-current', 'false'))
    layout(); renderTeams(); updateHint(); changed()
    if (!keep) { setTab('teams'); armed = sc.playerCells.length ? null : { kind: 'player' }; renderTeams(); updateHint() }
  } catch (e) { toast(e.message, true) }
}
bg.addEventListener('error', () => { bg.removeAttribute('src') })

// ------------------------------------------------------------------ équipes
const levelOf = m => { const g = m.grades.find(x => x.grade === m.grade) || m.grades[0]; return g ? g.level : '?' }
let status = null
function renderTeams() {
  const ps = $('#playerSlot')
  if (!ps.querySelector('.edit')) {
    const b = document.createElement('span'); b.className = 'ghost edit'; b.setAttribute('role', 'button'); b.tabIndex = 0; b.textContent = 'Stuff & caracs'
    b.addEventListener('click', e => { e.stopPropagation(); openMember('self') })
    ps.append(b)
  }
  ps.classList.toggle('armed', !!(armed && armed.kind === 'player'))
  $('#playerName').textContent = status && status.connected ? `${status.character.name}, niv. ${(sc.self && sc.self.level) || status.character.level}` : 'Ton personnage'
  const pc = $('#playerCell')
  pc.textContent = sc.playerCells.length ? `Case ${sc.playerCells[0]}` : 'À placer : clique ici puis sur la carte'
  pc.classList.toggle('todo', !sc.playerCells.length)
  renderAllies()
  renderRoster()
  renderPrepOrder()
  if (challengeList.length) renderChallenges()
  try { checkSoon() } catch {} // le scénario peut avoir été remplacé d'un bloc (chargement, restauration)
}

// ---- ordre de jeu (Préparer) : clés p (ton personnage), a<i> (allié), m<i> (monstre) ; sc.order absent = initiative
const orderAll = () => ['p', ...sc.allies.map((_, i) => 'a' + i), ...sc.monsters.map((_, i) => 'm' + i)]
function orderNorm(keys) { const all = orderAll(), out = [...new Set(keys.filter(k => all.includes(k)))]; return [...out, ...all.filter(k => !out.includes(k))] }
// un membre retiré : sa clé disparaît, les suivants du même type reculent d'un rang
function orderRemove(kind, i) {
  if (!sc.order) return
  sc.order = sc.order.filter(k => k !== kind + i).map(k => k[0] === kind && +k.slice(1) > i ? kind + (+k.slice(1) - 1) : k)
}
let orderEst = [], orderSig = '', orderTimer = null
function renderPrepOrder() {
  clearTimeout(orderTimer)
  orderTimer = setTimeout(async () => {
    const sig = JSON.stringify([sc.self, sc.allies, sc.monsters.map(m => [m.id, m.grade, m.level])])
    if (sig !== orderSig) {
      try { orderEst = (await api('ordre', { method: 'POST', body: payload(true) })).order || []; orderSig = orderEst.some(x => x.initiative == null) ? '' : sig } catch { orderEst = [] }
    }
    drawPrepOrder()
  }, 250)
}
function drawPrepOrder() {
  const ol = $('#prepOrder'); if (!ol) return
  const info = k => orderEst.find(x => x.key === k) || {}
  const name = k => k === 'p' ? (status && status.character ? status.character.name : 'Ton personnage') : k[0] === 'a' ? (sc.allies[+k.slice(1)] || {}).name : (sc.monsters[+k.slice(1)] || {}).name
  const keys = sc.order ? orderNorm(sc.order) : orderNorm(orderEst.map(x => x.key))
  $('#orderMode').textContent = sc.order ? 'imposé' : 'initiative'
  $('#orderReset').hidden = !sc.order
  ol.innerHTML = keys.map((k, i) => `<li class="${k[0] === 'm' ? 'enemies' : 'allies'}"><span>${esc(name(k) || '?')}</span><small class="ini" title="Initiative estimée">${info(k).initiative != null ? info(k).initiative : '?'}</small>
      <button class="ghost" data-i="${i}" data-d="-1" title="Jouer plus tôt" ${i === 0 ? 'disabled' : ''}>↑</button><button class="ghost" data-i="${i}" data-d="1" title="Jouer plus tard" ${i === keys.length - 1 ? 'disabled' : ''}>↓</button></li>`).join('')
  ol.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
    const i = +b.dataset.i, j = i + +b.dataset.d
    ;[keys[i], keys[j]] = [keys[j], keys[i]]
    sc.order = keys; changed(); drawPrepOrder()
  }))
}

// prochain combattant sans case : d'abord les alliés, puis les adversaires
function nextToPlace(after) {
  const a = sc.allies.findIndex(x => x.cell == null)
  if (a >= 0 && after !== 'monster') return { kind: 'ally', i: a }
  const m = sc.monsters.findIndex(x => x.cell == null)
  return m >= 0 ? { kind: 'monster', i: m } : null
}

// ------------------------------------------------------------------ alliés (joués par toi, chacun à son tour)
let breeds = []
const breedName = id => (breeds.find(b => b.id === id) || {}).name || 'Classe ' + id
function renderAllies() {
  const ul = $('#allies')
  ul.innerHTML = ''
  sc.allies.forEach((a, i) => {
    const li = document.createElement('li')
    const isArmed = armed && armed.kind === 'ally' && armed.i === i
    li.innerHTML = `<div class="slot ${isArmed ? 'armed' : ''}" role="button" tabindex="0">
        <span class="token red">${esc(initials(a.name))}</span>
        <span class="who"><strong>${esc(a.name)}</strong>
          <small>${esc(breedName(a.breed))} ${a.sex ? '♀' : '♂'}, niv. ${a.level} · <span class="${a.cell == null ? 'todo' : ''}">${a.cell == null ? 'À placer' : 'Case ' + a.cell}</span></small>
          <span class="meta"><input class="nm" value="${esc(a.name)}" aria-label="Nom de l'allié"><input type="number" min="1" max="200" value="${a.level}" aria-label="Niveau"></span>
        </span></div>
      <button class="remove" aria-label="Retirer ${esc(a.name)}">×</button>`
    const slot = li.querySelector('.slot')
    const ed = document.createElement('button'); ed.className = 'ghost edit'; ed.textContent = 'Stuff & caracs'
    ed.addEventListener('click', e => { e.stopPropagation(); openMember(i) })
    slot.append(ed)
    const arm = () => { armed = isArmed ? null : { kind: 'ally', i }; renderTeams(); updateHint(); draw() }
    slot.addEventListener('click', e => { if (!e.target.closest('.meta') && !e.target.closest('.edit')) arm() })
    slot.addEventListener('keydown', e => { if (e.target === slot && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); arm() } })
    const [nm, lv] = li.querySelectorAll('.meta input')
    nm.addEventListener('change', () => { a.name = nm.value.trim().slice(0, 30) || a.name; renderTeams(); draw(); changed() })
    lv.addEventListener('change', () => { a.level = Math.max(1, Math.min(200, Number(lv.value) || 1)); renderTeams(); changed() })
    lv.addEventListener('click', e => e.stopPropagation()); nm.addEventListener('click', e => e.stopPropagation())
    li.querySelector('.remove').addEventListener('click', () => {
      sc.allies.splice(i, 1); orderRemove('a', i)
      if (armed && armed.kind === 'ally') armed = null
      renderTeams(); draw(); changed(); updateHint()
    })
    ul.append(li)
  })
  $('#addAlly').disabled = sc.allies.length >= 7
}
// ---- défis
let challengeList = []
function renderChallenges() {
  sc.challenges = sc.challenges || []
  $('#chCount').textContent = sc.challenges.length ? `${sc.challenges.length} choisi${sc.challenges.length > 1 ? 's' : ''}` : ''
  $('#challenges').innerHTML = challengeList.map(c => `<button aria-pressed="${sc.challenges.includes(c.id)}" data-id="${c.id}" title="${esc(c.desc)}">${esc(c.name)}</button>`).join('')
  $$('#challenges button').forEach(b => b.addEventListener('click', () => {
    const id = Number(b.dataset.id)
    sc.challenges = sc.challenges.includes(id) ? sc.challenges.filter(x => x !== id) : sc.challenges.length >= 6 ? (toast('6 défis au maximum.', true), sc.challenges) : [...sc.challenges, id]
    changed(); renderChallenges()
  }))
}
api('challenges').then(l => { challengeList = l; renderChallenges() }).catch(() => {})

// succès du donjon : proposés d'après les monstres du scénario (4 au maximum)
let achKey = null, achList = []
async function renderAchievements() {
  sc.achievements = sc.achievements || []
  const key = [...new Set(sc.monsters.map(m => m.id))].sort().join(',')
  if (key !== achKey) { achKey = key; try { achList = key ? await api('succes?monsters=' + key) : [] } catch { achList = [] } }
  sc.achievements = sc.achievements.filter(id => achList.some(a => a.id === id))
  $('#achCount').textContent = sc.achievements.length ? `${sc.achievements.length} choisi${sc.achievements.length > 1 ? 's' : ''}` : ''
  $('#achEmpty').hidden = achList.length > 0
  $('#achievements').innerHTML = achList.map(a => `<button aria-pressed="${sc.achievements.includes(a.id)}" data-id="${a.id}" ${a.rule ? '' : 'disabled'} title="${esc(a.desc + (a.rule ? '' : ' (règle pas encore gérée)'))}">${esc(a.name)}</button>`).join('')
  $$('#achievements button').forEach(b => b.addEventListener('click', () => {
    const id = Number(b.dataset.id)
    sc.achievements = sc.achievements.includes(id) ? sc.achievements.filter(x => x !== id) : sc.achievements.length >= 4 ? (toast('4 succès au maximum.', true), sc.achievements) : [...sc.achievements, id]
    changed(); renderAchievements()
  }))
}

async function loadBreeds() {
  try {
    breeds = await api('breeds')
    $('#allyBreed').innerHTML = $('#memberBreed').innerHTML = breeds.map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join('')
    renderTeams()
  } catch (e) { toast(e.message, true) }
}
// ------------------------------------------------------------------ fiche d'un membre : caractéristiques et équipement
const CARACS = [['vitality', 'Vitalité'], ['wisdom', 'Sagesse'], ['strength', 'Force'], ['intelligence', 'Intelligence'], ['chance', 'Chance'], ['agility', 'Agilité']]
let slots = [], member = null, pickPos = null
const itemMeta = {} // gid -> { name, image, bonus }
let statKeys = [], editPos = null, editDetail = null
const gidOf = x => x && typeof x === 'object' ? x.gid : x
const DMG = { 91: 'Vol Eau', 92: 'Vol Terre', 93: 'Vol Air', 94: 'Vol Feu', 95: 'Vol Neutre', 96: 'Dommages Eau', 97: 'Dommages Terre',
  98: 'Dommages Air', 99: 'Dommages Feu', 100: 'Dommages Neutre', 101: 'PA retirés' }

// ---- éditeur d'un objet porté : lignes de stats (et dégâts pour une arme), pour coller à un objet forgemagé
function closeEditor() { editPos = null; editDetail = null; $('#itemEditor').hidden = true }
async function openEditor(pos) {
  const m = memberDef(member)
  pickPos = null; $('#itemPicker').hidden = true
  editPos = pos
  try { editDetail = await api('item/' + gidOf(m.items[pos])) } catch (e) { return toast(e.message, true) }
  if (editPos !== pos) return
  $('#itemEditor').hidden = false
  renderEditor(); renderSlots()
}
// copie modifiable de l'objet : on part des jets max, puis chaque retouche est gardée sur l'objet
function editable() {
  const m = memberDef(member)
  let x = m.items[editPos]
  if (typeof x !== 'object') {
    x = { gid: x, fx: editDetail.lines.map(l => ({ k: l.k, v: l.v })) }
    if (editDetail.dmg) x.dmg = editDetail.dmg.map(d => ({ ...d }))
    m.items[editPos] = x
  }
  if (!x.fx) x.fx = editDetail.lines.map(l => ({ k: l.k, v: l.v }))
  if (editDetail.dmg && !x.dmg) x.dmg = editDetail.dmg.map(d => ({ ...d }))
  return x
}
function renderEditor() {
  const m = memberDef(member), d = editDetail
  const x = m.items[editPos]
  const fx = typeof x === 'object' && x.fx ? x.fx : d.lines.map(l => ({ k: l.k, v: l.v }))
  const dmg = typeof x === 'object' && x.dmg ? x.dmg : d.dmg || []
  const nameOf = k => (statKeys.find(s => s.k === k) || {}).name || k
  const range = k => { const l = d.lines.find(z => z.k === k); return l ? (l.min === l.max ? `${l.max}` : `${l.min} à ${l.max}`) : 'exo' }
  $('#ieTitle').textContent = d.name
  $('#ieSub').textContent = `Niv. ${d.level}` + (d.weapon ? ` · ${d.weapon.ap} PA, portée ${d.weapon.minRange}-${d.weapon.range}, critique 1/${d.weapon.crit ? Math.round(100 / d.weapon.crit) : '–'} (+${d.weapon.critBonus})` : '') + ' · valeurs négatives = malus'
  $('#ieZoneRow').hidden = !d.dmg
  // familier à plusieurs variantes (selon la nourriture) : un bouton par variante, remplace les lignes
  $('#ieVariants').hidden = !d.variants
  $('#ieVariants').innerHTML = d.variants ? '<span>Variante :</span>' + d.variants.map((v, i) =>
    `<button class="ghost" data-var="${i}">${esc(v.map(l => l.v + ' ' + l.name).join(', '))}</button>`).join('') : ''
  $$('#ieVariants [data-var]').forEach(b => b.addEventListener('click', () => {
    const it = editable(); it.fx = d.variants[Number(b.dataset.var)].map(l => ({ k: l.k, v: l.v }))
    changed(); renderEditor(); renderSlots(); refreshPreview()
  }))
  if (d.dmg) $('#ieZone').value = (typeof x === 'object' && x.zone) || d.zone || 'P'
  $('#ieLines').innerHTML = dmg.map((l, i) => `<tr class="dmg"><td class="n">${DMG[l.e] || 'Effet ' + l.e}</td>
      <td><input type="number" data-d="${i}" data-f="min" value="${l.min}" aria-label="minimum"></td><td><input type="number" data-d="${i}" data-f="max" value="${l.max}" aria-label="maximum"></td><td></td></tr>`).join('') +
    fx.map((l, i) => {
      const base = d.lines.find(z => z.k === l.k)
      return `<tr><td class="n">${esc(nameOf(l.k))}</td><td class="r">${range(l.k)}</td>
        <td><input type="number" data-i="${i}" value="${l.v}" class="${!base || base.v !== l.v ? 'changed' : ''}" aria-label="${esc(nameOf(l.k))}"></td>
        <td><button data-del="${i}" aria-label="Supprimer la ligne">×</button></td></tr>`
    }).join('')
  $$('#ieLines input[data-i]').forEach(inp => inp.addEventListener('input', () => {
    const it = editable(); it.fx[Number(inp.dataset.i)].v = Math.round(Number(inp.value) || 0)
    const base = d.lines.find(z => z.k === it.fx[Number(inp.dataset.i)].k)
    inp.classList.toggle('changed', !base || base.v !== it.fx[Number(inp.dataset.i)].v)
    changed(); refreshPreviewSoon(); renderSlots()
  }))
  $$('#ieLines input[data-d]').forEach(inp => inp.addEventListener('input', () => {
    const it = editable(); it.dmg[Number(inp.dataset.d)][inp.dataset.f] = Math.max(0, Math.round(Number(inp.value) || 0))
    changed(); renderSlots()
  }))
  $$('#ieLines button[data-del]').forEach(b => b.addEventListener('click', () => {
    const it = editable(); it.fx.splice(Number(b.dataset.del), 1); changed(); renderEditor(); renderSlots(); refreshPreview()
  }))
}
$('#ieZone').addEventListener('change', () => { const it = editable(); it.zone = $('#ieZone').value; changed(); renderSlots() })
$('#ieAdd').addEventListener('click', () => {
  const it = editable(); it.fx.push({ k: $('#ieKey').value, v: 1 }); changed(); renderEditor(); renderSlots(); refreshPreview()
})
// forgemagie exotique : +1 PA, PM, PO ou invocation (ajoute la ligne, ou +1 si l'objet l'a déjà)
$$('[data-exo]').forEach(b => b.addEventListener('click', () => {
  const it = editable(), k = b.dataset.exo, l = it.fx.find(z => z.k === k)
  if (l) l.v += 1; else it.fx.push({ k, v: 1 })
  changed(); renderEditor(); renderSlots(); refreshPreview()
  toast('Exo ajouté : ' + b.textContent + '.')
}))
$('#ieMax').addEventListener('click', () => { const m = memberDef(member); m.items[editPos] = gidOf(m.items[editPos]); changed(); renderEditor(); renderSlots(); refreshPreview() })
$('#ieChange').addEventListener('click', () => openPicker(editPos))
$('#ieRemove').addEventListener('click', () => { const m = memberDef(member); delete m.items[editPos]; closeEditor(); changed(); renderSlots(); refreshPreview() })
$('#ieClose').addEventListener('click', () => { closeEditor(); renderSlots() })
const memberDef = w => w === 'self' ? (sc.self = sc.self || {}) : sc.allies[w]
async function openMember(w) {
  member = w
  const m = memberDef(w)
  m.base = m.base || {}; m.scroll = m.scroll || {}; m.items = m.items || {}
  if (!slots.length) slots = await api('slots')
  const missing = Object.values(m.items).map(gidOf).filter(g => !itemMeta[g])
  if (missing.length) for (const it of await api('items?ids=' + missing.join(','))) itemMeta[it.id] = it
  $$('.panel').forEach(p => { p.hidden = p.dataset.panel !== 'member' })
  $('#itemPicker').hidden = true
  closeEditor()
  if (!statKeys.length) {
    statKeys = await api('statkeys')
    $('#ieKey').innerHTML = statKeys.map(s => `<option value="${s.k}">${esc(s.name)}</option>`).join('')
  }
  renderMember(); refreshPreview()
}
$('#memberBack').addEventListener('click', () => { member = null; setTab('teams') })
// ------------------------------------------------------------------ couleur de chaque classe (bandeau de la fiche d'un membre)
function breedColor(id) { return ({ 1: '#D4A62A', 2: '#3FAF8F', 3: '#B8862F', 4: '#8E7BC8', 5: '#4C7FD1', 6: '#D9822B', 7: '#E06BA0', 8: '#D94B3A', 9: '#6BAE3D',
  10: '#4E9A3A', 11: '#C23B44', 12: '#6BB6C9', 13: '#C9603A', 14: '#A585D0', 15: '#3E9AA8', 16: '#4FB3A0', 17: '#7C7FE0', 18: '#B07D45', 21: '#C07BD8' })[id] }
function renderMember() {
  const m = memberDef(member)
  const self = member === 'self'
  const bid = self ? (status && status.connected ? status.character.breedId : 0) : m.breed
  $('[data-panel="member"]').style.setProperty('--breed', breedColor(bid) || 'var(--accent)')
  $('#memberName').textContent = self ? (status && status.connected ? status.character.name : 'Ton personnage') : m.name
  $('#memberSub').textContent = self ? (status && status.connected ? status.character.breed : '') : `${breedName(m.breed)} ${m.sex ? '♀' : '♂'}`
  $('#memberLevel').value = m.level || (self && status && status.connected ? status.character.level : 1)
  const on = status && status.connected
  $('#memberBreed').value = String(self ? (on ? status.character.breedId : '') : m.breed)
  $('#memberSex').value = (self ? on && status.character.sex : m.sex) ? '1' : '0'
  const bella = Number(self ? (on ? status.character.breedId : 0) : m.breed) === 21
  $('#memberLineageRow').hidden = !bella
  $('#memberLineage').value = String((self ? on && status.character.lineage : m.lineage) || 1)
  $('#memberBreed').disabled = $('#memberSex').disabled = $('#memberLineage').disabled = self && (!on || status.inFight)
  $('#memberBreed').title = $('#memberSex').title = $('#memberLineage').title = self && on && status.inFight ? 'Termine d\'abord le combat en cours.' : ''
  $('#caracRows').innerHTML = CARACS.map(([k, n]) => `<tr><td>${n}</td>
    <td><input type="number" min="0" max="5000" data-k="${k}" data-f="base" value="${m.base[k] || 0}" aria-label="${n} : points"></td>
    <td><input type="number" min="0" max="150" data-k="${k}" data-f="scroll" value="${m.scroll[k] || 0}" aria-label="${n} : parchemins"></td>
    <td class="tot" id="tot-${k}">–</td></tr>`).join('')
  $$('#caracRows input').forEach(inp => inp.addEventListener('input', () => {
    const max = inp.dataset.f === 'scroll' ? 150 : 5000
    const v = Math.max(0, Math.min(max, Math.floor(Number(inp.value) || 0)))
    m[inp.dataset.f][inp.dataset.k] = v
    changed(); refreshPreviewSoon()
  }))
  // copier le stuff d'un autre membre de l'équipe (objets et retouches, pas les caractéristiques)
  const others = [['self', status && status.connected ? status.character.name : 'Ton personnage'], ...(sc.allies || []).map((a, i) => [String(i), a.name || 'Allié ' + (i + 1)])]
    .filter(([w]) => w !== String(member))
    .filter(([w]) => Object.keys((memberDef(w) || {}).items || {}).length)
  $('#copyRow').hidden = !others.length
  $('#copyFrom').innerHTML = others.map(([w, n]) => `<option value="${w}">${esc(n)}</option>`).join('')
  $('#memberEdit').replaceChildren(editBox(m, 'member:' + member, { maxLife: 'd\'après le stuff', life: 'plein', ap: 'stuff', mp: 'stuff' }))
  renderSlots()
}
$('#copyGear').addEventListener('click', async () => {
  const w = $('#copyFrom').value, src = w && memberDef(w)
  if (!src) return
  const m = memberDef(member)
  m.items = JSON.parse(JSON.stringify(src.items || {}))
  const missing = Object.values(m.items).map(gidOf).filter(g => !itemMeta[g])
  if (missing.length) for (const it of await api('items?ids=' + missing.join(','))) itemMeta[it.id] = it
  closeEditor(); changed(); renderSlots(); refreshPreview()
  toast('Stuff copié depuis ' + $('#copyFrom').selectedOptions[0].textContent + '.')
})
// ---- import d'un stuff DofusBook (niveau, caractéristiques, parchemins, objets et forgemagie). Le site refuse les requêtes du
// serveur : on ouvre l'adresse de ses données dans le navigateur et on colle la page ici.
const dbId = t => (/dofusbook\.net\/.*?(\d{4,})/.exec(t) || /^\s*(\d{4,})\s*$/.exec(t) || [])[1]
const dbData = id => `https://touch.dofusbook.net/api/stuffs/touch/public/${id}`
$('#importDofusbook').addEventListener('click', () => {
  const who = member
  const ui = openModal('Importer un stuff DofusBook', {
    foot: `<button class="ghost cancel">Annuler</button><button class="launch ok">Importer</button>` })
  ui.body.innerHTML = `<ol class="db-steps">
      <li><label class="field"><span>Lien du stuff sur touch.dofusbook.net</span>
        <input class="link" type="text" placeholder="https://touch.dofusbook.net/fr/equipement/3468137-…" autocomplete="off"></label>
        <a class="data" target="_blank" rel="noopener" hidden>Ouvrir les données du stuff ↗</a></li>
      <li>Dans l'onglet qui s'ouvre : <kbd>Ctrl</kbd>+<kbd>A</kbd> puis <kbd>Ctrl</kbd>+<kbd>C</kbd> (DofusBook refuse que le labo les lise lui-même).</li>
      <li><label class="field"><span>Colle ici</span><textarea class="json" rows="5" placeholder='{"source":"database","stuff":{…'></textarea></label></li>
    </ol>
    <p class="note">Remplace le niveau, les caractéristiques, les parchemins et tout l'équipement de ce membre. La forgemagie est ajoutée aux jets max des objets.</p>
    <ul class="problems db-warn" hidden></ul>`
  const q = k => ui.body.querySelector(k), link = q('.link'), data = q('.data'), json = q('.json')
  const sync = () => {
    const id = dbId(link.value)
    data.hidden = !id
    if (id) data.href = dbData(id)
    if (/^\s*\{/.test(link.value)) { json.value = link.value; link.value = '' }
  }
  link.addEventListener('input', sync)
  setTimeout(() => link.focus(), 0)
  ui.foot.querySelector('.cancel').addEventListener('click', () => closeModal())
  ui.foot.querySelector('.ok').addEventListener('click', async () => {
    if (!json.value.trim()) { toast(dbId(link.value) ? 'Ouvre les données du stuff, copie toute la page et colle-la dans le cadre.' : 'Colle le lien du stuff, puis ses données.', true); return }
    let r
    try { r = await api('dofusbook', { method: 'POST', body: { json: json.value } }) } catch (err) { toast(err.message, true); return }
    const m = memberDef(who)
    m.level = r.level; m.base = r.base; m.scroll = r.scroll; m.items = r.items
    const notes = [...r.warnings]
    if (who === 'self') {
      const cur = status && status.connected && status.character.breed
      if (r.breed && cur && breedName(r.breed) !== cur) notes.push(`Stuff prévu pour un ${breedName(r.breed)} : ton personnage reste ${cur} (change sa classe avec le menu Classe ci-dessus).`)
    } else if (r.breed && breeds.some(b => b.id === r.breed)) { m.breed = r.breed; m.sex = r.sex }
    const missing = Object.values(m.items).map(gidOf).filter(g => !itemMeta[g])
    if (missing.length) for (const it of await api('items?ids=' + missing.join(','))) itemMeta[it.id] = it
    closeEditor(); changed(); renderTeams(); renderMember(); refreshPreview()
    const n = Object.keys(m.items).length
    if (notes.length) {
      const w = q('.db-warn'); w.hidden = false
      w.innerHTML = `<li><strong>« ${esc(r.name)} » importé (${n} objets), à vérifier :</strong></li>` + notes.map(t => `<li>${esc(t)}</li>`).join('')
      ui.foot.innerHTML = '<button class="ok">Fermer</button>'; ui.foot.querySelector('.ok').addEventListener('click', () => closeModal())
    } else { closeModal(); toast(`« ${r.name} » importé : niveau ${r.level}, ${n} objets.`) }
  })
})
// ---- import d'un stuff DTStuff (application mobile). Son lien de partage (dtstuff.app/s/<code>) ne donne qu'une image
// d'aperçu : le serveur la récupère (route dtstuff) avec la classe, le niveau et la liste des objets d'équipement possibles ;
// ici, chaque case de l'image (positions fixes, image de 1080 × 1350) est comparée aux icônes du jeu (vignettes 20 × 20 :
// tri grossier à deux tailles, puis recherche fine de la taille et du décalage sur les 25 meilleures). L'utilisateur vérifie.
// Calé le 7 décembre 2026 sur un stuff de Roublard : 19 cases sur 19 reconnues (écarts 6 à 20, suivants à 15 à 50).
const DTS_N = 20, DTS_T = 66, DTS_BG = 'rgb(34,35,40)'
const DTS_EQ = [1, 2, 3, 4, 5, 7, 10, 11, 12, 23]
const DTS_TILES = [...[155, 230, 307, 382, 458].map(y => [47, y, DTS_EQ]), ...[155, 230, 307, 382, 458].map(y => [545, y, DTS_EQ]), [469, 230, DTS_EQ],
  [47, 534, [51]], [114, 534, [51]], ...[206, 273, 341, 409, 477, 545].map(x => [x, 534, [13]])]
const DTS_OK = 30 // au-delà, case probablement vide : rien de coché
const dtsIcons = {} // icône -> { img, v: [vecteurs] }
function dtsVec(draw) {
  const c = document.createElement('canvas'); c.width = c.height = DTS_N
  const x = c.getContext('2d', { willReadFrequently: true }); draw(x)
  const d = x.getImageData(0, 0, DTS_N, DTS_N).data, v = new Float32Array(DTS_N * DTS_N * 3)
  for (let i = 0, j = 0; i < d.length; i += 4) { v[j++] = d[i]; v[j++] = d[i + 1]; v[j++] = d[i + 2] }
  return v
}
const dtsDist = (A, B) => { let s = 0; for (let j = 0; j < A.length; j++) s += (A[j] - B[j]) ** 2; return Math.sqrt(s / A.length) }
const dtsIconAt = (im, ins, dx, dy) => dtsVec(x => { x.fillStyle = DTS_BG; x.fillRect(0, 0, DTS_N, DTS_N); const k = DTS_N / (DTS_T - 12), s = DTS_T - 2 * ins; x.drawImage(im, (ins - 6 + dx) * k, (ins - 6 + dy) * k, s * k, s * k) })
async function dtsMatch(r, progress) {
  const pic = new Image(); pic.src = r.image; await pic.decode()
  const kx = pic.width / 1080, ky = pic.height / 1350
  const icons = [...new Set(r.candidates.map(c => c.icon))].filter(n => !(n in dtsIcons))
  let i = 0, done = 0
  await Promise.all(Array.from({ length: 16 }, async () => {
    while (i < icons.length) {
      const n = icons[i++], im = new Image(); im.src = `/assets/${r.version}/gfx/items/${n}.png`
      try { await im.decode(); dtsIcons[n] = { img: im, v: [dtsIconAt(im, 7, 0, 0), dtsIconAt(im, 14, 0, 0)] } } catch { dtsIcons[n] = null }
      if (++done % 200 === 0) progress(`Icônes du jeu : ${done} / ${icons.length}…`)
    }
  }))
  const out = []
  for (const [ti, [tx, ty, sts]] of DTS_TILES.entries()) {
    progress(`Reconnaissance : case ${ti + 1} / ${DTS_TILES.length}…`)
    await new Promise(res => setTimeout(res, 0))
    const sx = tx * kx, sy = ty * ky, sw = DTS_T * kx, sh = DTS_T * ky
    const A = dtsVec(x => x.drawImage(pic, sx + 6 * kx, sy + 6 * ky, sw - 12 * kx, sh - 12 * ky, 0, 0, DTS_N, DTS_N))
    const cv = document.createElement('canvas'); cv.width = cv.height = 48; cv.getContext('2d').drawImage(pic, sx, sy, sw, sh, 0, 0, 48, 48)
    const pool = [...new Set(r.candidates.filter(c => sts.includes(c.st)).map(c => c.icon))].filter(n => dtsIcons[n])
    const coarse = pool.map(n => [n, Math.min(dtsDist(A, dtsIcons[n].v[0]), dtsDist(A, dtsIcons[n].v[1]))]).sort((a, b) => a[1] - b[1]).slice(0, 25)
    const fine = coarse.map(([n]) => {
      let best = 1e9
      for (let ins = 4; ins <= 18; ins += 2) for (let dx = -4; dx <= 4; dx += 2) for (let dy = -4; dy <= 4; dy += 2) best = Math.min(best, dtsDist(A, dtsIconAt(dtsIcons[n].img, ins, dx, dy)))
      return [n, best]
    }).sort((a, b) => a[1] - b[1])
    // objets de chaque icône (plusieurs objets peuvent la partager) : le plus haut niveau d'abord
    const options = []
    for (const [n, d] of fine.slice(0, 4)) for (const c of r.candidates.filter(c => c.icon === n && sts.includes(c.st)).sort((a, b) => b.level - a.level)) options.push({ ...c, d })
    out.push({ crop: cv.toDataURL(), options: options.slice(0, 8), score: fine.length ? fine[0][1] : 1e9 })
  }
  return out
}
// emplacement du labo d'après le sur-type ; anneaux, Dofus et emblèmes remplissent leurs emplacements dans l'ordre
function dtsSlots(chosen) {
  const POS = { 1: [0], 2: [1], 3: [2, 4], 4: [3], 5: [5], 10: [6], 11: [7], 12: [8], 13: [9, 10, 11, 12, 13, 14], 7: [15], 23: [30], 51: [31, 32] }
  const items = {}, extra = []
  for (const c of chosen) {
    const pos = (POS[c.st] || []).find(p => items[p] == null)
    if (pos == null) extra.push(c.name); else items[pos] = c.gid
  }
  return { items, extra }
}
$('#importDtstuff').addEventListener('click', () => {
  const who = member
  const ui = openModal('Importer un stuff DTStuff', { foot: `<button class="ghost cancel">Annuler</button><button class="launch ok">Lire le stuff</button>` })
  ui.body.innerHTML = `<ol class="db-steps">
      <li>Dans DTStuff, ouvre le stuff et partage-le (il faut un compte DTStuff) : copie le lien.</li>
      <li><label class="field"><span>Lien de partage</span><input class="link" type="text" placeholder="https://dtstuff.app/s/…" autocomplete="off"></label></li>
    </ol>
    <p class="note">DTStuff ne partage qu'une image : le labo reconnaît les objets d'après leurs icônes. Vérifie chaque case avant d'importer. La forgemagie, les caractéristiques et les parchemins ne sont pas fournis : règle-les ensuite.</p>
    <p class="note dts-status" hidden></p>
    <div class="dts-list"></div>
    <ul class="problems db-warn" hidden></ul>`
  const q = k => ui.body.querySelector(k), link = q('.link'), st = q('.dts-status'), list = q('.dts-list')
  const say = t => { st.hidden = !t; st.textContent = t || '' }
  setTimeout(() => link.focus(), 0)
  ui.foot.querySelector('.cancel').addEventListener('click', () => closeModal())
  let r = null, tiles = null
  const okBtn = ui.foot.querySelector('.ok')
  okBtn.addEventListener('click', async () => {
    if (!tiles) {
      if (!link.value.trim()) return toast('Colle le lien de partage DTStuff.', true)
      okBtn.disabled = true
      try {
        say('Lecture du stuff sur DTStuff…')
        r = await api('dtstuff', { method: 'POST', body: { url: link.value.trim() } })
        tiles = await dtsMatch(r, say)
      } catch (err) { say(''); okBtn.disabled = false; return toast(err.message, true) }
      okBtn.disabled = false; okBtn.textContent = 'Importer'
      say(`« ${r.name} » : ${r.breedName || 'classe inconnue'} niveau ${r.level}. Vérifie les objets reconnus (case de DTStuff à gauche) :`)
      list.innerHTML = tiles.map((t, i) => `<div class="dts-row"><img class="dts-crop" src="${t.crop}" alt="">
        <select data-i="${i}"><option value="">— aucun —</option>${t.options.map((o, k) => `<option value="${k}" ${k === 0 && t.score <= DTS_OK ? 'selected' : ''}>${esc(o.name)} (niv. ${o.level})${k === 0 ? '' : ' · écart ' + Math.round(o.d)}</option>`).join('')}</select>
        <img class="dts-icon" alt=""></div>`).join('')
      const show = sel => { const t = tiles[sel.dataset.i], o = t.options[sel.value], im = sel.parentElement.querySelector('.dts-icon'); im.hidden = !o; if (o) im.src = `/assets/${r.version}/gfx/items/${o.icon}.png` }
      list.querySelectorAll('select').forEach(sel => { show(sel); sel.addEventListener('change', () => show(sel)) })
      return
    }
    const chosen = [...list.querySelectorAll('select')].map(sel => sel.value === '' ? null : tiles[sel.dataset.i].options[sel.value]).filter(Boolean)
    const { items, extra } = dtsSlots(chosen)
    const m = memberDef(who), notes = []
    m.level = r.level; m.items = items
    if (who === 'self') {
      const cur = status && status.connected && status.character.breed
      if (r.breed && cur && breedName(r.breed) !== cur) notes.push(`Stuff prévu pour un ${breedName(r.breed)} : ton personnage reste ${cur} (change sa classe avec le menu Classe ci-dessus).`)
    } else if (r.breed && breeds.some(b => b.id === r.breed)) m.breed = r.breed
    if (extra.length) notes.push(`Plus de place pour : ${extra.join(', ')}.`)
    notes.push('Forgemagie, caractéristiques et parchemins non fournis par DTStuff : objets aux jets max, caractéristiques inchangées.')
    const missing = Object.values(m.items).map(gidOf).filter(g => !itemMeta[g])
    if (missing.length) for (const it of await api('items?ids=' + missing.join(','))) itemMeta[it.id] = it
    closeEditor(); changed(); renderTeams(); renderMember(); refreshPreview()
    list.innerHTML = ''; say('')
    const w = q('.db-warn'); w.hidden = false
    w.innerHTML = `<li><strong>« ${esc(r.name)} » importé (${Object.keys(items).length} objets) :</strong></li>` + notes.map(t => `<li>${esc(t)}</li>`).join('')
    ui.foot.innerHTML = '<button class="ok">Fermer</button>'; ui.foot.querySelector('.ok').addEventListener('click', () => closeModal())
  })
})
let slotProblems = {}
function renderSlots() {
  const m = memberDef(member)
  $('#slots').innerHTML = slots.map(s => {
    const gid = gidOf(m.items[s.pos]), it = gid && itemMeta[gid]
    const custom = gid && typeof m.items[s.pos] === 'object'
    const bad = gid && slotProblems[s.pos]
    return `<button class="sl ${it ? 'full' : 'empty'} ${pickPos === s.pos || editPos === s.pos ? 'on' : ''} ${custom ? 'custom' : ''} ${bad ? 'bad' : ''}" data-pos="${s.pos}" title="${esc(it ? it.name + ' (niv. ' + it.level + ')' + (custom ? ', retouché' : '') + (bad ? ' : non porté, ' + bad : '') : s.name)}">
      ${it ? `<img alt="${esc(it.name)}" src="${it.image}">` : esc(s.name)}
      ${it ? `<span class="x" role="button" aria-label="Retirer ${esc(it.name)}">×</span>` : ''}</button>`
  }).join('')
  $$('#slots .sl').forEach(b => b.addEventListener('click', e => {
    const pos = Number(b.dataset.pos)
    if (e.target.closest('.x')) { delete m.items[pos]; if (editPos === pos) closeEditor(); changed(); renderSlots(); refreshPreview(); return }
    if (m.items[pos]) openEditor(pos)
    else openPicker(pos)
  }))
}
function openPicker(pos) {
  closeEditor()
  pickPos = pos
  const s = slots.find(x => x.pos === pos)
  $('#pickerTitle').textContent = s.name
  $('#itemPicker').hidden = false
  $('#itemSearch').value = ''
  renderSlots(); searchItems(''); $('#itemSearch').focus()
}
$('#pickerClose').addEventListener('click', () => { pickPos = null; $('#itemPicker').hidden = true; renderSlots() })
$('#itemSearch').addEventListener('input', debounce(e => searchItems(e.target.value.trim()), 220))
let itemQuery = null
async function searchItems(q, offset = 0) {
  const pos = pickPos
  try {
    if (!offset) itemQuery = q
    const list = await api(`items?pos=${pos}&q=${encodeURIComponent(q)}&offset=${offset}`)
    if (pos !== pickPos || q !== itemQuery) return
    const ul = $('#itemResults')
    if (!offset) ul.innerHTML = list.length ? '' : '<li class="empty">Aucun objet trouvé.</li>'
    for (const it of list) {
      itemMeta[it.id] = it
      const li = document.createElement('li')
      li.innerHTML = `<button><img alt="" loading="lazy" src="${it.image}" onerror="this.style.visibility='hidden'"><span><strong>${esc(it.name)}</strong>
        <small>Niv. ${it.level} · ${esc(it.type)}${it.set ? ' · ' + esc(it.set) : ''}</small><small class="bn">${esc(it.bonus.slice(0, 6).join(', '))}${it.bonus.length > 6 ? '…' : ''}</small></span></button>`
      li.querySelector('button').addEventListener('click', () => {
        const m = memberDef(member)
        m.items[pos] = it.id
        // anneaux et dofus : on passe tout seul à l'emplacement libre suivant du même genre
        const s = slots.find(x => x.pos === pos)
        const next = slots.find(x => x.key === s.key && x.pos !== pos && !m.items[x.pos])
        changed(); refreshPreview()
        if (next && (s.key === 'ring' || s.key === 'dofus' || s.key === 'emblem')) openPicker(next.pos)
        else { pickPos = null; $('#itemPicker').hidden = true; renderSlots() }
      })
      ul.append(li)
    }
    if (list.length === 40) morePages(ul, () => searchItems(q, offset + 40))
  } catch (e) { toast(e.message, true) }
}
// classe et sexe : un allié change tout de suite ; ton personnage change côté serveur, puis le jeu se reconnecte
// (le client garde la classe reçue à la connexion)
async function setSelfBreed(breed, sex, lineage) {
  const r = await api('perso', { method: 'POST', body: { breed, sex, lineage } })
  status = r
  gameFrame.src = '/?labo=1&t=' + Date.now()
  const lin = r.character.lineage ? ` (lignée ${$('#memberLineage').options[r.character.lineage - 1].text})` : ''
  toast(`Ton personnage est maintenant ${r.character.breed} ${r.character.sex ? '♀' : '♂'}${lin}. Le jeu se reconnecte…`)
}
async function onBreedChange() {
  const breed = Number($('#memberBreed').value) || 1, sex = $('#memberSex').value === '1', lineage = Number($('#memberLineage').value) || 1
  if (member === 'self') {
    try { await setSelfBreed(breed, sex, lineage) } catch (e) { toast(e.message, true) }
  } else {
    const m = memberDef(member); m.breed = breed; m.sex = sex
    if (breed === 21) m.lineage = lineage; else delete m.lineage
    changed()
  }
  renderTeams(); renderMember(); refreshPreview()
}
$('#memberBreed').addEventListener('change', onBreedChange)
$('#memberSex').addEventListener('change', onBreedChange)
$('#memberLineage').addEventListener('change', onBreedChange)
$('#memberLevel').addEventListener('change', () => {
  const m = memberDef(member)
  m.level = Math.max(1, Math.min(200, Number($('#memberLevel').value) || 1))
  changed(); renderTeams(); refreshPreview()
})
for (const [id, v] of [['#scrollAll', 150], ['#scrollAll100', 100]])
  $(id).addEventListener('click', () => { const m = memberDef(member); for (const [k] of CARACS) m.scroll[k] = v; changed(); renderMember(); refreshPreview() })
$('#resetCaracs').addEventListener('click', () => { const m = memberDef(member); m.base = {}; m.scroll = {}; changed(); renderMember(); refreshPreview() })
async function refreshPreview() {
  if (member == null) return
  const m = memberDef(member)
  try {
    const p = await api('preview', { method: 'POST', body: { ...m, who: member === 'self' ? 'self' : 'ally' } })
    for (const [k] of CARACS) {
      const c = p.caracs[k]
      $('#tot-' + k).innerHTML = `${c.total}${c.items ? ` <small>(+${c.items})</small>` : ''}`
    }
    // objets non portés : contraintes d'équipement (niveau, doublon, condition)
    slotProblems = Object.fromEntries((p.problems || []).map(x => [x.pos, x.why]))
    renderSlots()
    const probs = (p.problems || []).map(x => `<li><b>${esc(x.name)}</b> n'est pas porté : ${esc(x.why)}</li>`).join('') + (p.caps || []).map(x => `<li>Plafond de l'équipement : <b>${x.max} ${esc(x.name)}</b> au plus (${x.lost} perdu${x.lost > 1 ? 's' : ''})</li>`).join('')
    $('#equipProblems').innerHTML = probs; $('#equipProblems').hidden = !probs
    const pts = $('#memberPoints')
    pts.textContent = `${p.points.used} / ${p.points.total} points`
    pts.classList.toggle('over', p.points.used > p.points.total)
    const el = [['neutral', 'Neutre'], ['earth', 'Terre'], ['fire', 'Feu'], ['water', 'Eau'], ['air', 'Air']]
    $('#summary').innerHTML = [['PV', p.life], ['PA', p.ap], ['PM', p.mp], ['Portée', p.range], ['Invocations', p.summons], ['Initiative', p.initiative],
      ['Puissance', p.power], ['Dommages', p.damages], ['Critique', p.crit], ['Soins', p.heal], ['Tacle', p.tackle], ['Fuite', p.evade]]
      .map(([n, v]) => `<div><b>${v}</b><span>${n}</span></div>`).join('') +
      `<div class="wide"><table class="res"><tr><td></td>${el.map(([, n]) => `<td>${n}</td>`).join('')}</tr>
        <tr><td>Rés. %</td>${el.map(([k]) => `<td>${p.res[k].pct}</td>`).join('')}</tr>
        <tr><td>Rés. fixes</td>${el.map(([k]) => `<td>${p.res[k].fixed}</td>`).join('')}</tr></table></div>`
  } catch (e) { $('#summary').innerHTML = `<p class="note">${esc(e.message)}</p>` }
}
const refreshPreviewSoon = debounce(refreshPreview, 250)

$('#addAlly').addEventListener('click', () => {
  const breed = Number($('#allyBreed').value) || 1
  const level = Math.max(1, Math.min(200, Number($('#allyLevel').value) || 1))
  const sex = $('#allySex').value === '1'
  const n = sc.allies.filter(a => a.breed === breed).length
  sc.allies.push({ name: breedName(breed) + (n ? ' ' + (n + 1) : ''), breed, sex, level, cell: null })
  armed = map ? { kind: 'ally', i: sc.allies.length - 1 } : null
  renderTeams(); draw(); changed(); updateHint()
  toast(map ? 'Allié ajouté : clique une case de la carte pour le placer.' : 'Allié ajouté.')
})
const AI_NAMES = [['', 'IA : auto (d\'après ses sorts)'], ['aggressive', 'IA : agressif'], ['tactical', 'IA : tactique (garde ses distances)'],
  ['support', 'IA : soutien'], ['runaway', 'IA : frappe puis fuit'], ['blocking', 'IA : bloqueur'], ['fixed', 'IA : immobile']]
// ------------------------------------------------------------------ retouches avant le combat (monstres, alliés, ton personnage)
// valeurs absolues qui remplacent celles du combattant au lancement ; champ vide = valeur normale
const EDIT_FIELDS = [['maxLife', 'PV max'], ['life', 'PV au départ'], ['ap', 'PA'], ['mp', 'PM'],
  ['res.neutral', 'Rés. Neutre %'], ['res.earth', 'Rés. Terre %'], ['res.fire', 'Rés. Feu %'], ['res.water', 'Rés. Eau %'], ['res.air', 'Rés. Air %'],
  ['carac.strength', 'Force'], ['carac.intelligence', 'Intelligence'], ['carac.chance', 'Chance'], ['carac.agility', 'Agilité'], ['carac.power', 'Puissance'], ['carac.damages', 'Dommages']]
const editCount = e => !e ? 0 : ['maxLife', 'life', 'ap', 'mp'].filter(k => e[k] != null).length + Object.keys(e.res || {}).length + Object.keys(e.carac || {}).length
const prepOpen = new Set()
function editBox(owner, key, hint = {}) {
  const d = document.createElement('details')
  d.className = 'prep-edit'
  d.open = prepOpen.has(key)
  d.addEventListener('toggle', () => { d.open ? prepOpen.add(key) : prepOpen.delete(key) })
  const n = editCount(owner.edit)
  d.innerHTML = `<summary>Retoucher avant le combat${n ? ` <b>(${n})</b>` : ''}</summary>
    <div class="pe-grid">${EDIT_FIELDS.map(([k, name]) => { const [g, s] = k.split('.'), v = s ? ((owner.edit || {})[g] || {})[s] : (owner.edit || {})[g]
      return `<label><span>${name}</span><input type="number" data-k="${k}" value="${v ?? ''}" placeholder="${hint[k] ?? 'normal'}"></label>` }).join('')}</div>
    <button class="ghost danger pe-clear" ${n ? '' : 'hidden'}>Effacer les retouches</button>`
  d.addEventListener('click', e => e.stopPropagation())
  d.addEventListener('keydown', e => e.stopPropagation())
  d.querySelectorAll('input').forEach(inp => inp.addEventListener('change', () => {
    const [g, s] = inp.dataset.k.split('.'), v = inp.value === '' ? null : Math.round(Number(inp.value))
    const e = owner.edit = owner.edit || {}
    if (s) { e[g] = e[g] || {}; if (v == null || !isFinite(v)) delete e[g][s]; else e[g][s] = v; if (!Object.keys(e[g]).length) delete e[g] }
    else if (v == null || !isFinite(v)) delete e[g]; else e[g] = v
    if (!editCount(e)) delete owner.edit
    const c = editCount(owner.edit)
    d.querySelector('summary').innerHTML = 'Retoucher avant le combat' + (c ? ` <b>(${c})</b>` : '')
    d.querySelector('.pe-clear').hidden = !c
    changed()
  }))
  d.querySelector('.pe-clear').addEventListener('click', () => { delete owner.edit; d.querySelectorAll('input').forEach(i => { i.value = '' }); d.querySelector('summary').textContent = 'Retoucher avant le combat'; d.querySelector('.pe-clear').hidden = true; changed() })
  return d
}
function renderRoster() {
  renderPrepOrder()
  const ul = $('#roster')
  ul.innerHTML = ''
  $('#rosterEmpty').hidden = sc.monsters.length > 0
  renderAchievements()
  $('#autoPlace').hidden = !sc.monsters.some(m => m.cell == null) && !sc.allies.some(a => a.cell == null)
  sc.monsters.forEach((m, i) => {
    const li = document.createElement('li')
    const isArmed = armed && armed.kind === 'monster' && armed.i === i
    const img = portraits[m.id] && portraits[m.id].naturalWidth ? `<img alt="" src="${m.image}">` : initials(m.name)
    li.innerHTML = `<div class="slot ${isArmed ? 'armed' : ''}" role="button" tabindex="0">
        <span class="token blue">${img}</span>
        <span class="who"><strong>${esc(m.name)}${originBadge(m.origin)}${statBadge(m.stats)}</strong>
          <small class="${m.cell == null ? 'todo' : ''}">${m.cell == null ? 'À placer' : 'Case ' + m.cell}</small>
          <span class="grades">${m.grades.map(g => `<button aria-pressed="${g.grade === m.grade}" data-g="${g.grade}" title="${g.life} PV, ${g.ap} PA, ${g.mp} PM">Niv. ${g.level}</button>`).join('')}<input class="lvl" type="number" min="1" max="325" placeholder="niv." value="${m.level || ''}" title="Niveau imposé (jusqu'à 325) : PV et caractéristiques ramenés au niveau, au prorata du grade choisi" aria-label="Niveau imposé de ${esc(m.name)}"></span>
          <select class="ai" aria-label="Comportement de ${esc(m.name)}">${AI_NAMES.map(([k, n]) => `<option value="${k}" ${k === (m.ai || '') ? 'selected' : ''}>${n}</option>`).join('')}</select>
        </span></div>
      <button class="remove" aria-label="Retirer ${esc(m.name)}">×</button>`
    const g = (m.grades || []).find(x => x.grade === m.grade) || {}
    const k = m.level && g.level ? m.level / g.level : 1
    li.querySelector('.who').append(editBox(m, 'm' + i + ':' + m.id, { maxLife: g.life ? Math.round(g.life * k) : undefined, life: 'plein', ap: g.ap, mp: g.mp }))
    const slot = li.querySelector('.slot')
    const arm = () => { armed = isArmed ? null : { kind: 'monster', i }; renderRoster(); updateHint() }
    slot.addEventListener('click', e => { if (!e.target.closest('.grades') && !e.target.closest('.ai') && !e.target.closest('.prep-edit')) arm() })
    slot.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); arm() } })
    const aiSel = li.querySelector('.ai')
    aiSel.addEventListener('click', e => e.stopPropagation())
    aiSel.addEventListener('change', () => { m.ai = aiSel.value || null; changed() })
    const lvl = li.querySelector('.lvl')
    lvl.addEventListener('click', e => e.stopPropagation())
    lvl.addEventListener('change', () => { const v = Math.round(Number(lvl.value)); m.level = v > 0 ? Math.min(325, v) : null; changed() })
    li.querySelectorAll('.grades button').forEach(b => b.addEventListener('click', () => { m.grade = Number(b.dataset.g); renderRoster(); changed(); updateHint() }))
    li.querySelector('.remove').addEventListener('click', () => {
      sc.monsters.splice(i, 1); orderRemove('m', i)
      if (armed && armed.kind === 'monster') armed = null
      renderRoster(); draw(); changed(); updateHint()
    })
    ul.append(li)
  })
}
$('#playerSlot').addEventListener('click', () => { armed = armed && armed.kind === 'player' ? null : { kind: 'player' }; renderTeams(); updateHint() })

const monsterResults = $('#monsterResults')
// logo des monstres qui ne viennent pas du jeu classique
const ORIGINS = { dedale: ['◆', 'Dédale', 'Monstre du Dédale : mécaniques non prises en charge pour l\'instant'], raid: ['⚔', 'Raid', 'Monstre de raid'],
  ascension: ['▲', 'Ascension', 'Monstre de l\'île de l\'Ascension'], taniere: ['⌂', 'Tanière', 'Boss de tanière'], test: ['✎', 'Test', 'Monstre de test du jeu'] }
const STAT_NOTES = { niveau: 'Caractéristiques d\'une version d\'un autre niveau, ramenées à ce niveau', estimee: 'Caractéristiques estimées d\'après le niveau : pas de valeur connue pour ce monstre', papycha: 'Caractéristiques recalées sur les dégâts « environ N » des fiches Papycha (approximatif)' }
const statBadge = s => STAT_NOTES[s] ? `<span class="origin origin-test" title="${esc(STAT_NOTES[s])}">≈ stats</span>` : ''
const originBadge = o => { const x = ORIGINS[o]; return x ? `<span class="origin origin-${o}" title="${esc(x[2])}">${x[0]} ${x[1]}</span>` : '' }
async function searchMonsters(q) {
  if (!q || q.length < 2) { monsterResults.hidden = true; return }
  try {
    const list = await api('monsters?q=' + encodeURIComponent(q))
    monsterResults.innerHTML = ''
    monsterResults.hidden = false
    if (!list.length) { monsterResults.innerHTML = '<li class="empty">Aucun monstre ne porte ce nom.</li>'; return }
    for (const m of list) {
      const lv = m.grades.map(g => g.level)
      const li = document.createElement('li')
      li.innerHTML = `<button><img alt="" loading="lazy" src="${m.image}" onerror="this.style.visibility='hidden'"><span><strong>${esc(m.name)}${originBadge(m.origin)}${statBadge(m.stats)}</strong><small>Niv. ${Math.min(...lv)}${lv.length > 1 ? ' à ' + Math.max(...lv) : ''}${m.race ? ', ' + esc(m.race) : ''}</small></span></button>`
      li.querySelector('button').addEventListener('click', () => addMonster(m))
      monsterResults.append(li)
    }
  } catch (e) { toast(e.message, true) }
}
$('#monsterSearch').addEventListener('input', debounce(e => searchMonsters(e.target.value.trim()), 220))
$('#monsterSearch').addEventListener('keydown', e => { if (e.key === 'Escape') { e.target.value = ''; monsterResults.hidden = true } })
function addMonster(m) {
  sc.monsters.push({ id: m.id, name: m.name, image: m.image, grades: m.grades, grade: (m.boss ? m.grades[0] : m.grades[m.grades.length - 1]).grade, cell: null }) // boss au grade 1, comme les préconfigurations
  portrait(m)
  armed = map ? { kind: 'monster', i: sc.monsters.length - 1 } : null
  renderRoster(); changed(); updateHint()
  toast(map ? `${m.name} ajouté : clique une case de la carte pour le placer.` : `${m.name} ajouté.`)
}
// ---- parcourir le bestiaire : familles avec images et filtres, puis les monstres d'une famille (même fenêtre que l'Ascension)
let bestiary = null
const drawBoard = () => draw() // dessin de la carte (le nom draw est repris localement plus bas)
const bestState = { q: '', zone: '', origin: 'classique', min: '', max: '', boss: false, summons: false, sort: 'name' }
async function openBestiary() {
  if (!bestiary) {
    toast('Chargement du bestiaire…')
    try { bestiary = await api('bestiaire') } catch (err) { toast(err.message, true); return }
  }
  const zones = [...new Map(bestiary.map(f => [f.zoneId, f.zone])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'fr'))
  const st = bestState
  const ui = openModal('Bestiaire : familles de monstres', {
    tools: `<input type="search" placeholder="Famille ou monstre : Bouftou, Kwak, Tofu…" aria-label="Chercher" value="${esc(st.q)}">
      <select class="zone" aria-label="Zone"><option value="">Toutes les zones</option>${zones.map(([id, n]) => `<option value="${id}" ${String(id) === st.zone ? 'selected' : ''}>${esc(n.replace(/^Créatures (de la |de l'|des |du |de )?/, ''))}</option>`).join('')}</select>
      <select class="origin" aria-label="Origine">${[['classique', 'Jeu classique'], ['', 'Toutes origines'], ['ascension', 'Ascension'], ['raid', 'Raids'], ['dedale', 'Dédale']].map(([k, n]) => `<option value="${k}" ${k === st.origin ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <label>niv. <input type="number" class="min" min="1" max="1000" placeholder="min" value="${esc(st.min)}" style="width:4.5em"></label>
      <label>à <input type="number" class="max" min="1" max="1000" placeholder="max" value="${esc(st.max)}" style="width:4.5em"></label>
      <select class="sort" aria-label="Tri"><option value="name">Nom</option><option value="level">Niveau</option><option value="count">Nombre de monstres</option></select>
      <label><input type="checkbox" class="boss" ${st.boss ? 'checked' : ''}> avec boss</label>
      <label><input type="checkbox" class="summons" ${st.summons ? 'checked' : ''}> invocations</label>
      <span class="count"></span>`,
    foot: `<button class="ghost cancel">Fermer</button>`,
  })
  const el = k => ui.tools.querySelector(k)
  el('.sort').value = st.sort
  const read = () => Object.assign(st, { q: el('input[type=search]').value, zone: el('.zone').value, origin: el('.origin').value,
    min: el('.min').value, max: el('.max').value, boss: el('.boss').checked, summons: el('.summons').checked, sort: el('.sort').value })
  const drawFamilies = () => {
    read()
    const n = norm(st.q), lo = Number(st.min) || 0, hi = Number(st.max) || 9999
    let list = bestiary.filter(f => (!n || norm(f.name).includes(n) || f.monsters.some(m => norm(m.name).includes(n))) &&
      (st.summons || !/^invocation/i.test(f.name)) && (!st.zone || f.zoneId === Number(st.zone)) && (!st.origin || f.origins.includes(st.origin)) && (!st.boss || f.bosses.length) &&
      f.monsters.some(m => m.level >= lo && m.level <= hi))
    if (st.sort === 'level') list.sort((a, b) => a.max - b.max)
    if (st.sort === 'count') list.sort((a, b) => b.monsters.length - a.monsters.length)
    el('.count').textContent = `${list.length} famille(s)`
    ui.body.innerHTML = list.length ? `<div class="pick-grid">${list.map(f => `<button class="pick" data-id="${f.id}" title="${esc(f.monsters.map(m => m.name).join(', '))}">
      <span class="pics">${f.images.map(ascImg).join('')}</span><strong>${esc(f.name)}</strong><small>${esc(f.zone)}</small>
      <small>niv. ${f.min}–${f.max} · ${f.monsters.length} monstre(s)${f.bosses.length ? ' · boss : ' + esc(f.bosses.slice(0, 3).join(', ')) + (f.bosses.length > 3 ? '…' : '') : ''}</small></button>`).join('')}</div>`
      : '<p class="pick-empty">Aucune famille ne correspond.</p>'
    ui.body.querySelectorAll('.pick').forEach(b => b.addEventListener('click', () => drawFamily(bestiary.find(f => f.id === Number(b.dataset.id)))))
    ui.body.scrollTop = 0
  }
  const drawFamily = async fam => {
    let list
    try { list = await api('bestiaire/' + fam.id) } catch (err) { toast(err.message, true); return }
    const n = norm(st.q), lo = Number(st.min) || 0, hi = Number(st.max) || 9999
    const keep = m => (!st.origin || (m.origin || 'classique') === st.origin)
    const shown = list.filter(keep), hidden = list.length - shown.length
    const paint = () => {
      el('.count').textContent = `${fam.name} : ${shown.length} monstre(s)`
      ui.body.innerHTML = `<p class="pick-section"><button class="ghost back">← Familles</button> ${esc(fam.name)} · ${esc(fam.zone)}${hidden ? ` · ${hidden} monstre(s) d'une autre origine masqué(s)` : ''}</p>
        <div class="pick-grid">${shown.map(m => {
          const lv = m.grades.map(g => g.level), k = sc.monsters.filter(x => x.id === m.id).length
          const fit = lv.some(l => l >= lo && l <= hi) && (!n || norm(m.name).includes(n) || norm(fam.name).includes(n))
          return `<div class="pick mon" aria-pressed="${k > 0}" style="${fit ? '' : 'opacity:.55'}" title="${esc(m.grades.map(g => `niv. ${g.level} : ${g.life} PV, ${g.ap} PA, ${g.mp} PM`).join('\n'))}">
            <span class="pics">${ascImg(m.image)}</span><strong>${esc(m.name)}</strong>
            <small>niv. ${Math.min(...lv)}${lv.length > 1 ? '–' + Math.max(...lv) : ''}${m.boss ? ' · boss' : ''} ${originBadge(m.origin)}${statBadge(m.stats)}</small>
            <span class="qty"><button class="ghost" data-del="${m.id}" aria-label="Retirer ${esc(m.name)}" ${k ? '' : 'disabled'}>−</button>${k}<button class="ghost" data-add="${m.id}" aria-label="Ajouter ${esc(m.name)}">+</button></span></div>`
        }).join('')}</div>`
      ui.body.querySelector('.back').addEventListener('click', drawFamilies)
      ui.body.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => { addMonster(shown.find(m => m.id === Number(b.dataset.add))); paint() }))
      ui.body.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => {
        const i = sc.monsters.map(x => x.id).lastIndexOf(Number(b.dataset.del))
        if (i >= 0) { sc.monsters.splice(i, 1); orderRemove('m', i); armed = null; renderRoster(); drawBoard(); changed(); updateHint() }
        paint()
      }))
    }
    paint()
    ui.body.scrollTop = 0
  }
  el('input[type=search]').addEventListener('input', debounce(drawFamilies, 150))
  ;['.zone', '.origin', '.min', '.max', '.sort', '.boss', '.summons'].forEach(k => el(k).addEventListener(k === '.min' || k === '.max' ? 'input' : 'change', drawFamilies))
  ui.foot.querySelector('.cancel').addEventListener('click', () => closeModal())
  drawFamilies()
}
$('#browseMonsters').addEventListener('click', openBestiary)
$('#orderReset').addEventListener('click', () => { sc.order = null; changed(); drawPrepOrder() })
$('#autoPlace').addEventListener('click', () => {
  if (!map) return toast('Choisis d\'abord une carte.', true)
  const red = (map.red || []).filter(walk), blue = (map.blue || []).filter(walk)
  // comme en jeu : ton équipe sur les cases rouges, les monstres au hasard sur les cases bleues
  if (red.length && !sc.playerCells.length) { const c = red.find(c => !occupant(c)); if (c != null) sc.playerCells = [c] }
  for (const a of sc.allies.filter(a => a.cell == null)) { const c = red.find(c => !occupant(c)); if (c != null) a.cell = c }
  for (const m of shuffle(sc.monsters.filter(m => m.cell == null))) { const c = shuffle(blue.filter(c => !occupant(c)))[0]; if (c != null) m.cell = c }
  const from = sc.playerCells[0]
  if (from != null) for (const a of sc.allies.filter(a => a.cell == null)) {
    const near = []
    for (let c = 0; c < 560; c++) if (walk(c) && !occupant(c)) near.push(c)
    near.sort((x, y) => dist(x, from) - dist(y, from))
    if (near[0] != null) a.cell = near[0]
  }
  const free = []
  for (let c = 0; c < 560; c++) if (walk(c) && !occupant(c)) free.push(c)
  // les adversaires se placent face à toi, à distance de combat (6 à 9 cases), groupés
  free.sort((a, b) => from == null ? 0 : Math.abs(dist(a, from) - 7) - Math.abs(dist(b, from) - 7))
  let anchor = null
  for (const m of sc.monsters.filter(m => m.cell == null)) {
    const pick = anchor == null ? free[0] : free.filter(c => !occupant(c)).sort((a, b) => dist(a, anchor) - dist(b, anchor))[0]
    if (pick == null) break
    m.cell = pick; anchor = anchor ?? pick
    free.splice(free.indexOf(pick), 1)
  }
  armed = null
  renderTeams(); draw(); changed(); updateHint()
})

// ------------------------------------------------------------------ préconfigurations de donjon
// salle du boss et monstres présents ; tout reste modifiable ensuite
const presetList = $('#presetResults')
// catégories de préconfiguration, dans l'ordre des filtres ; « tout » montre l'ensemble
const PRESET_KINDS = [['tout', 'Tout'], ['donjon', 'Donjons'], ['taniere', 'Tanières'], ['raid', 'Raids'], ['ascension', 'Ascension'], ['dedale', 'Dédale']]
let presetKind = 'tout', presetCache = []
async function searchPresets(q) {
  try {
    presetCache = await api('presets?q=' + encodeURIComponent(q || ''))
    renderPresets()
  } catch (e) { toast(e.message, true) }
}
function renderPresets() {
  {
    const all = presetCache
    presetList.innerHTML = ''
    presetList.hidden = false
    const count = k => k === 'tout' ? all.length : all.filter(p => p.kind === k).length
    if (presetKind !== 'tout' && !count(presetKind)) presetKind = 'tout'
    // filtres : seules les catégories présentes dans la recherche
    const bar = document.createElement('li')
    bar.className = 'preset-kinds'
    bar.innerHTML = PRESET_KINDS.filter(([k]) => count(k)).map(([k, label]) => `<button type="button" data-kind="${k}" class="${k === presetKind ? 'on' : ''}">${k !== 'tout' && k !== 'donjon' ? originBadge(k).replace(/<span class="origin /, '<span class="origin chip ') : ''}${k === 'tout' || k === 'donjon' ? label : ''} <small>${count(k)}</small></button>`).join('')
    bar.querySelectorAll('button').forEach(b => b.addEventListener('click', () => { presetKind = b.dataset.kind; renderPresets() }))
    if (all.length) presetList.append(bar)
    const list = all.filter(p => presetKind === 'tout' || p.kind === presetKind)
    if (!list.length) { presetList.insertAdjacentHTML('beforeend', '<li class="empty">Aucun donjon ne correspond.</li>'); return }
    for (const p of list) {
      const li = document.createElement('li')
      const boss = p.monsters.find(m => m.boss) || p.monsters[0]
      const names = p.monsters.map(m => m.name)
      li.innerHTML = `<button title="${p.source === 'données' ? 'Salle absente de Papycha : compagnons estimés selon les monstres du donjon' : p.source === 'vérifié' ? 'Salle corrigée d\'après tes tests en jeu' : 'Salle du boss d\'après Papycha'}"><img alt="" loading="lazy" src="${boss ? boss.image : ''}" onerror="this.style.visibility='hidden'"><span><strong>${esc(p.name)}${p.kind !== 'donjon' ? originBadge(p.kind) : ''}</strong><small>Niv. ${p.level}${p.source === 'données' ? ', compagnons estimés' : ''}</small><small>${esc(names.join(', '))}</small></span></button>`
      li.querySelector('button').addEventListener('click', () => applyPreset(p))
      presetList.append(li)
    }
  }
}
$('#presetSearch').addEventListener('focus', e => { if (presetList.hidden) searchPresets(e.target.value.trim()) })
$('#presetSearch').addEventListener('input', debounce(e => searchPresets(e.target.value.trim()), 220))
$('#presetSearch').addEventListener('keydown', e => { if (e.key === 'Escape') { e.target.value = ''; presetList.hidden = true } })
// un clic ailleurs referme la liste sans rien choisir
document.addEventListener('mousedown', e => { if (!presetList.hidden && !e.target.closest('#presetResults, #presetSearch')) presetList.hidden = true })
async function applyPreset(p) {
  await selectMap(p.mapId)
  if (sc.mapId !== p.mapId) return
  sc.monsters = p.monsters.map(m => ({ id: m.id, name: m.name, image: m.image, grades: m.grades, origin: m.origin, stats: m.stats,
    // boss au grade 1 (PV du jeu : Comte Harebourg 13 000, d'après l'utilisateur), les autres au grade max ; Ascension : grade max (niveau imposé)
    grade: (m.boss && !p.ascension ? m.grades[0] : m.grades[m.grades.length - 1]).grade, cell: null, ai: null, level: m.level || null }))
  sc.monsters.forEach(portrait)
  sc.order = null // nouvelle salle : ordre d'initiative
  sc.name = p.name; nameInput.value = p.name; sc.achievements = []
  // étage de l'Ascension : défis de la rotation (ceux que le labo suit) et données du score
  sc.ascension = p.ascension || null
  if (p.ascension) { sc.challenges = p.ascension.challenges.filter(c => c.id).map(c => c.id).slice(0, 6); renderChallenges() }
  // ton personnage d'un côté de la salle, la salle du boss en face
  const red = (map.red || []).filter(walk)
  if (!sc.playerCells.length && red.length) sc.playerCells = [red[0]]
  if (!sc.playerCells.length) {
    const cells = []
    for (let c = 0; c < 560; c++) if (walk(c)) cells.push(c)
    if (cells.length) sc.playerCells = [cells[Math.floor(cells.length * 0.85)]]
  }
  presetList.hidden = true
  $('#autoPlace').click()
  toast(`${p.name} : carte et ${p.monsters.length} monstre(s) en place. Tout reste modifiable.`)
}

// ------------------------------------------------------------------ Ascension
// La rotation se renseigne à la souris (famille par palier, défis et monstres par étage) ; elle est enregistrée en texte
// (save/labo/_ascension.json), que l'on peut aussi copier ou coller. Un étage se prépare ensuite comme une préconfiguration.
let asc = null, ascMode = store.get('labo:ascMode') || 'classique', families = null, rot = null
const norm = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const ascImg = src => `<img alt="" src="${esc(src)}" loading="lazy" onerror="this.style.visibility='hidden'">`
async function loadAscension() {
  try { asc = await api('ascension') } catch (err) { toast(err.message, true); return }
  rot = fromAsc(asc)
  $('#ascText').value = asc.text
  $('#ascName').value = rot.title
  renderAscension()
  if (!families) api('ascension/familles').then(l => { families = l; renderAscension() }).catch(err => toast(err.message, true))
}
// modèle éditable : famille par palier (numéro des données, 1 à 36), défis et monstres par étage
function fromAsc(a) {
  const r = { title: a.title || '', fam: {}, fl: {} }
  for (const f of a.floors) {
    if (f.family) r.fam[f.palier] = f.family
    if (f.challenges.length || f.monsterIds) r.fl[f.floor] = { ch: f.challenges.map(c => c.name), mon: f.monsterIds || [] }
  }
  return r
}
const famName = id => { const f = families && families.find(x => x.id === id); return f ? f.name : (Object.values(rot.fam).find(x => x.id === id) || {}).name || '' }
const monInfo = id => { for (const f of families || []) { const m = f.monsters.find(x => x.id === id); if (m) return m } return (monCache[id] || { id, name: '#' + id }) }
const monCache = {}
// texte de la rotation : lisible, avec les identifiants (#) pour lever les homonymes
function toText(r) {
  const out = [`# ${r.title || 'Rotation'}`]
  for (const [mode, lo, hi] of [['Classique', 1, 18], ['Cauchemar', 19, 36]]) {
    const pals = Object.keys(r.fam).map(Number).filter(p => p >= lo && p <= hi)
    const fls = asc.floors.filter(f => f.palier >= lo && f.palier <= hi && r.fl[f.floor] && (r.fl[f.floor].ch.length || r.fl[f.floor].mon.length))
    if (!pals.length && !fls.length) continue
    out.push(`[${mode}]`)
    for (const p of pals.sort((a, b) => a - b)) out.push(`P${p - lo + 1} = ${r.fam[p].name} #${r.fam[p].id}`)
    for (const f of fls) {
      const x = r.fl[f.floor], counts = new Map()
      for (const id of x.mon) counts.set(id, (counts.get(id) || 0) + 1)
      const mons = [...counts].map(([id, n]) => `${monInfo(id).name} #${id}${n > 1 ? ' x' + n : ''}`).join(', ')
      out.push(`E${f.floor} = ${x.ch.join(', ')}${mons ? ' / ' + mons : ''}`)
    }
  }
  return out.join('\n')
}
async function saveRot(msg) {
  const text = toText(rot)
  try { asc = await api('ascension', { method: 'POST', body: { text } }) } catch (err) { toast(err.message, true); return }
  rot = fromAsc(asc); $('#ascText').value = asc.text
  renderAscension()
  if (asc.warnings.length) toast(`Enregistré, mais ${asc.warnings.length} point(s) à revoir dans le texte.`, true)
  else if (msg) toast(msg)
}
function renderAscension() {
  if (!asc || !rot) return
  $$('.asc-modes button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.mode === ascMode)))
  const filled = Object.keys(rot.fam).length + Object.keys(rot.fl).length
  $('#ascTitle').textContent = filled ? '' : 'Choisis la famille de chaque palier, puis les défis de chaque étage.'
  $('#ascTitle').hidden = !!filled
  const cur = sc.ascension && sc.ascension.floor, chByName = new Map(asc.challenges.map(c => [c.name, c]))
  const floors = asc.floors.filter(f => f.mode === ascMode), pals = [...new Set(floors.map(f => f.palier))]
  $('#ascFloors').innerHTML = pals.map(p => {
    const fam = rot.fam[p], info = fam && families && families.find(x => x.id === fam.id), num = p > 18 ? p - 18 : p
    const pf = floors.filter(f => f.palier === p), special = pf.length === 1
    const pics = info ? info.images.map(ascImg).join('') : '<i class="none">?</i>'
    const sub = fam ? `${esc(fam.name)}${info ? ` · niv. ${info.min}–${info.max}` : ''}` : special ? 'boss spécial : choisis les monstres de l\'étage' : 'choisir la famille'
    return `<li class="asc-pal"><button class="asc-fam" data-pal="${p}"><span class="pics">${pics}</span>
        <span><strong>Palier ${num}${special ? ' · boss' : ''}</strong><small>${sub}</small></span></button>
      <ol>${pf.map(f => {
        const x = rot.fl[f.floor] || { ch: [], mon: [] }
        const chips = x.ch.map(n => { const c = chByName.get(n) || { name: n }; return c.icon ? `<span title="${esc(c.name)}${c.id ? '' : ' (non suivi)'}">${ascImg(c.icon)}</span>` : `<span class="txt">${esc(c.name)}</span>` }).join('')
        const off = x.ch.filter(n => !(chByName.get(n) || {}).id).length
        const mons = x.mon.length ? `${x.mon.length} monstre(s) choisi(s)` : fam ? `monstres tirés dans la famille${f.boss === 'famille' ? ', boss compris' : ''}` : '<span class="todo">monstres à choisir</span>'
        const ready = x.mon.length || fam
        return `<li class="fl ${cur === f.floor ? 'cur' : ''}">
          <span class="n">É${f.floor}<small>niv. ${f.level}</small></span>
          <span class="what"><button class="chips" data-ch="${f.floor}" title="Choisir les défis">${chips || '<span class="todo">+ défis</span>'}${off ? ` <span class="warn" title="${off} défi(s) non suivi(s) par le labo">⚠</span>` : ''}</button>
            <button class="mons" data-mon="${f.floor}">${mons} ▸</button>
            <button class="mons" data-arena="${f.floor}">${(asc.arenas || {})[f.floor] ? 'arène choisie' : 'arène à choisir'} ▸</button></span>
          <button class="ghost" data-floor="${f.floor}" ${ready ? '' : 'disabled'}>Préparer</button></li>`
      }).join('')}</ol></li>`
  }).join('')
  $$('#ascFloors [data-pal]').forEach(b => b.addEventListener('click', () => pickFamily(Number(b.dataset.pal))))
  $$('#ascFloors [data-ch]').forEach(b => b.addEventListener('click', () => pickChallenges(Number(b.dataset.ch))))
  $$('#ascFloors [data-mon]').forEach(b => b.addEventListener('click', () => pickMonsters(Number(b.dataset.mon))))
  $$('#ascFloors [data-arena]').forEach(b => b.addEventListener('click', () => pickArena(Number(b.dataset.arena))))
  $$('#ascFloors button[data-floor]').forEach(b => b.addEventListener('click', () => prepareFloor(Number(b.dataset.floor))))
  $('#ascKeep').hidden = !cur
  if (cur) $('#ascKeep').textContent = `Garder cette disposition pour l'étage ${cur}`
  $('#ascWarn').innerHTML = asc.warnings.map(w => `<li>${esc(w)}</li>`).join('')
  $('#ascChList').innerHTML = asc.challenges.map(c => `<span title="${esc(c.desc)}">${esc(c.name)} (${c.points})${c.id ? '' : ' ⚠'}</span>`).join(' · ') +
    '<br>⚠ : défi que le labo ne suit pas (il reste affiché, sans réussite ni échec en combat).'
}

// ---- fenêtre de choix
const modal = $('#ascModal')
let modalClose = null
function openModal(title, { tools = '', foot = '', onClose } = {}) {
  $('#ascModalTitle').textContent = title
  modal.querySelector('.modal-tools').innerHTML = tools
  modal.querySelector('.modal-tools').hidden = !tools
  modal.querySelector('.modal-foot').innerHTML = foot
  modal.hidden = false
  modalClose = onClose || null
  const first = modal.querySelector('.modal-tools input'); if (first) setTimeout(() => first.focus(), 0)
  return { body: modal.querySelector('.modal-body'), tools: modal.querySelector('.modal-tools'), foot: modal.querySelector('.modal-foot') }
}
function closeModal(save) { if (modal.hidden) return; modal.hidden = true; const f = modalClose; modalClose = null; if (f) f(save) }
modal.querySelector('.modal-close').addEventListener('click', () => closeModal(false))
modal.addEventListener('mousedown', e => { if (e.target === modal) closeModal(false) })
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !modal.hidden) { e.stopPropagation(); closeModal(false) } }, true)

// famille d'un palier : images, recherche, zone, niveau, boss
function pickFamily(p) {
  if (!families) { toast('Liste des familles en cours de chargement…'); return }
  const num = p > 18 ? p - 18 : p, used = new Map(Object.entries(rot.fam).map(([q, f]) => [f.id, Number(q)]))
  const zones = [...new Map(families.map(f => [f.zoneId, f.zone])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'fr'))
  const ui = openModal(`Palier ${num} (${p > 18 ? 'Cauchemar' : 'Classique'}) : famille de monstres`, {
    tools: `<input type="search" placeholder="Bouftous, Larves, Kwak…" aria-label="Chercher une famille">
      <select class="zone" aria-label="Zone"><option value="">Toutes les zones</option>${zones.map(([id, n]) => `<option value="${id}">${esc(n.replace(/^Créatures (de la |de l'|des |du |de )?/, ''))}</option>`).join('')}</select>
      <select class="sort" aria-label="Tri"><option value="name">Nom</option><option value="level">Niveau</option><option value="count">Nombre de monstres</option></select>
      <label><input type="checkbox" class="boss"> avec boss</label>
      <label><input type="checkbox" class="free"> pas encore utilisées</label>
      <span class="count"></span>`,
    foot: `<button class="ghost left clear">Aucune famille</button><button class="ghost cancel">Annuler</button>`,
  })
  const q = ui.tools.querySelector('input[type=search]'), zone = ui.tools.querySelector('.zone'), sort = ui.tools.querySelector('.sort')
  const boss = ui.tools.querySelector('.boss'), free = ui.tools.querySelector('.free')
  const draw = () => {
    const n = norm(q.value)
    let list = families.filter(f => (!n || norm(f.name).includes(n) || f.monsters.some(m => norm(m.name).includes(n))) &&
      (!zone.value || f.zoneId === Number(zone.value)) && (!boss.checked || f.bosses.length) && (!free.checked || !used.has(f.id) || used.get(f.id) === p))
    if (sort.value === 'level') list.sort((a, b) => a.max - b.max)
    if (sort.value === 'count') list.sort((a, b) => b.count - a.count)
    ui.tools.querySelector('.count').textContent = `${list.length} famille(s)`
    ui.body.innerHTML = list.length ? `<div class="pick-grid">${list.map(f => {
      const at = used.get(f.id), mine = at === p
      return `<button class="pick" data-id="${f.id}" aria-pressed="${mine}" title="${esc(f.monsters.map(m => m.name).join(', '))}">
        <span class="pics">${f.images.map(ascImg).join('')}</span><strong>${esc(f.name)}</strong>
        <small>${esc(f.zone)}</small><small>niv. ${f.min}–${f.max} · ${f.count} monstre(s)${f.bosses.length ? ' · boss : ' + esc(f.bosses.join(', ')) : ''}</small>
        ${at ? `<span class="tag ${mine ? 'on' : ''}">P${at > 18 ? at - 18 : at}</span>` : ''}</button>`
    }).join('')}</div>` : '<p class="pick-empty">Aucune famille ne correspond.</p>'
    ui.body.querySelectorAll('.pick').forEach(b => b.addEventListener('click', () => {
      const f = families.find(x => x.id === Number(b.dataset.id))
      rot.fam[p] = { id: f.id, name: f.name }
      closeModal(); saveRot(`Palier ${num} : ${f.name}.`)
    }))
  }
  ;[q, zone, sort, boss, free].forEach(el => el.addEventListener(el === q ? 'input' : 'change', draw))
  ui.foot.querySelector('.clear').addEventListener('click', () => { delete rot.fam[p]; closeModal(); saveRot(`Palier ${num} : famille retirée.`) })
  ui.foot.querySelector('.cancel').addEventListener('click', () => closeModal())
  draw()
}

// défis d'un étage : 5 au plus, icônes, recherche, suivis ou non
function pickChallenges(n) {
  const x = rot.fl[n] || { ch: [], mon: [] }, sel = [...x.ch]
  const fl = asc.floors.find(f => f.floor === n), same = asc.floors.filter(f => f.palier === fl.palier && f.floor !== n)
  const ui = openModal(`Étage ${n} : défis`, {
    tools: `<input type="search" placeholder="Chercher un défi" aria-label="Chercher un défi">
      <label><input type="checkbox" class="tracked"> suivis par le labo seulement</label><span class="count"></span>`,
    foot: `<button class="ghost left none">Aucun défi</button>${same.length ? `<button class="ghost copy">Valider pour tout le palier (É${[n, ...same.map(f => f.floor)].sort((a, b) => a - b).join(', É')})</button>` : ''}<button class="ghost cancel">Annuler</button><button class="launch ok">Valider</button>`,
  })
  const q = ui.tools.querySelector('input[type=search]'), tracked = ui.tools.querySelector('.tracked')
  const draw = () => {
    const s = norm(q.value)
    const list = asc.challenges.filter(c => (!s || norm(c.name).includes(s) || norm(c.desc).includes(s)) && (!tracked.checked || c.id))
    ui.tools.querySelector('.count').textContent = `${sel.length} / 5 choisi(s)`
    ui.body.innerHTML = `<div class="pick-grid">${list.map(c => `<button class="pick ch" data-name="${esc(c.name)}" aria-pressed="${sel.includes(c.name)}" title="${esc(c.desc)}">
      ${c.icon ? ascImg(c.icon) : ''}<div><strong>${esc(c.name)}</strong><small style="display:block">${c.points} pts${c.id ? '' : ' · ⚠ non suivi'}</small>
      <small style="display:block">${esc(c.desc.split('\n')[0].slice(0, 90))}</small></div>${sel.includes(c.name) ? `<span class="tag on">${sel.indexOf(c.name) + 1}</span>` : ''}</button>`).join('')}</div>`
    ui.body.querySelectorAll('.pick').forEach(b => b.addEventListener('click', () => {
      const name = b.dataset.name, i = sel.indexOf(name)
      if (i >= 0) sel.splice(i, 1)
      else if (sel.length >= 5) { toast('5 défis au plus par étage.', true); return }
      else sel.push(name)
      draw()
    }))
  }
  const apply = floors => { for (const f of floors) { const y = rot.fl[f] || { ch: [], mon: [] }; y.ch = [...sel]; rot.fl[f] = y } closeModal(); saveRot(`Défis enregistrés (${floors.map(f => 'É' + f).join(', ')}).`) }
  q.addEventListener('input', draw); tracked.addEventListener('change', draw)
  ui.foot.querySelector('.ok').addEventListener('click', () => apply([n]))
  ui.foot.querySelector('.none').addEventListener('click', () => { sel.length = 0; apply([n]) })
  if (same.length) ui.foot.querySelector('.copy').addEventListener('click', () => apply([n, ...same.map(f => f.floor)]))
  ui.foot.querySelector('.cancel').addEventListener('click', () => closeModal())
  draw()
}

// monstres exacts d'un étage (sinon tirés dans la famille) : ceux de la famille en premier, recherche dans tout le bestiaire
function pickMonsters(n) {
  const x = rot.fl[n] || { ch: [], mon: [] }, sel = [...x.mon]
  const fl = asc.floors.find(f => f.floor === n), fam = rot.fam[fl.palier], info = fam && families && families.find(f => f.id === fam.id)
  const ui = openModal(`Étage ${n} : monstres`, {
    tools: `<input type="search" placeholder="Chercher un monstre dans tout le bestiaire" aria-label="Chercher un monstre"><span class="count"></span>`,
    foot: `<button class="ghost left rand">${fam ? 'Tirer dans la famille' : 'Vider'}</button><button class="ghost cancel">Annuler</button><button class="launch ok">Valider</button>`,
  })
  const q = ui.tools.querySelector('input[type=search]')
  let found = []
  const card = m => {
    const k = sel.filter(id => id === m.id).length
    return `<div class="pick mon" aria-pressed="${k > 0}"><span class="pics">${ascImg(m.image)}</span><strong>${esc(m.name)}</strong>
      <small>niv. ${m.level}${m.boss ? ' · boss' : ''}</small><span class="qty"><button class="ghost" data-del="${m.id}" aria-label="Retirer">−</button>${k}<button class="ghost" data-add="${m.id}" aria-label="Ajouter">+</button></span></div>`
  }
  const draw = () => {
    ui.tools.querySelector('.count').textContent = `${sel.length} / 8`
    const picked = [...new Set(sel)].map(monInfo)
    ui.body.innerHTML = (picked.length ? `<p class="pick-section">Choisis</p><div class="pick-grid">${picked.map(card).join('')}</div>` :
        `<p class="pick-section">${fam ? 'Aucun monstre choisi : le labo en tire 4 ou 5 dans la famille.' : 'Aucun monstre choisi.'}</p>`) +
      (info ? `<p class="pick-section">Famille : ${esc(info.name)}</p><div class="pick-grid">${info.monsters.filter(m => !sel.includes(m.id)).map(card).join('')}</div>` : '') +
      (found.length ? `<p class="pick-section">Recherche</p><div class="pick-grid">${found.filter(m => !sel.includes(m.id)).map(card).join('')}</div>` : '')
    ui.body.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => { if (sel.length >= 8) return toast('8 monstres au plus.', true); sel.push(Number(b.dataset.add)); draw() }))
    ui.body.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => { const i = sel.lastIndexOf(Number(b.dataset.del)); if (i >= 0) sel.splice(i, 1); draw() }))
  }
  q.addEventListener('input', debounce(async () => {
    const s = q.value.trim()
    if (s.length < 2) { found = []; draw(); return }
    try {
      found = (await api('monsters?q=' + encodeURIComponent(s))).map(m => ({ id: m.id, name: m.name, boss: m.boss, image: m.image, level: m.grades[m.grades.length - 1].level }))
      for (const m of found) monCache[m.id] = m
    } catch (err) { toast(err.message, true) }
    draw()
  }, 250))
  const apply = () => { const y = rot.fl[n] || { ch: [], mon: [] }; y.mon = [...sel]; rot.fl[n] = y; closeModal(); saveRot(`Étage ${n} : ${sel.length ? sel.length + ' monstre(s)' : 'monstres tirés dans la famille'}.`) }
  ui.foot.querySelector('.ok').addEventListener('click', apply)
  ui.foot.querySelector('.rand').addEventListener('click', () => { sel.length = 0; apply() })
  ui.foot.querySelector('.cancel').addEventListener('click', () => closeModal())
  draw()
}

// arène d'un étage : les données ne la donnent pas, on la reconnaît à l'œil parmi les cartes de la tour
let arenas = null
// plan en losanges (14 colonnes, 40 rangées décalées) d'après les cases : rouge, bleue, libre, obstacle, trou
function drawPlan(cv) {
  const g = cv.getContext('2d'), plan = cv.dataset.plan, w = 16, h = 6, css = getComputedStyle(document.body)
  const col = { r: '#d9534f', b: '#4a8fe0', '.': css.getPropertyValue('--muted').trim() || '#888', o: css.getPropertyValue('--text').trim() || '#eee' }
  g.clearRect(0, 0, cv.width, cv.height)
  for (let i = 0; i < plan.length; i++) {
    const k = plan[i]
    if (k === 'h') continue
    const row = Math.floor(i / 14), x = (i % 14) * w + (row % 2) * w / 2 + w / 2, y = row * h / 2 + h / 2
    g.globalAlpha = k === '.' ? 0.35 : 1
    g.fillStyle = col[k]
    g.beginPath(); g.moveTo(x, y - h / 2); g.lineTo(x + w / 2, y); g.lineTo(x, y + h / 2); g.lineTo(x - w / 2, y); g.closePath(); g.fill()
  }
  g.globalAlpha = 1
}
async function pickArena(n) {
  if (!arenas) { try { arenas = await api('ascension/arenes') } catch (err) { toast(err.message, true); return } }
  const fl = asc.floors.find(f => f.floor === n), cur = (asc.arenas || {})[n]
  const ui = openModal(`Étage ${n} : arène`, {
    tools: `<label><input type="checkbox" class="place" checked> avec cases de placement</label>
      <label><input type="checkbox" class="pal"> pour tout le palier ${fl.palier > 18 ? fl.palier - 18 : fl.palier}</label><span class="count"></span>`,
    foot: `<button class="ghost left none">Sans arène (carte vide du palier)</button><button class="ghost cancel">Fermer</button>`,
  })
  const el = k => ui.tools.querySelector(k)
  const save = async id => {
    try {
      await api('ascension/arene/' + n, { method: 'POST', body: { mapId: id, palier: el('.pal').checked } })
      asc = await api('ascension'); rot = fromAsc(asc); renderAscension(); closeModal()
      toast(id ? `Arène choisie pour ${el('.pal').checked ? 'le palier' : 'l\'étage ' + n} : elle sera chargée à la préparation.` : 'Arène retirée : carte vide du palier.')
    } catch (err) { toast(err.message, true) }
  }
  const paint = () => {
    const list = arenas.filter(a => !el('.place').checked || a.red)
    el('.count').textContent = `${list.length} arène(s)`
    ui.body.innerHTML = `<p class="pick-section">Les données ne disent pas quelle arène va avec quel étage : prends celle que tu vois en jeu. Plan : cases libres en gris, obstacles en clair, trous vides, cases de départ rouges (ton équipe) et bleues (monstres).</p>
      <div class="pick-grid arenas">${list.map(a => `<button class="pick arena" data-id="${a.id}" aria-pressed="${a.id === cur}">
        <canvas width="232" height="126" data-plan="${a.plan}" aria-label="Plan de l'arène ${a.x},${a.y}"></canvas><strong>${a.x},${a.y}</strong>
        <small>${a.free} cases libres · ${a.red ? `${a.red} rouges, ${a.blue} bleues` : 'sans cases de placement'}</small></button>`).join('')}</div>`
    ui.body.querySelectorAll('.arena').forEach(b => b.addEventListener('click', () => save(Number(b.dataset.id))))
    ui.body.querySelectorAll('canvas[data-plan]').forEach(drawPlan)
  }
  el('.place').addEventListener('change', paint)
  ui.foot.querySelector('.none').addEventListener('click', () => save(0))
  ui.foot.querySelector('.cancel').addEventListener('click', () => closeModal())
  paint()
}

async function prepareFloor(n) {
  let p
  try { p = await api('ascension/etage/' + n) } catch (err) { toast(err.message, true); return }
  await applyPreset(p)
  if (sc.mapId !== p.mapId) return
  // disposition gardée pour cet étage : obstacles, cases de départ, place des monstres
  if (p.layout) {
    sc.terrain = p.layout.terrain || {}
    if (p.layout.playerCells.length) sc.playerCells = p.layout.playerCells
    sc.monsters.forEach((m, i) => { if (p.layout.monsterCells[i] != null) m.cell = p.layout.monsterCells[i] })
    renderRoster(); renderTeams(); draw(); changed()
  }
  const off = p.ascension.challenges.filter(c => !c.id).map(c => c.name)
  if (off.length) toast(`Étage ${n} prêt. Non suivis par le labo : ${off.join(', ')}.`)
  renderAscension()
}
$$('.asc-modes button').forEach(b => b.addEventListener('click', () => { ascMode = b.dataset.mode; store.set('labo:ascMode', ascMode); renderAscension() }))
$('#ascName').addEventListener('change', e => { if (!rot) return; rot.title = e.target.value.trim(); saveRot('Nom de la rotation enregistré.') })
$('#ascSave').addEventListener('click', async () => {
  try { asc = await api('ascension', { method: 'POST', body: { text: $('#ascText').value } }) } catch (err) { toast(err.message, true); return }
  rot = fromAsc(asc); $('#ascName').value = rot.title
  renderAscension()
  toast(asc.warnings.length ? `Texte enregistré, ${asc.warnings.length} ligne(s) à revoir.` : 'Texte enregistré.', asc.warnings.length > 0)
})
$('#ascCopy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('#ascText').value); toast('Rotation copiée : tu peux la coller sur Discord ou dans un fichier.') }
  catch { $('#ascText').select(); toast('Copie refusée par le navigateur : le texte est sélectionné, Ctrl+C pour le copier.', true) }
})
$('#ascExample').addEventListener('click', () => {
  const t = $('#ascText')
  if (t.value.trim() && !confirm('Remplacer le texte actuel par l\'exemple ? (il n\'est enregistré qu\'avec le bouton Enregistrer)')) return
  t.value = asc ? asc.example : ''
})
$('#ascKeep').addEventListener('click', async () => {
  const n = sc.ascension && sc.ascension.floor
  if (!n) return
  try {
    await api('ascension/disposition/' + n, { method: 'POST', body: { mapId: sc.mapId, terrain: sc.terrain, playerCells: sc.playerCells, monsterCells: sc.monsters.map(m => m.cell) } })
    asc = await api('ascension'); rot = fromAsc(asc); renderAscension()
    toast(`Disposition gardée pour l'étage ${n} : elle reviendra à chaque préparation de cet étage.`)
  } catch (err) { toast(err.message, true) }
})
$('.tabs button[data-tab="ascension"]').addEventListener('click', () => { if (!asc) loadAscension(); else renderAscension() })

// ------------------------------------------------------------------ terrain
$$('.brush').forEach(b => b.addEventListener('click', () => {
  brush = b.dataset.brush
  $$('.brush').forEach(x => x.setAttribute('aria-checked', String(x === b)))
  updateHint()
}))
$('#clearTerrain').addEventListener('click', () => { sc.terrain = {}; draw(); changed(); toast('Retouches effacées : la carte est revenue à son état d\'origine.') })

// ------------------------------------------------------------------ scénarios
const nameInput = $('#scenarioName')
nameInput.addEventListener('input', () => { sc.name = nameInput.value; changed() })
function changed() { saveDraft(); try { if (!restoring) recordSoon(); checkSoon() } catch {} } // appelé parfois avant l'initialisation de l'historique
// ---- annuler / rétablir en préparation (Ctrl+Z, Ctrl+Y) : instantanés du scénario, regroupés par 400 ms
const undoStack = [], redoStack = []
let lastSnap = null, restoring = false
const snapOf = () => JSON.stringify(sc)
function record() {
  const now = snapOf()
  if (lastSnap !== null && now !== lastSnap) { undoStack.push(lastSnap); if (undoStack.length > 100) undoStack.shift(); redoStack.length = 0 }
  lastSnap = now
}
const recordSoon = debounce(record, 400)
async function restoreSnap(snap) {
  const s = JSON.parse(snap), mapChanged = s.mapId !== sc.mapId
  restoring = true
  try {
    sc = s; armed = null; drag = null
    nameInput.value = sc.name; turnTimeSel.value = String(sc.turnTime)
    if (!sc.mapId) { map = null; bg.removeAttribute('src'); $('#empty').hidden = false }
    else if (mapChanged) await selectMap(sc.mapId, true)
    if (member != null && member !== 'self' && !sc.allies[member]) setTab('teams')
    renderTeams(); draw(); updateHint()
    if (member != null) { renderMember(); refreshPreviewSoon() }
    saveDraft(); checkSoon()
  } finally { restoring = false; lastSnap = snapOf() }
}
async function undo(back) {
  record()
  const from = back ? undoStack : redoStack, to = back ? redoStack : undoStack
  if (!from.length) return toast(back ? 'Rien à annuler.' : 'Rien à rétablir.')
  to.push(lastSnap)
  await restoreSnap(from.pop())
  toast(back ? 'Modification annulée (Ctrl+Y pour la rétablir).' : 'Modification rétablie.')
}
document.addEventListener('keydown', e => {
  if (mode !== 'prep' || !(e.ctrlKey || e.metaKey) || e.altKey) return
  const k = e.key.toLowerCase()
  if (k !== 'z' && k !== 'y') return
  if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return // annulation du champ par le navigateur
  if (!$('#ascModal').hidden) return
  e.preventDefault()
  undo(k === 'z' && !e.shiftKey)
})
const turnTimeSel = $('#turnTime')
turnTimeSel.value = '30'
turnTimeSel.addEventListener('change', () => { sc.turnTime = Number(turnTimeSel.value); changed() })
const payload = (draft = false) => ({ ...sc, name: nameInput.value.trim() || 'Sans nom', monsters: sc.monsters.map(m => ({ id: m.id, grade: m.grade, cell: m.cell, ai: m.ai || null, ...(m.level ? { level: m.level } : {}), ...(m.edit ? { edit: m.edit } : {}) })), draft })

$('#saveBtn').addEventListener('click', async () => {
  try { await api('scenarios', { method: 'POST', body: payload(true) }); toast(`Scénario « ${nameInput.value.trim() || 'Sans nom'} » enregistré.`) }
  catch (e) { toast(e.message, true) }
})
$('#newBtn').addEventListener('click', () => {
  sc = blank(); map = null; armed = null
  nameInput.value = sc.name; turnTimeSel.value = '30'; bg.removeAttribute('src'); $('#empty').hidden = false
  renderTeams(); setTab('map'); draw(); changed()
})
const openMenu = $('#openMenu')
$('#openBtn').addEventListener('click', async e => {
  e.stopPropagation()
  if (!openMenu.hidden) { openMenu.hidden = true; return }
  try {
    const list = await api('scenarios')
    openMenu.innerHTML = list.length ? '' : '<p class="none">Aucun scénario enregistré. Compose un combat puis clique sur Enregistrer.</p>'
    for (const s of list) {
      const row = document.createElement('div')
      row.innerHTML = `<button class="item"><span>${esc(s.name)}</span><small>${s.monsters} adversaire(s)</small></button>`
      row.style.display = 'flex'
      const del = document.createElement('button'); del.className = 'del'; del.textContent = '×'; del.setAttribute('aria-label', `Supprimer ${s.name}`)
      del.addEventListener('click', async ev => { ev.stopPropagation(); await api('scenarios/' + s.id, { method: 'DELETE' }); row.remove(); toast(`Scénario « ${s.name} » supprimé.`) })
      const exp = document.createElement('button'); exp.className = 'del'; exp.textContent = '⤓'; exp.title = `Exporter « ${s.name} » dans un fichier`; exp.setAttribute('aria-label', exp.title)
      exp.addEventListener('click', async ev => { ev.stopPropagation(); try { downloadScenario(await api('scenarios/' + s.id)) } catch (err) { toast(err.message, true) } })
      row.querySelector('.item').addEventListener('click', () => { openMenu.hidden = true; loadScenario(s.id) })
      row.append(exp, del); openMenu.append(row)
    }
    const share = document.createElement('div'); share.className = 'pop-actions'
    share.innerHTML = `<button class="ghost" data-act="export">⤓ Exporter ce scénario</button><button class="ghost" data-act="import">⤒ Importer un fichier…</button>`
    share.querySelector('[data-act=export]').addEventListener('click', () => { openMenu.hidden = true; exportScenario() })
    share.querySelector('[data-act=import]').addEventListener('click', () => { openMenu.hidden = true; $('#importFile').click() })
    openMenu.append(share)
    openMenu.hidden = false
  } catch (err) { toast(err.message, true) }
})
document.addEventListener('click', e => { if (!openMenu.contains(e.target)) openMenu.hidden = true })

async function hydrate(raw, meta) {
  sc = { name: raw.name, mapId: raw.mapId, terrain: raw.terrain || {}, playerCells: raw.playerCells || [], monsters: [],
    allies: (raw.allies || []).map(a => ({ ...a })), self: raw.self || {}, challenges: raw.challenges || [], achievements: raw.achievements || [], ascension: raw.ascension || null,
    turnTime: raw.turnTime === undefined ? 30 : raw.turnTime, order: Array.isArray(raw.order) && raw.order.length ? raw.order : null }
  nameInput.value = sc.name
  turnTimeSel.value = String(sc.turnTime)
  for (const [i, m] of (raw.monsters || []).entries()) {
    let info = meta && meta[i]
    if (!info || !info.grades) {
      const found = (await api('monsters?q=' + encodeURIComponent((info && info.name) || ''))).find(x => x.id === m.id)
      info = found || info
    }
    if (!info) continue
    sc.monsters.push({ id: m.id, name: info.name, image: info.image, grades: info.grades, grade: m.grade, cell: m.cell, ai: m.ai || null, level: m.level || null, ...(m.edit ? { edit: m.edit } : {}) })
    portrait({ id: m.id, image: info.image })
  }
  if (sc.mapId) await selectMap(sc.mapId, true)
  setTab(sc.mapId ? 'teams' : 'map')
  renderTeams(); draw()
}
async function loadScenario(id) {
  try {
    const raw = await api('scenarios/' + id)
    // noms et grades des monstres : retrouvés par identifiant
    const meta = []
    for (const m of raw.monsters) meta.push(await monsterById(m.id))
    await hydrate(raw, meta)
    toast(`Scénario « ${raw.name} » chargé.`)
  } catch (e) { toast(e.message, true) }
}
// ---- partage d'un scénario : un fichier .labo.json à envoyer, importé par le bouton Ouvrir ou en glissant le fichier sur la page
const SHARE_FORMAT = 'labo-dt-scenario'
function downloadScenario(s) {
  const { draft, savedAt, ...scenario } = s
  const file = { format: SHARE_FORMAT, version: 1, exportedAt: new Date().toISOString(), scenario }
  const name = (scenario.name || 'scenario').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'scenario'
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(file, null, 1)], { type: 'application/json' }))
  a.download = `${name}.labo.json`
  document.body.append(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  toast(`Scénario « ${scenario.name} » exporté dans ${a.download}. Envoie ce fichier : il s'importe par Ouvrir → Importer un fichier.`)
}
function exportScenario() {
  if (!sc.mapId) { toast('Choisis d\'abord une carte : il n\'y a rien à exporter.', true); return }
  downloadScenario(payload())
}
async function importScenario(file) {
  if (!file) return
  if (file.size > 2e6) { toast('Ce fichier est trop gros pour être un scénario du labo.', true); return }
  try {
    const r = await api('partage', { method: 'POST', body: { text: await file.text() } })
    const meta = []
    for (const m of r.scenario.monsters) meta.push(await monsterById(m.id))
    await hydrate(r.scenario, meta)
    changed()
    toast(`Scénario « ${r.scenario.name} » importé. Clique sur Enregistrer pour le garder.${r.warnings.length ? ' ' + r.warnings.join(' ') : ''}`, r.warnings.length > 0)
  } catch (e) { toast(e.message, true) }
}
$('#importFile').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; importScenario(f) })
// glisser un fichier .json sur la page (mode Préparer)
document.addEventListener('dragover', e => { if ([...(e.dataTransfer && e.dataTransfer.types || [])].includes('Files')) { e.preventDefault(); document.body.classList.add('dropping') } })
document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('dropping') })
document.addEventListener('drop', e => {
  const f = e.dataTransfer && e.dataTransfer.files[0]
  document.body.classList.remove('dropping')
  if (!f) return
  e.preventDefault()
  if (!/\.json$/i.test(f.name)) { toast('Glisse un fichier de scénario (.labo.json).', true); return }
  importScenario(f)
})

// ---- aide : mode d'emploi en fenêtre, ouverte toute seule au premier passage
function openHelp(section) {
  const chips = [['aide-debut', 'Débuter'], ['aide-installer', 'Installer'], ['aide-preparer', 'Préparer'], ['aide-combat', 'Combattre'],
    ['aide-partager', 'Partager'], ['aide-limites', 'À savoir'], ['aide-souci', 'Souci ?']]
  const ui = openModal('Aide du labo', { tools: chips.map(([id, t]) => `<button class="ghost chip-link" data-go="${id}">${t}</button>`).join(''),
    foot: `<button class="launch ok">Compris</button>` })
  ui.body.innerHTML = ''
  ui.body.append($('#helpTpl').content.cloneNode(true))
  ui.body.scrollTop = 0
  const go = id => { const el = ui.body.querySelector('#' + id); if (el) ui.body.scrollTo({ top: el.getBoundingClientRect().top - ui.body.getBoundingClientRect().top + ui.body.scrollTop - 8, behavior: 'smooth' }) }
  ui.tools.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => go(b.dataset.go)))
  ui.foot.querySelector('.ok').addEventListener('click', () => closeModal())
  if (section) setTimeout(() => go(section), 0)
}
$('#helpBtn').addEventListener('click', () => openHelp())

try { if (!localStorage.getItem('labo:aideVue')) { localStorage.setItem('labo:aideVue', '1'); setTimeout(() => openHelp(), 800) } } catch {}

async function monsterById(id) {
  const r = await fetch('/data/map?lang=fr', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ class: 'Monsters', ids: [id] }) })
  const m = (await r.json())[id]
  if (!m) return null
  const list = await api('monsters?q=' + encodeURIComponent(m.nameId))
  return list.find(x => x.id === id) || null
}

// ------------------------------------------------------------------ contrôle avant lancement
// mêmes règles bloquantes que le serveur (validate), plus des avertissements : case de départ hors des cases rouges, objets non portés
const previewCache = {}
async function memberProblems(def, who) {
  if (!def || !def.items || !Object.keys(def.items).length) return []
  const key = who + JSON.stringify(def)
  if (!previewCache[key]) previewCache[key] = api('preview', { method: 'POST', body: { ...def, who } }).then(p => p.problems || []).catch(() => [])
  return previewCache[key]
}
let checkSeq = 0
async function runCheck() {
  const seq = ++checkSeq, out = []
  const err = (t, act) => out.push({ k: 'err', t, act }), warn = (t, act) => out.push({ k: 'warn', t, act })
  if (!sc.mapId) err('Aucune carte choisie.', () => setTab('map'))
  else {
    if (!sc.playerCells.length) err('Ton personnage n\'est pas placé.', () => { setTab('teams'); armed = { kind: 'player' }; renderTeams(); updateHint() })
    if (!sc.monsters.length) err('Aucun adversaire.', () => { setTab('teams'); $('#monsterSearch').focus() })
    const um = sc.monsters.filter(m => m.cell == null).length
    if (um) err(`${um} adversaire${um > 1 ? 's' : ''} à placer.`, () => { setTab('teams'); armed = nextToPlace('monster'); renderTeams(); updateHint() })
    const ua = sc.allies.filter(a => a.cell == null).length
    if (ua) err(`${ua} allié${ua > 1 ? 's' : ''} à placer.`, () => { setTab('teams'); armed = nextToPlace(); renderTeams(); updateHint() })
    const cells = [sc.playerCells[0], ...sc.allies.map(a => a.cell), ...sc.monsters.map(m => m.cell)].filter(c => c != null)
    if (new Set(cells).size !== cells.length) err('Deux combattants sont sur la même case.')
    if (map && (map.red || []).length) {
      const off = [sc.playerCells.length && !map.red.includes(sc.playerCells[0]) ? 'ton personnage' : null,
        ...sc.allies.filter(a => a.cell != null && !map.red.includes(a.cell)).map(a => a.name)].filter(Boolean)
      if (off.length) warn(`Hors des cases rouges du jeu : ${off.join(', ')}.`)
    }
  }
  const members = [['self', 'Ton personnage', sc.self], ...sc.allies.map((a, i) => [i, a.name, a])]
  for (const [w, name, def] of members) {
    const probs = await memberProblems(def, w === 'self' ? 'self' : 'ally')
    if (probs.length) warn(`${name} : ${probs.length} objet${probs.length > 1 ? 's' : ''} non porté${probs.length > 1 ? 's' : ''} (${probs.map(p => p.name).join(', ')}).`, () => openMember(w))
  }
  if (seq !== checkSeq) return
  renderCheck(out)
}
const checkSoon = debounce(runCheck, 300)
let checkItems = []
function renderCheck(list) {
  checkItems = list
  const b = $('#checkBtn'), errs = list.filter(x => x.k === 'err').length, warns = list.length - errs
  b.className = 'check ' + (errs ? 'err' : warns ? 'warn' : 'ok')
  b.innerHTML = errs ? `<i>✗</i> ${errs} point${errs > 1 ? 's' : ''} bloquant${errs > 1 ? 's' : ''}${warns ? ` · ${warns} à voir` : ''}` : warns ? `<i>!</i> ${warns} point${warns > 1 ? 's' : ''} à voir` : '<i>✓</i> Prêt à lancer'
  b.setAttribute('aria-label', list.length ? 'Points à vérifier avant le lancement' : 'Scénario prêt à lancer')
  const ul = $('#checkList')
  ul.innerHTML = list.length ? list.map((x, i) => `<li class="${x.k}"><i>${x.k === 'err' ? '✗' : '!'}</i><span>${esc(x.t)}</span>${x.act ? `<button class="ghost" data-i="${i}">Voir</button>` : ''}</li>`).join('') : '<li class="ok"><i>✓</i><span>Rien à signaler.</span></li>'
  ul.querySelectorAll('[data-i]').forEach(x => x.addEventListener('click', () => { ul.hidden = true; checkItems[x.dataset.i].act() }))
}
$('#checkBtn').addEventListener('click', e => { e.stopPropagation(); $('#checkList').hidden = !$('#checkList').hidden })
document.addEventListener('click', e => { if (!e.target.closest('#checkList, #checkBtn')) $('#checkList').hidden = true })

// ------------------------------------------------------------------ lancement
$('#launchBtn').addEventListener('click', async () => {
  const b = $('#launchBtn')
  await runCheck()
  const errs = checkItems.filter(x => x.k === 'err')
  if (errs.length) { $('#checkList').hidden = false; return toast(errs[0].t, true) }
  b.disabled = true; b.textContent = 'Lancement…'; b.classList.add('busy'); b.setAttribute('aria-busy', 'true')
  try {
    await launch()
  } catch (e) { toast(e.message, true) }
  finally { b.disabled = false; b.textContent = 'Lancer le combat'; b.classList.remove('busy'); b.removeAttribute('aria-busy') }
})
async function launch() {
  const r = await api('launch', { method: 'POST', body: payload() })
  lastLaunch = payload()
  loadedState = null
  setMode('fight')
  toast(`Combat lancé pour ${r.character}.`)
  pollStatus(); pollStates()
}
let lastLaunch = null

// ------------------------------------------------------------------ modes Préparer / Combat (une seule page)
let mode = 'prep', gameReady = false
const gameWrap = $('#gameWrap'), gameFrame = $('#game')
function setMode(m) {
  mode = m
  $('#modePrep').setAttribute('aria-selected', m === 'prep')
  $('#modeFight').setAttribute('aria-selected', m === 'fight')
  $('#prepRail').hidden = m !== 'prep'
  $('#fightRail').hidden = m !== 'fight'
  $('#board').hidden = m !== 'prep'
  $('#prepHint').hidden = m !== 'prep'
  // le jeu reste chargé en Préparer (caché) : on revient au combat sans reconnexion
  gameWrap.hidden = false
  gameWrap.classList.toggle('offstage', m !== 'fight')
  if (m === 'fight') { fitGame(); gameFrame.focus(); pollStates() } else layout()
}
$('#modePrep').addEventListener('click', () => setMode('prep'))
$('#modeFight').addEventListener('click', () => setMode('fight'))
window.addEventListener('message', e => {
  if (e.origin !== location.origin || !e.data || !e.data.labo) return
  if (e.data.labo === 'ready') { gameReady = true; $('#gameCover').hidden = true; pollStatus() }
  if (e.data.labo === 'no-character') { $('#gameCover').hidden = true; toast("Aucun personnage : crée-en un dans le jeu (mode Combat), il servira pour les combats.", true) }
  if (e.data.labo === 'fight') $('#gameCover').hidden = true
})
// le client ne voit pas toujours que son cadre a changé de taille (il était caché) : on le lui signale
function fitGame() { try { gameFrame.contentWindow.dispatchEvent(new Event('resize')) } catch {} }
new ResizeObserver(() => { if (mode === 'fight') fitGame() }).observe(gameWrap)
function startGame() { if (!gameFrame.getAttribute('src')) gameFrame.src = '/?labo=1' }

// ------------------------------------------------------------------ sauvegardes d'état
let states = { list: [] }, stateFilter = 'all', loadedState = null, statesSig = ''
async function pollStates() {
  try {
    states = await api('states')
    renderStates(); renderLog(); renderFighters(); renderGod()
  } catch { /* on réessaiera */ }
}
setInterval(() => { if (mode === 'fight') pollStates() }, 1500)
function renderStates() {
  const f = states
  $('#fightTitle').textContent = f.inFight ? `Combat en cours, tour ${f.round}` : (status && status.last ? `Combat terminé : ${status.last.state}` : 'Pas de combat')
  $('#fightSub').textContent = f.inFight ? (f.turnTime ? `Chrono : ${f.turnTime / 1000} s par tour` : 'Sans chrono') : (f.list.length ? 'Reprends depuis un état ci-dessous.' : 'Lance un scénario depuis Préparer.')
  $('#saveState').disabled = !f.inFight
  // déroulé retenu : on remonte la chaîne des parents depuis l'état courant ; un déroulé gardé : ses états, par nom
  $('#pathTools').hidden = stateFilter !== 'path'
  let list
  if (stateFilter === 'path') {
    const pick = $('#replayPick').value
    const names = [...new Set(f.list.flatMap(x => x.replays || []))]
    const opts = '<option value="">Déroulé en cours</option>' + names.map(n => `<option${n === pick ? ' selected' : ''}>${esc(n)}</option>`).join('')
    if ($('#replayPick').dataset.sig !== names.join('|')) { $('#replayPick').innerHTML = opts; $('#replayPick').dataset.sig = names.join('|') }
    if (pick) list = f.list.filter(x => (x.replays || []).includes(pick))
    else {
      const byId = new Map(f.list.map(x => [x.id, x])), chain = []
      let cur = byId.get(f.head || (f.list[0] && f.list[0].id))
      while (cur && chain.length < 1000) { chain.push(cur); cur = byId.get(cur.parent) }
      list = chain
    }
  } else list = f.list.filter(x => stateFilter === 'all' || (stateFilter === 'manuel' ? x.pinned || x.kind === 'manuel' : x.kind === stateFilter))
  const sig = stateFilter + '|' + $('#replayPick').value + '|' + loadedState + '|' + list.map(x => x.id).join(',')
  $('#statesEmpty').hidden = list.length > 0
  if (sig === statesSig) return
  statesSig = sig
  const ol = $('#states')
  ol.innerHTML = ''
  let round = null
  for (const x of list) {
    if (x.round !== round) {
      round = x.round
      let n = 0; for (let i = list.indexOf(x); i < list.length && list[i].round === round; i++) n++ // états de ce groupe seulement (pas ceux d'autres combats)
      const h = document.createElement('li'); h.className = 'round'; h.innerHTML = `<span>Tour ${round}${x.scenario ? ' · ' + esc(x.scenario) : ''}</span><small>${n} état${n > 1 ? 's' : ''}</small>`; ol.append(h)
    }
    const li = document.createElement('li')
    if (x.id === loadedState) li.className = 'current'
    const label = x.label.replace(/^Tour \d+ : /, '')
    const bars = (x.life || []).map(l => { const p = Math.max(0, Math.min(100, Math.round(100 * l.life / Math.max(1, l.maxLife))))
      return `<span class="hpb ${l.team === 0 || l.team === 'allies' ? 'ally' : 'foe'}${p <= 25 ? ' low' : ''}" data-tip="${esc(l.name)} : ${l.life} / ${l.maxLife} PV"><i style="width:${p}%"></i></span>` }).join('')
    const badges = (x.id === loadedState ? '<em class="badge cur">Actuel</em>' : '') + (x.pinned ? '<em class="badge pin">Gardé</em>' : '')
    li.innerHTML = `<button aria-label="Reprendre le combat à cet instant"><i class="k ${x.kind}"></i><span class="lbl"><span class="t">${esc(label)}${badges}</span><span class="hp">${bars}</span></span><span class="side"><time>${ago(x.at)}</time><span class="load">Charger ▸</span></span></button>`
    li.querySelector('button').addEventListener('click', () => loadState(x))
    ol.append(li)
  }
}
// ---- onglets du panneau combat
let ftab = 'states'
$$('[data-ftab]').forEach(b => b.addEventListener('click', () => {
  ftab = b.dataset.ftab
  $$('[data-ftab]').forEach(x => x.setAttribute('aria-selected', String(x === b)))
  $$('[data-fpanel]').forEach(p => { p.hidden = p.dataset.fpanel !== ftab })
  logSig = ''; fightersSig = ''
  renderLog(); renderFighters()
}))
let logSig = '', fightersSig = ''
let logFilter = 'all'
function logKind(t) {
  const s = t.trim()
  if (/^— /.test(t)) return 'turn'
  if (s.startsWith('✎')) return 'edit'
  if (s.startsWith('✝') || / meurt\b/.test(s)) return 'death'
  if (s.startsWith('✗')) return 'fail'
  if (s.startsWith('★')) return 'star'
  if (/: −\d+ PV/.test(s)) return 'dmg'
  if (/: \+\d+ PV/.test(s)) return 'heal'
  if (!/^\s/.test(t) && / (lance|frappe avec) /.test(t)) return /frappe avec/.test(t) ? 'weapon' : 'cast'
  if (!/^\s/.test(t) && / se déplace /.test(t)) return 'move'
  return 'fx'
}
const LOG_FILTER = { act: k => ['cast', 'weapon', 'move'].includes(k), dmg: k => k === 'dmg' || k === 'death', heal: k => k === 'heal', fx: k => ['fx', 'fail', 'star', 'edit'].includes(k) }
const LOG_ICON = { cast: '✦', weapon: '⚔', move: '➜' }
function logHtml(t) {
  return esc(t.trim()).replace(/([−+]\d+)( PV max| PV| PA| PM| PO| ?%)?/g, (m, n, u) => `<b class="${n[0] === '+' ? 'up' : 'down'}">${n}${u || ''}</b>`)
}
function renderLog() {
  const log = states.log || []
  $('#logEmpty').hidden = log.length > 0
  const q = ($('#logSearch').value || '').trim().toLowerCase()
  const sig = log.length + ':' + (log.length ? log[log.length - 1].t : '') + '|' + logFilter + '|' + q
  if (sig === logSig || ftab !== 'log') return
  logSig = sig
  const ol = $('#log')
  const atBottom = !ol.dataset.seen || ol.scrollTop + ol.clientHeight >= ol.scrollHeight - 30
  const keep = LOG_FILTER[logFilter]
  ol.innerHTML = log.map(l => {
    const k = logKind(l.t)
    if (k === 'turn') {
      const m = l.t.match(/^— Tour (\d+) : (.*?)(?: \((\d+)\/(\d+) PV\))? —$/)
      return m ? `<li class="turn"><span class="r">Tour ${m[1]}</span><strong>${esc(m[2])}</strong>${m[3] ? `<small>${m[3]} / ${m[4]} PV</small>` : ''}</li>`
        : `<li class="turn"><strong>${esc(l.t.replace(/^— | —$/g, ''))}</strong></li>`
    }
    if (keep && !keep(k)) return ''
    if (q && !l.t.toLowerCase().includes(q)) return ''
    const sub = /^\s/.test(l.t) ? ' sub' : ''
    return `<li class="${k}${sub}">${LOG_ICON[k] ? `<i class="ic">${LOG_ICON[k]}</i>` : ''}<span>${logHtml(l.t)}</span></li>`
  }).join('')
  if (atBottom) ol.scrollTop = ol.scrollHeight
  ol.dataset.seen = '1'
  $('#logBottom').hidden = ol.scrollTop + ol.clientHeight >= ol.scrollHeight - 30
}
$$('[data-lfilter]').forEach(b => b.addEventListener('click', () => {
  logFilter = b.dataset.lfilter
  $$('[data-lfilter]').forEach(x => x.setAttribute('aria-checked', String(x === b)))
  logSig = ''; renderLog()
}))
$('#logSearch').addEventListener('input', () => { logSig = ''; renderLog() })
$('#log').addEventListener('scroll', e => { const o = e.target; $('#logBottom').hidden = o.scrollTop + o.clientHeight >= o.scrollHeight - 30 })
$('#logBottom').addEventListener('click', () => { const o = $('#log'); o.scrollTo({ top: o.scrollHeight, behavior: 'smooth' }) })
function ago(at) {
  if (!at) return ''
  const s = Math.round((Date.now() - at) / 1000)
  if (s < 60) return "à l'instant"
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`
  const d = new Date(at)
  return s < 86400 ? d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
}
const openEdits = new Set()
function renderFighters() {
  const list = states.fighters || []
  const sig = JSON.stringify(list)
  if (ftab !== 'fighters' || sig === fightersSig) return
  // ne pas écraser une saisie en cours
  if (document.activeElement && document.activeElement.closest && document.activeElement.closest('#fighters input')) return
  fightersSig = sig
  const ul = $('#fighters')
  ul.innerHTML = list.length ? '' : '<li class="empty">Aucun combat en cours.</li>'
  const pill = (n, v, max, cls) => `<span class="pill ${cls}"><b>${v}</b>${max != null && max !== v ? `<small>/${max}</small>` : ''} ${n}</span>`
  // ordre de jeu (la liste arrive dans l'ordre de la frise) : ↑ ↓ pour le changer ; invocations collées à leur invocateur
  if (list.length) {
    const oli = document.createElement('li'); oli.className = 'order-box'
    const roots = list.filter(f => !f.summon)
    oli.innerHTML = `<details${openEdits.has('order') ? ' open' : ''}><summary>Ordre de jeu</summary><ol class="turn-order">${list.map(f => `<li class="${f.team}${f.current ? ' cur' : ''}${f.summon ? ' sum' : ''}">
      <span>${esc(f.name)}</span>${f.summon ? '' : `<button class="ghost" data-up="${f.id}" title="Jouer plus tôt" ${roots[0] === f ? 'disabled' : ''}>↑</button><button class="ghost" data-down="${f.id}" title="Jouer plus tard" ${roots[roots.length - 1] === f ? 'disabled' : ''}>↓</button>`}</li>`).join('')}</ol>
      <small class="hint">Le combattant qui joue garde la main ; le nouvel ordre vaut dès le tour suivant.</small></details>`
    oli.querySelector('details').addEventListener('toggle', e => { e.target.open ? openEdits.add('order') : openEdits.delete('order') })
    const move = async (id, d) => {
      const ids = roots.map(f => f.id), i = ids.indexOf(id), j = i + d
      if (i < 0 || j < 0 || j >= ids.length) return
      ;[ids[i], ids[j]] = [ids[j], ids[i]]
      try { await api('states/order', { method: 'POST', body: { ids } }); fightersSig = ''; setTimeout(pollStates, 300) } catch (e) { toast(e.message, true) }
    }
    oli.querySelectorAll('[data-up]').forEach(b => b.addEventListener('click', () => move(Number(b.dataset.up), -1)))
    oli.querySelectorAll('[data-down]').forEach(b => b.addEventListener('click', () => move(Number(b.dataset.down), 1)))
    ul.append(oli)
  }
  for (const side of ['allies', 'enemies']) {
    const team = list.filter(f => f.team === side)
    if (!team.length) continue
    const h = document.createElement('li'); h.className = 'side-head ' + side
    h.innerHTML = `<span>${side === 'allies' ? 'Ton équipe' : 'Adversaires'}</span><small>${team.length} en vie</small>`; ul.append(h)
    for (const f of team) {
      const li = document.createElement('li')
      li.className = 'fc ' + side + (f.current ? ' cur' : '')
      const p = Math.max(0, Math.min(100, Math.round(100 * f.life / Math.max(1, f.maxLife))))
      li.innerHTML = `<div class="top"><strong>${esc(f.name)}</strong>${f.summon ? '<em class="badge sum">invocation</em>' : ''}${f.current ? '<em class="badge cur">joue</em>' : ''}<small>case ${f.cell}</small></div>
        <div class="hpline"><span class="hpb big ${side === 'allies' ? 'ally' : 'foe'}${p <= 25 ? ' low' : ''}"><i style="width:${p}%"></i></span><span class="hpt"><b>${f.life}</b> / ${f.maxLife} PV</span></div>
        <div class="pills">${pill('PA', f.ap, f.maxAp, 'ap')}${pill('PM', f.mp, f.maxMp, 'mp')}</div>
        ${f.states.length ? `<div class="sts">${f.states.map(x => `<span class="st${/^★/.test(x) ? ' vuln' : ''}">${esc(x)}</span>`).join('')}</div>` : ''}
        <details class="fedit"${openEdits.has(f.id) ? ' open' : ''}><summary>Modifier</summary>
          <div class="grid">
            <label>PV<input type="number" data-k="life" value="${f.life}"></label>
            <label>PV max<input type="number" data-k="maxLife" value="${f.maxLife}"></label>
            <label>PA<input type="number" data-k="ap" value="${f.ap}"></label>
            <label>PM<input type="number" data-k="mp" value="${f.mp}"></label>
            <label>Case<input type="number" data-k="cell" value="${f.cell}"></label>
          </div>
          <div class="acts"><button class="ghost accent" data-a="apply">Appliquer</button><button class="ghost" data-a="dispel" ${f.buffs ? '' : 'disabled'}>Retirer les effets</button><button class="ghost" data-a="cd" title="Relances des sorts et lancers du tour remis à zéro">Relances à zéro</button><button class="ghost danger" data-a="kill">Tuer</button></div>
        </details>`
      li.querySelector('details').addEventListener('toggle', e => { e.target.open ? openEdits.add(f.id) : openEdits.delete(f.id) })
      const send = async extra => {
        const body = { id: f.id, ...extra }
        try { await api('states/edit', { method: 'POST', body }); fightersSig = ''; toast(`${f.name} modifié.`); setTimeout(pollStates, 400) } catch (e) { toast(e.message, true) }
      }
      li.querySelector('[data-a="apply"]').addEventListener('click', () => {
        const v = {}
        li.querySelectorAll('input').forEach(i => { if (Number(i.value) !== f[i.dataset.k]) v[i.dataset.k] = Number(i.value) })
        if (!Object.keys(v).length) return toast('Rien à changer.')
        document.activeElement.blur(); send(v)
      })
      li.querySelector('[data-a="dispel"]').addEventListener('click', () => send({ dispel: true }))
      li.querySelector('[data-a="kill"]').addEventListener('click', () => send({ kill: true }))
      li.querySelector('[data-a="cd"]').addEventListener('click', async () => {
        await send({ cooldowns: true })
        // le client compte aussi les lancers du tour et par cible : remis à zéro par client/fixes.js
        setTimeout(() => { try { gameFrame.contentWindow.laboResetCasts(f.id) } catch {} }, 300)
      })
      li.querySelectorAll('input').forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter') li.querySelector('[data-a="apply"]').click() }))
      ul.append(li)
    }
  }
}

async function loadState(x) {
  try {
    await api(`states/${x.id}/load`, { method: 'POST', body: {} })
    loadedState = x.id; statesSig = ''
    toast(`Retour à : ${x.label}`)
    setMode('fight')
    setTimeout(pollStates, 1500)
  } catch (e) { toast(e.message, true) }
}
$('#saveState').addEventListener('click', async () => {
  try { await api('states/save', { method: 'POST', body: {} }); toast('État sauvegardé.'); pollStates() } catch (e) { toast(e.message, true) }
})
$$('[data-filter]').forEach(b => b.addEventListener('click', () => {
  stateFilter = b.dataset.filter
  $$('[data-filter]').forEach(x => x.setAttribute('aria-checked', x === b))
  renderStates()
}))
$('#keepPath').addEventListener('click', async () => {
  const name = prompt('Nom du déroulé (par exemple « Comte en 5 tours ») :')
  if (!name) return
  try { const r = await api('states/keep', { method: 'POST', body: { name } }); toast(`Déroulé « ${name} » gardé (${r.steps} étapes).`); statesSig = ''; pollStates() } catch (e) { toast(e.message, true) }
})
// Mode test : 50 000 PV, 50 PA, 50 PM pour l'équipe à chacun de ses tours (réglage de la session, gardé d'un combat à l'autre)
function renderGod() {
  const on = !!states.god, b = $('#godMode')
  b.setAttribute('aria-pressed', on)
  b.classList.toggle('accent', on)
  b.textContent = on ? 'Mode test : activé (50 000 PV, 50 PA, 50 PM)' : 'Mode test : désactivé'
}
$('#godMode').addEventListener('click', async () => {
  try {
    const r = await api('states/god', { method: 'POST', body: { on: !states.god } })
    states.god = r.god; renderGod()
    toast(r.god ? 'Mode test activé : ton équipe a 50 000 PV, 50 PA et 50 PM à chacun de ses tours.' : 'Mode test coupé.')
  } catch (e) { toast(e.message, true) }
})
$('#replayPick').addEventListener('change', () => { statesSig = ''; renderStates() })
$('#restartBtn').addEventListener('click', async () => {
  try {
    if (!lastLaunch) lastLaunch = payload()
    await api('launch', { method: 'POST', body: lastLaunch })
    loadedState = null; statesSig = ''
    toast('Combat relancé depuis le placement.')
  } catch (e) { toast(e.message, true) }
})

// ------------------------------------------------------------------ état du jeu
async function pollStatus() {
  try {
    status = await api('status')
    const el = $('#status')
    el.classList.toggle('on', !!status.connected)
    if (!status.connected) el.innerHTML = '<i class="led"></i><span>Connexion du jeu en cours…</span>'
    else {
      const c = status.character
      const last = status.last ? `. Dernier combat « ${esc(status.last.scenario)} » : ${esc(status.last.state)}` : ''
      el.innerHTML = `<i class="led"></i><span>Jeu ouvert avec <b>${esc(c.name)}</b>, ${esc(c.breed)} niv. ${c.level}${status.inFight ? ', en combat' : ''}${last}</span>`
    }
    renderTeams()
  } catch { /* serveur indisponible : on réessaiera */ }
}
setInterval(pollStatus, 4000)

// ------------------------------------------------------------------ démarrage
;(async () => {
  pollStatus()
  loadBreeds()
  startGame()
  gameWrap.hidden = false; gameWrap.classList.add('offstage')
  searchMaps('')
  const draft = store.get('labo:brouillon')
  if (draft && draft.sc && (draft.sc.mapId || draft.sc.monsters.length)) await hydrate(draft.sc, draft.monstersMeta)
  else { renderTeams(); updateHint() }
  layout()
})()

// ------------------------------------------------------------------ raccourcis clavier du combat
// Réglages partagés avec le jeu (même origine) : localStorage « labo:raccourcis » = { code de touche: action }.
const KEY_ACTIONS = ['quickSave', 'quickLoad', ...Array.from({ length: 33 }, (_, i) => 'slot:' + i), 'weapon', 'endTurn', 'cancel']
const KEY_NAMES = { weapon: 'Arme ou coup de poing', endTurn: 'Fin du tour / Prêt', cancel: 'Annuler le sort choisi',
  quickSave: 'Sauvegarde rapide de l\'état', quickLoad: 'Charger la dernière sauvegarde' }
// sauvegarde rapide : un état épinglé (« Mes sauvegardes ») ; chargement rapide : le plus récent d'entre eux
async function quickSave() {
  try { await api('states/save', { method: 'POST', body: { label: 'Sauvegarde rapide' } }); toast('État sauvegardé.'); pollStates() } catch (e) { toast(e.message, true) }
}
async function quickLoad() {
  try {
    const pick = ((await api('states')).list || []).find(x => x.pinned) // liste du plus récent au plus ancien
    if (!pick) return toast('Aucune sauvegarde à charger : fais d\'abord une sauvegarde rapide.', true)
    await loadState(pick)
  } catch (e) { toast(e.message, true) }
}
window.addEventListener('message', e => {
  if (e.origin !== location.origin || !e.data) return
  if (e.data.labo === 'quickSave') quickSave()
  if (e.data.labo === 'quickLoad') quickLoad()
})
function keyBindings() {
  // même règle que le jeu (touches enregistrées complétées par les défauts des nouvelles actions)
  try { return gameFrame.contentWindow.laboKeyBindings() } catch {}
  try { const b = JSON.parse(localStorage.getItem('labo:raccourcis')); if (b && typeof b === 'object') return b } catch {}
  return {}
}
let keyLayout = null
try { navigator.keyboard.getLayoutMap().then(m => { keyLayout = m; renderKeys() }) } catch {}
const keyLabel = code => /^Digit/.test(code) ? code.slice(5) : ({ Space: 'Espace', Escape: 'Échap', Backquote: '²', Enter: 'Entrée', Tab: 'Tab' })[code] ||
  ((keyLayout && keyLayout.get(code)) || code.replace(/^Key/, '').replace(/^Numpad/, 'Pavé ')).toUpperCase()
let keyWait = null
const keySpellNames = {}
async function renderKeys() {
  const ul = $('#keys'); if (!ul) return
  const b = keyBindings(), byAction = {}
  for (const [code, a] of Object.entries(b)) byAction[a] = code
  // nom des sorts de la page affichée dans la barre du jeu
  const slots = {}
  try {
    const sp = gameFrame.contentWindow.gui.shortcutBarManager.shortcutBars.playerBar._panels.spell
    for (let i = 0; i < 33; i++) { const s = sp.slotList[(sp.index || 0) * 33 + i]; if (s && !s.isEmpty() && s.shortcut) slots[i] = s.shortcut.spellId }
    const missing = Object.values(slots).filter(id => !keySpellNames[id])
    if (missing.length) {
      const r = await fetch('/data/map?lang=fr', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ class: 'Spells', ids: missing }) })
      const d = await r.json()
      for (const id of missing) keySpellNames[id] = (d[id] || {}).nameId || 'Sort ' + id
    }
  } catch {}
  ul.innerHTML = KEY_ACTIONS.map(a => {
    const i = a.startsWith('slot:') ? Number(a.slice(5)) : null
    const name = i === null ? KEY_NAMES[a] : `Emplacement ${i + 1} <small>${slots[i] != null ? esc(keySpellNames[slots[i]] || '') : '(vide)'}</small>`
    const code = byAction[a]
    return `<li><span>${name}</span><button data-act="${a}" class="${keyWait === a ? 'wait' : ''}">${keyWait === a ? '…' : code ? esc(keyLabel(code)) : '—'}</button></li>`
  }).join('')
  $$('#keys button').forEach(btn => btn.addEventListener('click', () => { keyWait = btn.dataset.act; renderKeys() }))
}
function saveKeys(b) { try { localStorage.setItem('labo:raccourcis', JSON.stringify(b)) } catch {} renderKeys() }
$('#keysReset').addEventListener('click', () => {
  keyWait = null
  try { saveKeys(gameFrame.contentWindow.laboDefaultKeys()) } catch { saveKeys({}) }
  toast('Touches par défaut remises.')
})
$$('[data-ftab]').forEach(b => b.addEventListener('click', () => { keyWait = null; if (b.dataset.ftab === 'keys') renderKeys() }))
document.addEventListener('keydown', e => {
  // une touche à attribuer : elle remplace l'ancienne de cette action ; Retour arrière ou Suppr retire la touche
  if (keyWait) {
    e.preventDefault()
    const b = {}
    for (const [code, a] of Object.entries(keyBindings())) if (a !== keyWait && code !== e.code) b[code] = a
    if (e.code !== 'Backspace' && e.code !== 'Delete') b[e.code] = keyWait
    keyWait = null; saveKeys(b); return
  }
  // en mode Combat, les touches tapées hors du jeu lui sont transmises
  const t = e.target, typing = t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)
  if (mode !== 'fight' || typing || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return
  if (!keyBindings()[e.code]) return
  e.preventDefault()
  try { gameFrame.contentWindow.postMessage({ laboKey: e.code }, location.origin) } catch {}
})


// ------------------------------------------------------------------ info-bulles des boutons d'icône (aria-label ou title), plus rapides que celles du navigateur
;(() => {
  const tip = document.createElement('div'); tip.className = 'tip'; tip.setAttribute('role', 'tooltip'); tip.hidden = true; document.body.append(tip)
  let timer = null, owner = null
  const textOf = el => el.dataset.tip || el.getAttribute('aria-label') || ''
  const show = el => {
    const t = textOf(el); if (!t || el.textContent.trim() === t) return
    tip.textContent = t; tip.hidden = false
    const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight
    let x = r.left + r.width / 2 - w / 2, y = r.bottom + 8
    if (y + h > innerHeight - 4) y = r.top - h - 8
    tip.style.left = Math.max(4, Math.min(innerWidth - w - 4, x)) + 'px'; tip.style.top = y + 'px'
  }
  const hide = () => { clearTimeout(timer); timer = null; owner = null; tip.hidden = true }
  document.addEventListener('pointerover', e => {
    const el = e.target.closest && e.target.closest('button[title], button[aria-label], [role=button][aria-label], [data-tip]')
    if (el === owner) return
    hide(); if (!el) return
    // le title natif ferait une seconde bulle : on le garde dans data-tip
    if (el.hasAttribute('title')) { el.dataset.tip = el.getAttribute('title'); el.removeAttribute('title') }
    owner = el; timer = setTimeout(() => show(el), 350)
  })
  document.addEventListener('pointerdown', hide, true)
  document.addEventListener('scroll', hide, true)
  document.addEventListener('focusin', e => { const el = e.target.closest && e.target.closest('button[aria-label], button[data-tip]'); if (el && el.matches(':focus-visible')) { owner = el; show(el) } })
  document.addEventListener('focusout', hide)
})()

// ---- surlignage du texte cherché dans les listes de résultats (sans tenir compte des accents ni de la casse)
;(() => {
  const PAIRS = [['#presetResults', '#presetSearch'], ['#mapResults', '#mapSearch'], ['#monsterResults', '#monsterSearch'], ['#itemResults', '#itemSearch'], ['#log', '#logSearch']]
  const fold = ch => ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  function mark(root, q) {
    q = fold(q.trim())
    root.querySelectorAll('mark.hl').forEach(m => m.replaceWith(m.textContent))
    root.normalize()
    if (q.length < 2) return
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: n => n.parentElement.closest('.preset-kinds, .origin, .badge, .r, mark') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT })
    const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode)
    for (const node of nodes) {
      const t = node.textContent
      let f = '', map = []
      for (let i = 0; i < t.length; i++) { const x = fold(t[i]); for (let j = 0; j < x.length; j++) map.push(i); f += x }
      let at = f.indexOf(q); if (at < 0) continue
      const frag = document.createDocumentFragment(); let last = 0
      while (at >= 0) {
        const a = map[at], b = map[at + q.length - 1] + 1
        if (a >= last) { frag.append(t.slice(last, a)); const m = document.createElement('mark'); m.className = 'hl'; m.textContent = t.slice(a, b); frag.append(m); last = b }
        at = f.indexOf(q, at + q.length)
      }
      frag.append(t.slice(last)); node.replaceWith(frag)
    }
  }
  for (const [list, input] of PAIRS) {
    const root = $(list), inp = $(input)
    if (!root || !inp) continue
    let busy = false
    const run = () => { if (busy) return; busy = true; obs.disconnect(); try { mark(root, inp.value || '') } finally { obs.observe(root, { childList: true, subtree: true }); busy = false } }
    const obs = new MutationObserver(() => requestAnimationFrame(run))
    obs.observe(root, { childList: true, subtree: true })
    inp.addEventListener('input', () => requestAnimationFrame(run))
  }
})()
lastSnap = snapOf(); checkSoon()

// volume du jeu (panneau Combat) : client/fixes.js lit labo:volume ; la page appelle aussi laboSetVolume du jeu
;(function () {
  const inp = $('#gameVolume'), btn = $('#muteBtn')
  if (!inp) return
  const get = () => { const v = localStorage.getItem('labo:volume'); return v === null ? 100 : Number(v) }
  const show = v => { inp.value = v; btn.textContent = v == 0 ? '🔇' : v < 50 ? '🔉' : '🔊'; btn.setAttribute('aria-label', v == 0 ? 'Remettre le son' : 'Couper le son') }
  const set = v => { localStorage.setItem('labo:volume', String(v)); show(v); try { gameFrame.contentWindow.laboSetVolume(v) } catch {} }
  let before = get() || 100
  show(get())
  inp.addEventListener('input', () => { const v = Number(inp.value); if (v) before = v; set(v) })
  btn.addEventListener('click', () => { const v = get(); if (v) { before = v; set(0) } else set(before || 100) })
})()
